import { revalidateTag } from "next/cache";
import { createEventAgent } from "@/agent/event-agent";
import { respond } from "@/agent/respond";
import { tags } from "@/lib/cache-tags";
import { currentProfile, requireStaff } from "@/lib/session";

// Writing an event can take a model most of a minute.
export const maxDuration = 120;

export async function POST(
  request: Request,
  { params }: RouteContext<"/s/[store]/admin/assistant">,
) {
  const { store: slug } = await params;
  return respond(request, async ({ id, sent }) => {
    const [{ store, tenant }, user] = await Promise.all([
      requireStaff(slug),
      currentProfile(),
    ]);
    const agent = createEventAgent({
      store,
      tenant,
      staffName: user?.profile.name ?? "",
      chatId: id,
      sent,
      // updateTag() only works in server actions. This is the same for the
      // next visitor, and takes effect when the response has been sent.
      onCreated: () => revalidateTag(tags.storeEvents(store.id), { expire: 0 }),
    });
    return { agent };
  });
}
