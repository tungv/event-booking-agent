/**
 * Who can start the job that deletes old chats. What it does is in chats.test.ts.
 * It doesn't really run here, or it would delete what those tests are busy with.
 */
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { GET } from "@/app/api/forget-chats/route";
import * as chats from "@/data/chats";
import { crons } from "../vercel.json";

const before = process.env.CRON_SECRET;
const forget = spyOn(chats, "forgetOldChats");
afterAll(() => {
  forget.mockRestore();
  if (before === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = before;
});

const call = (authorization?: string) =>
  GET(
    new Request("http://localhost/api/forget-chats", {
      headers: authorization ? { authorization } : {},
    }),
  );

describe.serial("the job for old chats", () => {
  test("runs for Vercel, which hears when something failed", async () => {
    process.env.CRON_SECRET = "a-secret";
    for (const [failed, status] of [
      [0, 200],
      [1, 500],
    ]) {
      forget.mockResolvedValueOnce({ forgotten: 2, failed });
      const response = await call("Bearer a-secret");
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ forgotten: 2, failed });
    }
    expect(crons.map(({ path }) => path)).toContain("/api/forget-chats");
  });

  test("not for anyone else", async () => {
    process.env.CRON_SECRET = "a-secret";
    forget.mockClear();
    for (const wrong of [undefined, "Bearer ", "Bearer other", "a-secret"]) {
      expect((await call(wrong)).status).toBe(401);
    }
    expect(forget).not.toHaveBeenCalled();
  });

  test("and never without a secret", async () => {
    delete process.env.CRON_SECRET;
    forget.mockClear();
    const log = spyOn(console, "error").mockImplementation(() => {});
    expect((await call("Bearer undefined")).status).toBe(500);
    expect(log).toHaveBeenCalledTimes(1);
    expect(forget).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
