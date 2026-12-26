import { settlePayments } from "@/data/payments";
import { report, turnAway } from "@/lib/daily-job";

// Longer than the 50 seconds that settlePayments starts new work for.
export const maxDuration = 60;

/**
 * Vercel calls this every day, with the secret. See `crons` in vercel.json. With
 * `?only=open` it leaves out looking for refunds, for a schedule that runs often.
 */
export async function GET(request: Request) {
  const refusal = turnAway(request, "unpaid bookings keep their seats");
  if (refusal) return refusal;
  const only = new URL(request.url).searchParams.get("only");
  return report(await settlePayments({ recheckPaid: only !== "open" }));
}
