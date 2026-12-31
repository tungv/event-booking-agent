import "server-only";
import {
  type Agent,
  consumeStream,
  createAgentUIStreamResponse,
  type ToolSet,
  TypeValidationError,
} from "ai";
import { z } from "zod";
import { tooBusy } from "@/agent/busy";
import { type Chat, type Incoming, incoming, receive } from "@/agent/chat";
import type { AgentTrace } from "@/agent/trace";
import { admitAssistant } from "@/data/assistant-usage";
import type { ChatOwner } from "@/data/chats";
import { DomainError } from "@/db/errors";
import type { Problem } from "@/lib/chat";

const body = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/),
  message: incoming,
  // This only labels the trace, so a strange one is no reason to turn it away.
  trigger: z.string().catch(""),
});

/** What the browser says about this request. Nothing in it can be trusted. */
export type ChatRequest = z.output<typeof body>;

/** Who is asking, and how to answer them. */
export type Started<TOOLS extends ToolSet> = {
  owner: ChatOwner;
  trace?: AgentTrace;
  createAgent: (
    chat: Pick<Chat, "sent" | "refused"> & { denied?: string },
  ) => Agent<never, TOOLS>;
};

/**
 * Answers one request of a chat. `start` finds out who is asking, and returns an
 * agent that acts as them, with the trace that records it if there is one.
 * `later` is Next.js' `after`: it runs when the response has ended, whichever way
 * it did, and also when it never starts.
 */
export async function respond<TOOLS extends ToolSet>(
  request: Request,
  later: (task: () => Promise<void>) => void,
  start: (chat: ChatRequest) => Promise<Started<TOOLS>>,
): Promise<Response> {
  const parsed = body.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return Response.json(
      { error: "That isn't a conversation." },
      { status: 400 },
    );
  }
  const { id, message } = parsed.data;
  let trace: AgentTrace | undefined;
  let running: Promise<void> | undefined;
  let release: (() => Promise<void>) | undefined;
  later(async () => {
    try {
      await running;
      await trace?.close();
    } finally {
      await release?.();
    }
  });
  const report = (error: unknown) => {
    trace?.error(error);
    console.error(error);
  };

  try {
    const { owner, createAgent, ...started } = await start(parsed.data);
    trace = started.trace;
    if (!process.env.TOOL_APPROVAL_SECRET) {
      throw new Error("TOOL_APPROVAL_SECRET is not set");
    }
    const confirmed = hasYes(message);
    const admission = await admitAssistant(owner);
    release = admission.release;
    if (admission.denied && !confirmed) {
      trace?.limited(admission.denied);
      return refuse("USAGE_LIMIT", admission.denied);
    }
    // Only a matching, still-open approval can reach the local-only fallback.
    const chat = await receive(owner, id, message);
    return await createAgentUIStreamResponse({
      agent: createAgent({ ...chat, denied: admission.denied }),
      uiMessages: chat.messages,
      generateMessageId: () => chat.answerId,
      // Stops when the person has left, except for what they just confirmed.
      // Pressing Confirm and closing the page has to do what the card said, and
      // the answer has to be there when they come back.
      abortSignal: confirmed ? undefined : request.signal,
      ...(confirmed && {
        consumeSseStream({ stream }) {
          running = consumeStream({ stream, onError: report });
        },
      }),
      onUIMessageStepEnd: ({ responseMessage }) =>
        chat.saveStep(responseMessage),
      async onEnd({ responseMessage, outcome }) {
        if (outcome.status === "completed") return;
        await chat.saveRest(responseMessage).catch(report);
      },
      onError: (error) => {
        report(error);
        return error instanceof Error && error.message === tooBusy
          ? tooBusy
          : "The assistant isn't available right now. Try again in a minute.";
      },
    });
  } catch (error) {
    trace?.error(error);
    // One of its tools has changed since, in a way that old calls don't fit.
    if (TypeValidationError.isInstance(error)) {
      console.error(error);
      return refuse(
        "START_OVER",
        "This chat is from before an update, and can't go on. Start over to ask something new.",
      );
    }
    if (error instanceof DomainError) return refuse(error.code, error.message);
    throw error;
  }
}

const statuses: Record<Problem, number> = {
  START_OVER: 400,
  MOVED_ON: 409,
  USAGE_LIMIT: 429,
};

function refuse(code: string, error: string) {
  const status = statuses[code as Problem] ?? 401;
  return Response.json({ code, error }, { status });
}

/** Whether this is a yes to a card, so that something will be done. */
const hasYes = (message: Incoming) =>
  message.role === "assistant" &&
  message.parts.some(({ approval }) => approval.approved);
