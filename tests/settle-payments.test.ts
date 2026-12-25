/**
 * The cron route. What settling does is in payments.test.ts. Here `settlePayments`
 * is kept to one store, or it would settle what other tests are busy with.
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { GET } from "@/app/api/settle-payments/route";
import { joinStore } from "@/data/accounts";
import { createBookings, getMyBooking } from "@/data/bookings";
import { createEvent, getAvailability } from "@/data/events";
import * as paymentsData from "@/data/payments";
import { createStore } from "@/data/stores";
import { withTenant } from "@/db/client";
import { events, shopifyConnections } from "@/db/schema";
import { fakeShopify, installFakeShopify } from "@/shopify/fake";

const run = crypto.randomUUID().slice(0, 8);
const userId = `test_${run}_cron_owner`;
const before = process.env.CRON_SECRET;
const real = paymentsData.settlePayments;

let owner: Client;
let storeId: string;
let settle: ReturnType<typeof spyOn<typeof paymentsData, "settlePayments">>;

beforeAll(async () => {
  settle = spyOn(paymentsData, "settlePayments").mockImplementation((options) =>
    real({ ...options, storeId }),
  );
  installFakeShopify();
  owner = new Client({
    connectionString: process.env.DATABASE_URL_UNPOOLED?.replace(
      "sslmode=require",
      "sslmode=verify-full",
    ),
  });
  await owner.connect();
  storeId = await createStore(userId, {
    slug: `test-${run}-cron`,
    name: "cron",
    tagline: "",
    timezone: "UTC",
    currency: "AUD",
  });
});
afterAll(async () => {
  settle.mockRestore();
  if (before === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = before;
  await owner.query("delete from bookings where store_id = $1", [storeId]);
  await owner.query("delete from stores where id = $1", [storeId]);
  await owner.end();
});

const call = (authorization?: string, query = "") =>
  GET(
    new Request(`http://localhost/api/settle-payments${query}`, {
      headers: authorization ? { authorization } : {},
    }),
  );
const run_ = () => {
  process.env.CRON_SECRET = "a-secret";
  return call("Bearer a-secret");
};
const nothing = { settled: 0, expired: 0, failed: 0, remaining: 0 };

describe.serial("the payments job", () => {
  test("is not for anyone else", async () => {
    process.env.CRON_SECRET = "a-secret";
    settle.mockClear();
    for (const wrong of [undefined, "Bearer ", "Bearer other", "a-secret"]) {
      expect((await call(wrong)).status).toBe(401);
    }
    expect(settle).not.toHaveBeenCalled();
  });

  test("never runs without a secret", async () => {
    delete process.env.CRON_SECRET;
    settle.mockClear();
    const log = spyOn(console, "error").mockImplementation(() => {});
    expect((await call("Bearer undefined")).status).toBe(500);
    expect(log).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
    log.mockRestore();
  });

  test("looks for refunds, unless only open payments are asked for", async () => {
    settle.mockClear();
    expect((await run_()).status).toBe(200);
    expect((await call("Bearer a-secret", "?only=open")).status).toBe(200);
    expect(settle.mock.calls).toEqual([
      [{ recheckPaid: true }],
      [{ recheckPaid: false }],
    ]);
  });

  test("frees what wasn't paid in time, and fails if it can't", async () => {
    const staff = { storeId, userId };
    const shop = fakeShopify(storeId);
    const { variantId, productId } = shop.setVariant();
    await withTenant(staff, (tx) =>
      tx
        .insert(shopifyConnections)
        .values({ storeId, shopDomain: `test-${run}-cron.myshopify.com` }),
    );
    const eventId = await createEvent(
      staff,
      {
        slug: "event",
        title: "Event",
        summary: "",
        description: "",
        location: "",
        priceMinor: 100,
        status: "published",
      },
      [],
      [
        {
          startsAt: new Date(Date.now() + 86_400_000),
          endsAt: new Date(Date.now() + 90_000_000),
          capacity: 5,
        },
      ],
    );
    await withTenant(staff, (tx) =>
      tx
        .update(events)
        .set({ shopifyVariantId: variantId, shopifyProductId: productId })
        .where(eq(events.id, eventId)),
    );
    const [{ sessionId }] = await getAvailability({ storeId, userId: null });
    const tenant = { storeId, userId: `test_${run}_cron_ann` };
    const accountId = await joinStore(tenant, { name: "ann", email: "" });
    const [{ id }] = await createBookings(tenant, accountId, {
      sessionIds: [sessionId],
      seats: 2,
      note: "",
    });
    await owner.query(
      "update payments set expires_at = now() - interval '1 minute' where store_id = $1",
      [storeId],
    );

    const log = spyOn(console, "error").mockImplementation(() => {});
    shop.fail("getOrderState");
    const failed = await run_();
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ ...nothing, failed: 1 });
    log.mockRestore();

    shop.recover();
    const response = await run_();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...nothing, expired: 1 });
    expect((await getMyBooking(tenant, { id }))?.status).toBe("cancelled");
  });
});
