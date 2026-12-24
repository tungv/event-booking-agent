/** Who can start the daily job. What it does is in authorization.test.ts. */
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { GET } from "@/app/api/extend-series/route";

const before = process.env.CRON_SECRET;
afterAll(() => {
  if (before === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = before;
});

const call = (authorization?: string) =>
  GET(
    new Request("http://localhost/api/extend-series", {
      headers: authorization ? { authorization } : {},
    }),
  );

describe.serial("the daily job", () => {
  test("runs for Vercel", async () => {
    process.env.CRON_SECRET = "a-secret";
    const response = await call("Bearer a-secret");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ failed: 0 });
  });

  test("not for anyone else", async () => {
    process.env.CRON_SECRET = "a-secret";
    for (const wrong of [undefined, "Bearer ", "Bearer other", "a-secret"]) {
      expect((await call(wrong)).status).toBe(401);
    }
  });

  test("and never without a secret", async () => {
    delete process.env.CRON_SECRET;
    const log = spyOn(console, "error").mockImplementation(() => {});
    expect((await call("Bearer undefined")).status).toBe(500);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
