import "server-only";

/**
 * Vercel starts the daily jobs with a secret: see `crons` in vercel.json. Returns
 * what to tell anyone else, or null when it's Vercel.
 */
export function turnAway(request: Request, withoutSecret: string) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error(`CRON_SECRET is not set, so ${withoutSecret}.`);
    return Response.json({ error: "Not set up." }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "No access." }, { status: 401 });
  }
  return null;
}

/** Vercel shows anything but a success as a failed job. */
export const report = <T extends { failed: number }>(result: T) =>
  Response.json(result, { status: result.failed > 0 ? 500 : 200 });
