import { revalidateTag } from "next/cache";
import { after } from "next/server";
import { createEventAgent } from "@/agent/event-agent";
import { eventModel } from "@/agent/model";
import { respond } from "@/agent/respond";
import { startTrace } from "@/agent/trace";
import { tags } from "@/lib/cache-tags";
import { currentProfile, requireStaff } from "@/lib/session";

// Writing an event can take a model most of a minute.
export const maxDuration = 120;

export async function POST(
  request: Request,
  { params }: RouteContext<"/s/[store]/admin/assistant">,
) {
  const { store: slug } = await params;
  return respond(request, async ({ messages, id, trigger, sent }) => {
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
      lastMessage: messages.at(-1),
      retry: trigger === "regenerate-message",
      signal: request.signal,
    });
    // Runs when the response ends, and also when it's cut off or never starts.
    after(() => trace.close());
    const agent = createEventAgent(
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
      },
      eventModel,
      trace,
    );
    return { agent, trace };
  });
}
