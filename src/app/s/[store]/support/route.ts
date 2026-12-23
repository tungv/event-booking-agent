import { createAgentUIStreamResponse } from "ai";
import { z } from "zod";
import { createSupportAgent } from "@/agent/support-agent";
import { DomainError } from "@/db/errors";
import { currentProfile, requireAccount } from "@/lib/session";

export const maxDuration = 60;

const maxBytes = 200_000;
const body = z.object({ messages: z.array(z.unknown()).min(1).max(80) });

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
  try {
    // The proxy has checked for a session, but this decides whose it is.
    const [context, user] = await Promise.all([
      requireAccount(slug),
      currentProfile(),
    ]);
    return await createAgentUIStreamResponse({
      agent: createSupportAgent({
        ...context,
        customerName: user?.profile.name ?? "",
      }),
      uiMessages: parsed.data.messages,
      abortSignal: request.signal,
      onError: (error) => {
        console.error(error);
        return "The assistant isn't available right now. Try again in a minute.";
      },
    });
  } catch (error) {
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
