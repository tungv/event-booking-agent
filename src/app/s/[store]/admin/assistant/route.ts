import { del } from "@vercel/blob";
import { revalidateTag } from "next/cache";
import { after } from "next/server";
import { restore } from "@/agent/chat";
import { createEventAgent } from "@/agent/event-agent";
import { eventModel } from "@/agent/model";
import { respond } from "@/agent/respond";
import { startTrace } from "@/agent/trace";
import { chatHistory, forgetChats } from "@/data/chats";
import { tags } from "@/lib/cache-tags";
import { currentProfile, requireStaff } from "@/lib/session";

// Writing an event can take a model most of a minute.
export const maxDuration = 120;

type Context = RouteContext<"/s/[store]/admin/assistant">;

export async function POST(request: Request, { params }: Context) {
  const { store: slug } = await params;
  return respond(request, after, async ({ id, message, trigger }) => {
    const [{ store, tenant, accountId }, user] = await Promise.all([
      requireStaff(slug),
      currentProfile(),
    ]);
    const staffName = user?.profile.name ?? "";
    const trace = startTrace({
      agent: "event",
      tenant,
      accountId,
      person: { name: staffName, storeName: store.name },
      chatId: id,
      model: eventModel,
      lastMessage: message,
      retry: trigger === "regenerate-message",
      signal: request.signal,
    });
    return {
      owner: { tenant, accountId, agent: "event" },
      trace,
      createAgent: ({ sent, refused, denied }) =>
        createEventAgent(
          {
            store,
            tenant,
            staffName,
            chatId: id,
            sent,
            // updateTag() only works in server actions. This is the same for the
            // next visitor, and takes effect when the response has been sent.
            onCreated: () =>
              revalidateTag(tags.storeEvents(store.id), { expire: 0 }),
            removeImages: (urls) => after(() => del(urls)),
            denied,
            onRefused: refused,
          },
          eventModel,
          trace,
        ),
    };
  });
}

async function find({ params }: Context) {
  const { store, tenant, accountId } = await requireStaff((await params).store);
  return { store, owner: { tenant, accountId, agent: "event" as const } };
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
  await forgetChats(owner);
  return new Response(null, { status: 204 });
}
