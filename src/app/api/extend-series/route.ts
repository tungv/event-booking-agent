import { revalidateTag } from "next/cache";
import { extendEndlessSeries } from "@/data/endless-series";
import { tags } from "@/lib/cache-tags";
import { report, turnAway } from "@/lib/daily-job";

export const maxDuration = 60;

/** Vercel calls this every day, with the secret. See `crons` in vercel.json. */
export async function GET(request: Request) {
  const refusal = turnAway(request, "series without an end stop");
  if (refusal) return refusal;
  const { added, failed, storeIds } = await extendEndlessSeries();
  for (const id of storeIds) revalidateTag(tags.storeEvents(id), { expire: 0 });
  return report({ added, failed });
}
