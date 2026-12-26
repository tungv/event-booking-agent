import { forgetOldChats } from "@/data/chats";
import { report, turnAway } from "@/lib/daily-job";

export const maxDuration = 60;

/** Vercel calls this every day, with the secret. See `crons` in vercel.json. */
export async function GET(request: Request) {
  return (
    turnAway(request, "old chats are never deleted") ??
    report(await forgetOldChats())
  );
}
