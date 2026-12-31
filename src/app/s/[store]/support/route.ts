import { after } from "next/server";
import { restore } from "@/agent/chat";
import { supportModel } from "@/agent/model";
import { respond } from "@/agent/respond";
import { createSupportAgent } from "@/agent/support-agent";
import { startTrace } from "@/agent/trace";
import { chatHistory, forgetChats } from "@/data/chats";
import { currentProfile, getStoreContext, requireAccount } from "@/lib/session";

export const maxDuration = 60;

type Context = RouteContext<"/s/[store]/support">;

export async function POST(request: Request, { params }: Context) {
  const { store: slug } = await params;
  return respond(request, after, async ({ id, message, trigger }) => {
    // The proxy has checked for a session, but this decides whose it is.
    const [context, user] = await Promise.all([
      requireAccount(slug),
      currentProfile(),
    ]);
    const { store, tenant, accountId } = context;
    const customerName = user?.profile.name ?? "";
    const trace = startTrace({
      agent: "support",
      tenant,
      accountId,
      person: { name: customerName, storeName: store.name },
      chatId: id,
      model: supportModel,
      lastMessage: message,
      retry: trigger === "regenerate-message",
      signal: request.signal,
    });
    return {
      owner: { tenant, accountId, agent: "support" },
      trace,
      createAgent: ({ sent, refused, denied }) =>
        createSupportAgent(
          {
            ...context,
            customerName,
            chatId: id,
            sent,
            denied,
            onRefused: refused,
          },
          supportModel,
          trace,
        ),
    };
  });
}

/** Looking at the chat is no reason to open an account, so this doesn't. */
async function find({ params }: Context) {
  const { store, membership, tenant } = await getStoreContext(
    (await params).store,
  );
  const owner = membership && {
    tenant,
    accountId: membership.accountId,
    agent: "support" as const,
  };
  return { store, owner };
}

/** Their chat, for when they come back to it. */
export async function GET(request: Request, context: Context) {
  const { store, owner } = await find(context);
  const query = new URL(request.url).searchParams;
  if (query.has("history"))
    return Response.json(owner ? await chatHistory(owner) : []);
  const selected = query.get("chat") ?? undefined;
  const chat = owner
    ? await restore(owner, store.timezone, undefined, selected)
    : { messages: [], id: undefined };
  return Response.json(chat, {
    status: selected !== undefined && !chat.id ? 404 : 200,
  });
}

/** Clears all chats with this assistant. */
export async function DELETE(_: Request, context: Context) {
  const { owner } = await find(context);
  if (owner) await forgetChats(owner);
  return new Response(null, { status: 204 });
}
