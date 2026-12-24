import { del } from "@vercel/blob";
import { revalidateTag } from "next/cache";
import { after } from "next/server";
import { createEventAgent } from "@/agent/event-agent";
import { respond } from "@/agent/respond";
import { tags } from "@/lib/cache-tags";
import { currentProfile, requireStaff } from "@/lib/session";

export const maxDuration = 60;

export async function POST(
  request: Request,
  { params }: RouteContext<"/s/[store]/admin/assistant">,
) {
  const { store: slug } = await params;
  return respond(request, async () => {
    const [{ store, tenant }, user] = await Promise.all([
      requireStaff(slug),
      currentProfile(),
    ]);
    // updateTag() only works in server actions. This is the same for the
    // next visitor, and takes effect when the response has been sent.
    const refresh = () =>
      revalidateTag(tags.storeEvents(store.id), { expire: 0 });
    const agent = createEventAgent({
      store,
      tenant,
      staffName: user?.profile.name ?? "",
      onCreated: refresh,
      onDeleted: (mediaUrls) => {
        if (mediaUrls.length > 0) after(() => del(mediaUrls));
        refresh();
      },
    });
    return { agent };
  });
}
