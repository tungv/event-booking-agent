import { revalidateTag } from "next/cache";
import { extendEndlessSeries } from "@/data/endless-series";
import { tags } from "@/lib/cache-tags";

export const maxDuration = 60;

/** Vercel calls this every day, with the secret. See `crons` in vercel.json. */
export async function GET(request: Request) {
  const authorization = request.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("CRON_SECRET is not set, so series without an end stop.");
    return Response.json({ error: "Not set up." }, { status: 500 });
  }
  if (authorization !== `Bearer ${secret}`) {
    return Response.json({ error: "No access." }, { status: 401 });
  }
  const { added, failed, storeIds } = await extendEndlessSeries();
  for (const id of storeIds) revalidateTag(tags.storeEvents(id), { expire: 0 });
  // Anything but a success is shown as a failed job in Vercel.
  return Response.json({ added, failed }, { status: failed > 0 ? 500 : 200 });
}
