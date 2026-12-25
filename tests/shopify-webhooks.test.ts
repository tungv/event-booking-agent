/** What Shopify's webhooks do. Each test has its own store and shop address. */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { eq } from "drizzle-orm";
import * as cache from "next/cache";
import { Client } from "pg";
import { POST } from "@/app/api/shopify/webhooks/route";
import { joinStore } from "@/data/accounts";
import { createBookings, getMyBooking } from "@/data/bookings";
import { createEvent, getAvailability } from "@/data/events";
import { saveApp } from "@/data/shopify";
import { createStore } from "@/data/stores";
import { withTenant } from "@/db/client";
import { events, shopifyConnections, shopifyTokens } from "@/db/schema";
import { tags } from "@/lib/cache-tags";
import { ShopifyError } from "@/shopify/errors";
import { fakeShopify, installFakeShopify } from "@/shopify/fake";
import { sign } from "@/shopify/hmac";

const run = crypto.randomUUID().slice(0, 8);
/** Every store's app has a secret of its own. */
const secretOf = (name: string) => `webhook-secret-of-${name}`;

let owner: Client;
const storeIds: string[] = [];

beforeAll(async () => {
  installFakeShopify();
  owner = new Client({
    connectionString: process.env.DATABASE_URL_UNPOOLED?.replace(
      "sslmode=require",
      "sslmode=verify-full",
    ),
  });
  await owner.connect();
});
afterAll(async () => {
  await owner.query("delete from bookings where store_id = any($1)", [
    storeIds,
  ]);
  await owner.query("delete from stores where id = any($1)", [storeIds]);
  await owner.end();
});

async function deliver(
  topic: string,
  shopDomain: string,
  payload: unknown,
  { signature, secret }: { signature?: string | null; secret?: string } = {},
) {
  const body = JSON.stringify(payload);
  // As Shopify does it, with the secret of the app in that shop.
  const own = secretOf(shopDomain.split(".")[0].replace(`test-${run}-`, ""));
  const headers = new Headers({
    "x-shopify-topic": topic,
    "x-shopify-shop-domain": shopDomain,
  });
  const hmac =
    signature === undefined ? sign(secret ?? own, body, "base64") : signature;
  if (hmac !== null) headers.set("x-shopify-hmac-sha256", hmac);
  const response = await POST(
    new Request("http://localhost/api/shopify/webhooks", {
      method: "POST",
      headers,
      body,
    }),
  );
  return response.status;
}

/** A connected store with one booking of 2 seats that's waiting to be paid. */
async function open(name: string, shopName = name) {
  const userId = `test_${run}_hook_${name}_owner`;
  const storeId = await createStore(userId, {
    slug: `test-${run}-hook-${name}`,
    name,
    tagline: "",
    timezone: "UTC",
    currency: "AUD",
  });
  storeIds.push(storeId);
  const staff = { storeId, userId };
  const domain = `test-${run}-${shopName}.myshopify.com`;
  const shop = fakeShopify(storeId);
  const { variantId, productId } = shop.setVariant({ priceMinor: 5000 });
  await withTenant(staff, async (tx) => {
    await tx.insert(shopifyConnections).values({ storeId, shopDomain: domain });
    await tx.insert(shopifyTokens).values({
      storeId,
      clientId: name,
      clientSecret: secretOf(name),
      accessToken: "access",
      accessTokenExpiresAt: new Date(),
      refreshToken: "refresh",
      refreshTokenExpiresAt: new Date(),
    });
  });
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
  const tenant = { storeId, userId: `test_${run}_hook_${name}_ann` };
  const accountId = await joinStore(tenant, { name: "ann", email: "" });
  const [{ id }] = await createBookings(tenant, accountId, {
    sessionIds: [sessionId],
    seats: 2,
    note: "",
  });
  const payment = async () => {
    const { rows } = await owner.query(
      "select * from payments where store_id = $1",
      [storeId],
    );
    return rows[0];
  };
  const made = await payment();
  /** Like Shopify's, unlike the fake's, its number fits in a JSON number. */
  const pay = () => {
    shop.pay(made.shopify_draft_order_id);
    const draft = shop.draftOrders.get(made.shopify_draft_order_id);
    if (!draft) throw new Error("There's no draft order.");
    const number = crypto.getRandomValues(new Uint32Array(1))[0] + 1e12;
    draft.orderId = `gid://shopify/Order/${number}`;
    return {
      id: number,
      admin_graphql_api_id: draft.orderId,
      note_attributes: [{ name: "doorlist_payment", value: made.id }],
    };
  };
  return {
    storeId,
    domain,
    shop,
    pay,
    payment,
    draftId: made.shopify_draft_order_id as string,
    paymentId: made.id as string,
    state: async (): Promise<unknown[]> => {
      const booking = await getMyBooking(tenant, { id });
      return [booking?.status, booking?.paymentStatus];
    },
    connection: async () => {
      const { rows } = await owner.query(
        "select status from shopify_connections where store_id = $1",
        [storeId],
      );
      return rows[0].status;
    },
  };
}

const unpaid = ["pending", "unpaid"];
const paid = ["pending", "paid"];

// One at a time, because some watch what's logged.
describe.serial("a webhook", () => {
  test("has to be signed by Shopify", async () => {
    const { domain, pay, state, connection } = await open("signed");
    const order = pay();
    for (const signature of [
      null,
      "",
      "wrong",
      sign("another-secret", JSON.stringify(order), "base64"),
      sign(secretOf("signed"), "{}", "base64"),
      sign("", JSON.stringify(order), "base64"),
    ]) {
      expect(await deliver("orders/paid", domain, order, { signature })).toBe(
        401,
      );
      expect(
        await deliver("app/uninstalled", domain, order, { signature }),
      ).toBe(401);
    }
    expect(await state()).toEqual(unpaid);
    expect(await connection()).toBe("active");
  });

  test("from a shop that no store has isn't believed", async () => {
    const { pay, state, connection } = await open("unknown");
    const order = pay();
    const secret = secretOf("unknown");
    for (const stranger of [
      `test-${run}-nobody.myshopify.com`,
      "evil.com",
      "",
    ]) {
      expect(await deliver("orders/paid", stranger, order)).toBe(401);
      expect(await deliver("orders/paid", stranger, order, { secret })).toBe(
        401,
      );
      expect(await deliver("app/uninstalled", stranger, {}, { secret })).toBe(
        401,
      );
    }
    expect(await state()).toEqual(unpaid);
    expect(await connection()).toBe("active");
  });

  test("signed by one store's app can't name another's shop", async () => {
    await open("signer");
    const { domain, pay, state, shop, connection } = await open("named");
    const order = pay();
    shop.fail("shopCurrency", new ShopifyError("Gone.", "disconnected"));
    const secret = secretOf("signer");
    expect(await deliver("orders/paid", domain, order, { secret })).toBe(401);
    expect(await deliver("app/uninstalled", domain, {}, { secret })).toBe(401);
    expect(await state()).toEqual(unpaid);
    expect(await connection()).toBe("active");
  });

  test("only reaches the stores whose app signed it", async () => {
    // One had the shop before, with an app of its own.
    const old = await open("previous", "shared");
    await owner.query(
      "update shopify_connections set status = 'disconnected' where store_id = $1",
      [old.storeId],
    );
    const now = await open("current", "shared");
    const revalidate = spyOn(cache, "revalidateTag");
    const reached = async (name: string) => {
      revalidate.mockClear();
      const secret = secretOf(name);
      const topic = "products/update";
      expect(await deliver(topic, now.domain, { id: 1 }, { secret })).toBe(200);
      return revalidate.mock.calls.map(([tag]) => tag);
    };
    expect(await reached("current")).toEqual([tags.storePrices(now.storeId)]);
    expect(await reached("previous")).toEqual([tags.storePrices(old.storeId)]);
    revalidate.mockRestore();
  });

  test("of an app that was saved but not approved isn't believed", async () => {
    const { domain, storeId, pay, state } = await open("replacing");
    const tenant = { storeId, userId: `test_${run}_hook_replacing_owner` };
    const secret = secretOf("replacement");
    await saveApp(tenant, {
      shopDomain: domain,
      clientId: "replacement",
      clientSecret: secret,
    });
    const order = pay();
    expect(await deliver("orders/paid", domain, order, { secret })).toBe(401);
    expect(await state()).toEqual(unpaid);
    // The one it's connected with still is.
    expect(await deliver("orders/paid", domain, order)).toBe(200);
    expect(await state()).toEqual(paid);
  });

  test("marks a booking paid, however often it comes", async () => {
    const { domain, pay, state, payment } = await open("paid");
    const order = pay();
    expect(await deliver("orders/paid", domain, order)).toBe(200);
    expect(await state()).toEqual(paid);
    const after = await payment();
    expect(after).toMatchObject({ status: "paid", amount_minor: 10000 });
    expect(await deliver("orders/paid", domain, order)).toBe(200);
    expect(await state()).toEqual(paid);
    expect(await payment()).toMatchObject({
      status: "paid",
      amount_minor: 10000,
    });
  });

  test("is only a hint about what was paid", async () => {
    const { domain, paymentId, state } = await open("hint");
    const claim = {
      id: 1,
      financial_status: "paid",
      total_price: "0.00",
      note_attributes: [{ name: "doorlist_payment", value: paymentId }],
    };
    expect(await deliver("orders/paid", domain, claim)).toBe(200);
    expect(await state()).toEqual(unpaid);
  });

  test("can't touch another store's payment", async () => {
    const mine = await open("forger");
    const theirs = await open("forged");
    const order = theirs.pay();
    expect(await deliver("orders/paid", mine.domain, order)).toBe(200);
    expect(await theirs.state()).toEqual(unpaid);
    expect(await mine.state()).toEqual(unpaid);
  });

  test("without the attribute, goes by the order", async () => {
    const { domain, pay, state, shop, draftId } = await open("byorder");
    const order = pay();
    await deliver("orders/paid", domain, order);
    shop.cancel(draftId);
    const { note_attributes: _, ...bare } = order;
    expect(await deliver("orders/cancelled", domain, bare)).toBe(200);
    expect(await state()).toEqual(["cancelled", "refunded"]);
  });

  test("tells about a refund", async () => {
    const { domain, pay, state, shop, draftId } = await open("refunded");
    const order = pay();
    await deliver("orders/paid", domain, order);
    shop.refund(draftId);
    const refund = { id: 1, order_id: order.id };
    expect(await deliver("refunds/create", domain, refund)).toBe(200);
    expect(await state()).toEqual(["cancelled", "refunded"]);
    expect(await deliver("refunds/create", domain, refund)).toBe(200);
    expect(await state()).toEqual(["cancelled", "refunded"]);
  });

  test("is sent again when Shopify can't be asked", async () => {
    const { domain, pay, state, shop } = await open("failing");
    const order = pay();
    const log = spyOn(console, "error").mockImplementation(() => {});
    shop.fail("getOrderState");
    expect(await deliver("orders/paid", domain, order)).toBe(500);
    log.mockRestore();
    expect(await state()).toEqual(unpaid);
    shop.recover();
    expect(await deliver("orders/paid", domain, order)).toBe(200);
    expect(await state()).toEqual(paid);
  });

  test("disconnects a store that removed the app", async () => {
    const { domain, connection, shop } = await open("removed");
    shop.fail("shopCurrency", new ShopifyError("Gone.", "disconnected"));
    expect(await deliver("app/uninstalled", domain, {})).toBe(200);
    expect(await connection()).toBe("disconnected");
    expect(await deliver("app/uninstalled", domain, {})).toBe(200);
    expect(await connection()).toBe("disconnected");
  });

  test("about an app that's connected again by now changes nothing", async () => {
    const { domain, connection, shop } = await open("returned");
    expect(await deliver("app/uninstalled", domain, {})).toBe(200);
    expect(await connection()).toBe("active");
    // Not knowing isn't a reason to end it either.
    const log = spyOn(console, "error").mockImplementation(() => {});
    shop.fail("shopCurrency", new ShopifyError("Down.", "unavailable"));
    expect(await deliver("app/uninstalled", domain, {})).toBe(500);
    log.mockRestore();
    expect(await connection()).toBe("active");
  });

  test("isn't asked for again when that can't help", async () => {
    const { domain, pay, state, shop } = await open("hopeless");
    const order = pay();
    const log = spyOn(console, "error").mockImplementation(() => {});
    shop.fail("getOrderState", new ShopifyError("Too old.", "hidden"));
    expect(await deliver("orders/paid", domain, order)).toBe(200);
    log.mockRestore();
    expect(await state()).toEqual(unpaid);
  });

  test("about a product refreshes the prices", async () => {
    const { domain, storeId } = await open("repriced");
    const revalidate = spyOn(cache, "revalidateTag");
    expect(await deliver("products/update", domain, { id: 1 })).toBe(200);
    expect(revalidate.mock.calls).toEqual([
      [tags.storePrices(storeId), { expire: 0 }],
    ]);
    revalidate.mockRestore();
  });

  test("about something else is left alone", async () => {
    const { domain, state } = await open("else");
    expect(await deliver("customers/create", domain, { id: 1 })).toBe(200);
    expect(await state()).toEqual(unpaid);
  });
});
