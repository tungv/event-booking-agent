import { createAgentUIStreamResponse } from "ai";
import { after } from "next/server";
import { z } from "zod";
import { supportModel } from "@/agent/model";
import { createSupportAgent } from "@/agent/support-agent";
import { type AgentTrace, startTrace } from "@/agent/trace";
import { DomainError } from "@/db/errors";
import { currentProfile, requireAccount } from "@/lib/session";

export const maxDuration = 60;

const maxBytes = 200_000;
const body = z.object({
  messages: z.array(z.unknown()).min(1).max(80),
  // These only label the trace, so a strange one is no reason to turn it away.
  id: z
    .string()
    .regex(/^[\w-]{1,64}$/)
    .catch(() => crypto.randomUUID()),
  trigger: z.string().catch(""),
});

export async function POST(
  request: Request,
  { params }: RouteContext<"/s/[store]/support">,
) {
  const { store: slug } = await params;
  if (!process.env.TOOL_APPROVAL_SECRET) {
    console.error("TOOL_APPROVAL_SECRET is not set");
    return Response.json({ error: "Not configured." }, { status: 500 });
  }
  const text = await request.text();
  const parsed = body.safeParse(
    text.length <= maxBytes ? safeJson(text) : undefined,
  );
  if (!parsed.success) {
    return Response.json(
      { error: "This conversation is too long. Start a new one." },
      { status: 400 },
    );
  }
  let trace: AgentTrace | undefined;
  try {
    // The proxy has checked for a session, but this decides whose it is.
    const [context, user] = await Promise.all([
      requireAccount(slug),
      currentProfile(),
    ]);
    const { messages, id, trigger } = parsed.data;
    const customerName = user?.profile.name ?? "";
    const started = startTrace({
      tenant: context.tenant,
      accountId: context.accountId,
      customer: { name: customerName, storeName: context.store.name },
      chatId: id,
      model:
        typeof supportModel === "string" ? supportModel : supportModel.modelId,
      lastMessage: messages.at(-1),
      retry: trigger === "regenerate-message",
      signal: request.signal,
    });
    trace = started;
    // Runs when the response ends, and also when it's cut off or never starts.
    after(() => started.close());
    return await createAgentUIStreamResponse({
      agent: createSupportAgent(
        { ...context, customerName },
        supportModel,
        started,
      ),
      uiMessages: messages,
      abortSignal: request.signal,
      onError: (error) => {
        started.error(error);
        console.error(error);
        return "The assistant isn't available right now. Try again in a minute.";
      },
    });
  } catch (error) {
    trace?.error(error);
    if (error instanceof DomainError) {
      return Response.json({ error: error.message }, { status: 401 });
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
