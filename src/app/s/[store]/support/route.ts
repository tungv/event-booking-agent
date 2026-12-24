import { after } from "next/server";
import { supportModel } from "@/agent/model";
import { respond } from "@/agent/respond";
import { createSupportAgent } from "@/agent/support-agent";
import { startTrace } from "@/agent/trace";
import { currentProfile, requireAccount } from "@/lib/session";

export const maxDuration = 60;

export async function POST(
  request: Request,
  { params }: RouteContext<"/s/[store]/support">,
) {
  const { store: slug } = await params;
  return respond(request, async ({ messages, id, trigger, sent }) => {
    // The proxy has checked for a session, but this decides whose it is.
    const [context, user] = await Promise.all([
      requireAccount(slug),
      currentProfile(),
    ]);
    const customerName = user?.profile.name ?? "";
    const trace = startTrace({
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
    // Runs when the response ends, and also when it's cut off or never starts.
    after(() => trace.close());
    return {
      agent: createSupportAgent(
        { ...context, customerName, chatId: id, sent },
        supportModel,
        trace,
      ),
      trace,
    };
  });
}
