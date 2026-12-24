import "server-only";
import { type Agent, createAgentUIStreamResponse, type ToolSet } from "ai";
import { z } from "zod";
import { tooBusy } from "@/agent/busy";
import { type Stamp, sentTimes } from "@/agent/history";
import { type AgentTrace, confirms } from "@/agent/trace";
import { DomainError } from "@/db/errors";

const maxBytes = 200_000;
const maxMessages = 80;
const body = z.object({
  messages: z.array(z.unknown()).min(1),
  // These only label the trace, so a strange one is no reason to turn it away.
  id: z
    .string()
    .regex(/^[\w-]{1,64}$/)
    .catch(() => crypto.randomUUID()),
  trigger: z.string().catch(""),
});

/** What the browser says about this request. Nothing in it can be trusted. */
export type Chat = z.output<typeof body> & {
  /** When each of the person's messages was sent. */
  sent: Date[];
};

/**
 * Answers one request of a chat. `start` finds out who is asking, and returns an
 * agent that acts as them, with the trace that records it if there is one.
 */
export async function respond<TOOLS extends ToolSet>(
  request: Request,
  start: (
    chat: Chat,
  ) => Promise<{ agent: Agent<never, TOOLS>; trace?: AgentTrace }>,
): Promise<Response> {
  const text = await request.text();
  const parsed = body.safeParse(safeJson(text));
  if (!parsed.success) {
    return Response.json(
      { error: "That isn't a conversation." },
      { status: 400 },
    );
  }
  const { messages } = parsed.data;
  const sent = sentTimes(messages.slice(-maxMessages));
  let trace: AgentTrace | undefined;
  try {
    const started = await start({ ...parsed.data, sent });
    trace = started.trace;
    // Only now, or nobody would find out that these conversations got stuck.
    if (text.length > maxBytes || messages.length > maxMessages) {
      throw new DomainError(
        "TOO_LONG",
        "This conversation is too long. Start a new one.",
      );
    }
    if (!process.env.TOOL_APPROVAL_SECRET) {
      throw new Error("TOOL_APPROVAL_SECRET is not set");
    }
    return await createAgentUIStreamResponse({
      agent: started.agent,
      uiMessages: messages,
      // Stops when the person has left, except for what they just confirmed.
      // Pressing Confirm and closing the page has to do what the card said.
      abortSignal: confirms(messages.at(-1)) ? undefined : request.signal,
      // Comes back with the history, so that it's still the same next time.
      messageMetadata: ({ part }): Stamp | undefined =>
        part.type === "start"
          ? { sent: (sent.at(-1) ?? new Date()).toISOString() }
          : undefined,
      onError: (error) => {
        trace?.error(error);
        console.error(error);
        return error instanceof Error && error.message === tooBusy
          ? tooBusy
          : "The assistant isn't available right now. Try again in a minute.";
      },
    });
  } catch (error) {
    trace?.error(error);
    if (error instanceof DomainError) {
      const status = error.code === "TOO_LONG" ? 400 : 401;
      return Response.json({ error: error.message }, { status });
    }
    throw error;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
