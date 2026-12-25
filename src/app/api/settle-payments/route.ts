import { settlePayments } from "@/data/payments";

// Longer than the 50 seconds that settlePayments starts new work for.
export const maxDuration = 60;

/**
 * Vercel calls this every day, with the secret. See `crons` in vercel.json. With
 * `?only=open` it leaves out looking for refunds, for a schedule that runs often.
 */
export async function GET(request: Request) {
  const authorization = request.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error(
      "CRON_SECRET is not set, so unpaid bookings keep their seats.",
    );
    return Response.json({ error: "Not set up." }, { status: 500 });
  }
  if (authorization !== `Bearer ${secret}`) {
    return Response.json({ error: "No access." }, { status: 401 });
  }
  const only = new URL(request.url).searchParams.get("only");
  const result = await settlePayments({ recheckPaid: only !== "open" });
  // Anything but a success is shown as a failed job in Vercel.
  return Response.json(result, { status: result.failed > 0 ? 500 : 200 });
}
