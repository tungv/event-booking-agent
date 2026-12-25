/** The real client, against a pretend Shopify. */
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { getConnection, saveApp, saveConnection } from "@/data/shopify";
import { createStore } from "@/data/stores";
import { withPayments } from "@/db/client";
import { shopifyTokens } from "@/db/schema";
import { ShopifyAdmin } from "@/shopify/admin";
import { accessToken } from "@/shopify/tokens";
import {
  appNamed,
  pretendShop,
  type Sent,
  tokenReply,
  tokensExpiring,
  wait,
} from "./shopify-http";

const money = (amount: string, currencyCode = "AUD") => ({
  shopMoney: { amount, currencyCode },
});

/** A client for a shop that answers each operation with what's given. */
function client(answers: Record<string, unknown | ((sent: Sent) => unknown)>) {
  const shop = pretendShop((sent) => {
    const answer = answers[sent.operation];
    if (answer === undefined) throw new Error(`Unexpected ${sent.operation}`);
    if (typeof answer === "function") return answer(sent);
    return answer instanceof Response ? answer.clone() : { data: answer };
  });
  const admin = new ShopifyAdmin(shop.shopDomain, async () => "token");
  return { admin, ...shop };
}

const variant = (title: string, price: string, status = "ACTIVE") => ({
  id: "gid://shopify/ProductVariant/1",
  title,
  price,
  product: { id: "gid://shopify/Product/2", title: "Night", status },
});

describe("the client", () => {
  test("only talks to a shop at Shopify", () => {
    expect(
      () => new ShopifyAdmin("evil.com/x.myshopify.com", async () => ""),
    ).toThrow("address");
  });

  test("asks for the shop's currency", async () => {
    const { admin, sent } = client({
      ShopCurrency: { shop: { currencyCode: "NZD" } },
    });
    expect(await admin.shopCurrency()).toBe("NZD");
    expect(sent).toMatchObject([
      { path: "/admin/api/2026-10/graphql.json", token: "token" },
    ]);
  });

  test("lists variants, without archived products", async () => {
    const { admin, sent } = client({
      Variants: {
        shop: { currencyCode: "AUD" },
        productVariants: {
          nodes: [
            variant("Default Title", "19.99"),
            variant("Front row", "40.00"),
            variant("Gone", "1.00", "ARCHIVED"),
          ],
        },
      },
    });
    expect(await admin.listVariants("night: (a)")).toEqual([
      {
        variantId: "gid://shopify/ProductVariant/1",
        productId: "gid://shopify/Product/2",
        title: "Night",
        priceMinor: 1999,
        currency: "AUD",
      },
      expect.objectContaining({ title: "Night – Front row", priceMinor: 4000 }),
    ]);
    expect(sent[0].variables).toEqual({ query: "night   a" });
  });

  test("knows which currencies have no cents", async () => {
    const { admin } = client({
      Variant: {
        shop: { currencyCode: "JPY" },
        productVariant: variant("Default Title", "1500.0"),
      },
    });
    expect(await admin.getVariant("v")).toMatchObject({
      priceMinor: 1500,
      currency: "JPY",
    });
  });

  test("has nothing for a variant that's gone", async () => {
    const { admin } = client({
      Variant: { shop: { currencyCode: "AUD" }, productVariant: null },
    });
    expect(await admin.getVariant("v")).toBeNull();
  });

  const line = {
    variantId: "v1",
    quantity: 2,
    bookingReference: "ABC",
    date: "1 May",
  };

  test("makes a draft order without prices", async () => {
    const { admin, sent } = client({
      CreateDraftOrder: {
        draftOrderCreate: {
          draftOrder: { id: "d1", invoiceUrl: "https://pay" },
          userErrors: [],
        },
      },
    });
    expect(
      await admin.createDraftOrder({ transactionId: "t1", lines: [line] }),
    ).toEqual({ draftOrderId: "d1", invoiceUrl: "https://pay" });
    expect(sent[0].variables).toEqual({
      input: {
        lineItems: [
          {
            variantId: "v1",
            quantity: 2,
            customAttributes: [
              { key: "_doorlist_payment", value: "t1" },
              { key: "_doorlist_booking", value: "ABC" },
              { key: "Date", value: "1 May" },
            ],
          },
        ],
        customAttributes: [{ key: "doorlist_payment", value: "t1" }],
        acceptAutomaticDiscounts: true,
        allowDiscountCodesInCheckout: true,
      },
    });
  });

  test("says what Shopify objected to", async () => {
    const { admin } = client({
      CreateDraftOrder: {
        draftOrderCreate: {
          draftOrder: null,
          userErrors: [{ field: null, message: "Variant is gone." }],
        },
      },
    });
    expect(
      admin.createDraftOrder({ transactionId: "t", lines: [line] }),
    ).rejects.toThrow("Variant is gone.");
  });

  test("errors of a query aren't an empty answer", async () => {
    const { admin } = client({
      ShopCurrency: () => ({ errors: [{ message: "Access denied" }] }),
    });
    expect(admin.shopCurrency()).rejects.toThrow("Access denied");
  });

  test("tries again when throttled, a few times", async () => {
    let calls = 0;
    const throttled = () =>
      new Response("{}", { status: 429, headers: { "Retry-After": "0" } });
    const { admin } = client({
      ShopCurrency: () => {
        calls++;
        if (calls === 1) return throttled();
        if (calls === 2) {
          return {
            errors: [
              { message: "Throttled", extensions: { code: "THROTTLED" } },
            ],
            extensions: {
              cost: {
                requestedQueryCost: 1,
                throttleStatus: { currentlyAvailable: 9, restoreRate: 50 },
              },
            },
          };
        }
        return { data: { shop: { currencyCode: "AUD" } } };
      },
    });
    expect(await admin.shopCurrency()).toBe("AUD");
    expect(calls).toBe(3);

    const always = client({ ShopCurrency: throttled });
    expect(always.admin.shopCurrency()).rejects.toThrow("429");
  });

  test("asks for another token when one is rejected", async () => {
    const shop = pretendShop(({ token }) =>
      token === "new"
        ? { data: { shop: { currencyCode: "AUD" } } }
        : new Response("{}", { status: 401 }),
    );
    const rejected: (string | undefined)[] = [];
    const admin = new ShopifyAdmin(shop.shopDomain, async (old) => {
      rejected.push(old);
      return old ? "new" : "old";
    });
    expect(await admin.shopCurrency()).toBe("AUD");
    expect(rejected).toEqual([undefined, "old"]);
  });

  const status = (value: string | null) => () => ({
    data: {
      draftOrder: value && {
        status: value,
        order: value === "COMPLETED" ? { id: "o" } : null,
      },
    },
  });

  test("deletes a draft order that's open", async () => {
    const { admin, sent } = client({
      DraftOrderStatus: status("OPEN"),
      DeleteDraftOrder: { draftOrderDelete: { userErrors: [] } },
    });
    expect(await admin.deleteDraftOrder("d1")).toBe(true);
    expect(sent[1].variables).toEqual({ input: { id: "d1" } });
  });

  test("leaves a completed one, and doesn't mind one that's gone", async () => {
    const completed = client({ DraftOrderStatus: status("COMPLETED") });
    expect(await completed.admin.deleteDraftOrder("d")).toBe(false);
    expect(completed.sent).toHaveLength(1);
    const gone = client({ DraftOrderStatus: status(null) });
    expect(await gone.admin.deleteDraftOrder("d")).toBe(true);
  });

  test("says so when a checkout keeps it from being deleted", async () => {
    const { admin } = client({
      DraftOrderStatus: status("OPEN"),
      DeleteDraftOrder: {
        draftOrderDelete: {
          userErrors: [{ field: null, message: "Checkout in progress." }],
        },
      },
    });
    const log = spyOn(console, "warn").mockImplementation(() => {});
    expect(await admin.deleteDraftOrder("d")).toBe(false);
    expect(log.mock.calls[0][0]).toContain("in progress");
    log.mockRestore();
  });

  const attributes = (booking: string) => [
    { key: "_doorlist_booking", value: booking },
  ];
  const draft = (order: { id: string } | null, status = "OPEN") => ({
    draftOrder: {
      id: "d",
      status,
      order,
      totalPriceSet: money("60.00"),
      lineItems: {
        nodes: [
          {
            quantity: 3,
            variant: { id: "v1" },
            customAttributes: attributes("ABC"),
          },
        ],
      },
    },
  });
  const paidOrder = (
    displayFinancialStatus: string,
    {
      taxesIncluded = true,
      currentQuantity = 3,
      cancelledAt = "",
      refunded = "0.00",
      variant = { id: "v1" } as { id: string } | null,
    } = {},
  ) => ({
    order: {
      id: "o",
      cancelledAt: cancelledAt || null,
      displayFinancialStatus,
      taxesIncluded,
      totalPriceSet: money("54.00"),
      totalRefundedSet: money(refunded),
      lineItems: {
        nodes: [
          {
            id: "li",
            quantity: 3,
            currentQuantity,
            variant,
            customAttributes: attributes("ABC"),
            originalTotalSet: money("60.00"),
            discountAllocations: [{ allocatedAmountSet: money("6.00") }],
            taxLines: [{ priceSet: money("5.40") }],
          },
          // Something the merchant added.
          {
            id: "other",
            quantity: 1,
            currentQuantity: 1,
            variant: null,
            customAttributes: [],
            originalTotalSet: money("1.00"),
            discountAllocations: [],
            taxLines: [],
          },
        ],
      },
    },
  });
  const state = (answer?: ReturnType<typeof paidOrder>) =>
    client({
      DraftOrderState: draft(answer ? { id: "o" } : null),
      ...(answer && { OrderState: answer }),
    }).admin.getOrderState("d");

  test("reads a draft order that isn't paid", async () => {
    expect(await state()).toEqual({
      draftOrderId: "d",
      orderId: null,
      paid: false,
      cancelled: false,
      totalMinor: 6000,
      lines: [
        {
          bookingReference: "ABC",
          variantId: "v1",
          quantity: 3,
          paidMinor: 0,
          refundedMinor: 0,
          lineItemId: null,
        },
      ],
    });
    // An order whose money hasn't arrived.
    expect(await state(paidOrder("PENDING"))).toMatchObject({
      orderId: null,
      paid: false,
    });
    const deleted = client({ DraftOrderState: { draftOrder: null } });
    expect(await deleted.admin.getOrderState("d")).toBeNull();
  });

  test("reads what each line was paid, after discounts", async () => {
    expect(await state(paidOrder("PAID"))).toEqual({
      draftOrderId: "d",
      orderId: "o",
      paid: true,
      cancelled: false,
      totalMinor: 5400,
      lines: [
        {
          bookingReference: "ABC",
          variantId: "v1",
          quantity: 3,
          paidMinor: 5400,
          refundedMinor: 0,
          lineItemId: "li",
        },
      ],
    });
    expect(
      await state(paidOrder("PAID", { taxesIncluded: false })),
    ).toMatchObject({ lines: [{ paidMinor: 5940 }] });
  });

  test("reads refunds and cancellations", async () => {
    expect(
      await state(paidOrder("PARTIALLY_REFUNDED", { currentQuantity: 2 })),
    ).toMatchObject({ paid: true, lines: [{ refundedMinor: 1800 }] });
    expect(
      await state(
        paidOrder("REFUNDED", { cancelledAt: "2026-01-01T00:00:00Z" }),
      ),
    ).toMatchObject({
      paid: true,
      cancelled: true,
      lines: [{ refundedMinor: 5400 }],
    });
  });

  test("doesn't say that cancelling gave everything back", async () => {
    const cancelled = { cancelledAt: "2026-01-01T00:00:00Z" };
    expect(await state(paidOrder("PAID", cancelled))).toMatchObject({
      cancelled: true,
      lines: [{ refundedMinor: 0 }],
    });
    expect(
      await state(
        paidOrder("PARTIALLY_REFUNDED", {
          ...cancelled,
          currentQuantity: 0,
          refunded: "10.00",
        }),
      ),
    ).toMatchObject({ lines: [{ paidMinor: 5400, refundedMinor: 1000 }] });
  });

  test("reads an order whose variant was deleted", async () => {
    expect(await state(paidOrder("PAID", { variant: null }))).toMatchObject({
      paid: true,
      lines: [{ variantId: "" }],
    });
  });

  test("doesn't take an order it can't see for unpaid", async () => {
    const completed = client({ DraftOrderState: draft(null, "COMPLETED") });
    expect(completed.admin.getOrderState("d")).rejects.toThrow("hides");
    const { admin } = client({
      DraftOrderState: draft({ id: "o" }),
      OrderState: { order: null },
    });
    expect(admin.getOrderState("d")).rejects.toThrow("hides");
  });

  const amount = (value: string) => ({
    presentmentMoney: { amount: value, currencyCode: "USD" },
  });
  const refundable = (quantity: number, notes: string[] = []) => ({
    order: {
      currencyCode: "AUD",
      presentmentCurrencyCode: "USD",
      refunds: notes.map((note) => ({ note })),
      lineItems: { nodes: [{ id: "li", refundableQuantity: quantity }] },
    },
  });
  const suggestion = (transactions: boolean) => ({
    order: {
      suggestedRefund: {
        amountSet: amount("12.00"),
        suggestedTransactions: transactions
          ? [
              {
                gateway: "shopify_payments",
                parentTransaction: { id: "sale" },
                amountSet: amount("12.00"),
              },
            ]
          : [],
      },
    },
  });
  const refund = {
    orderId: "o",
    lineItemId: "li",
    quantity: 3,
    idempotencyKey: "key-1",
  };

  test("refunds what was paid for a line, under a key", async () => {
    const { admin, sent } = client({
      Refundable: refundable(3),
      SuggestedRefund: suggestion(true),
      Refund: { refundCreate: { userErrors: [] } },
    });
    await admin.refundLine(refund);
    expect(sent[1].variables).toEqual({
      id: "o",
      lines: [{ lineItemId: "li", quantity: 3 }],
    });
    expect(sent[2].query).toContain("@idempotent(key: $key)");
    expect(sent[2].variables).toEqual({
      key: "key-1",
      input: {
        orderId: "o",
        note: "Doorlist refund key-1",
        currency: "USD",
        refundLineItems: [{ lineItemId: "li", quantity: 3 }],
        transactions: [
          {
            orderId: "o",
            parentId: "sale",
            gateway: "shopify_payments",
            kind: "REFUND",
            amount: "12.00",
          },
        ],
      },
    });
  });

  test("refunds the seats that the merchant hasn't", async () => {
    const { admin, sent } = client({
      Refundable: refundable(2),
      SuggestedRefund: suggestion(true),
      Refund: { refundCreate: { userErrors: [] } },
    });
    await admin.refundLine(refund);
    expect(sent[2].variables).toMatchObject({
      input: { refundLineItems: [{ lineItemId: "li", quantity: 2 }] },
    });
  });

  test("doesn't refund again under the same key", async () => {
    const { admin, sent } = client({
      Refundable: refundable(0, ["Doorlist refund key-1"]),
    });
    await admin.refundLine(refund);
    expect(sent).toHaveLength(1);
  });

  test("throws rather than claim a refund that didn't happen", async () => {
    const done = client({ Refundable: refundable(0) });
    expect(done.admin.refundLine(refund)).rejects.toThrow("already");
    const stuck = client({
      Refundable: refundable(3),
      SuggestedRefund: suggestion(false),
    });
    expect(stuck.admin.refundLine(refund)).rejects.toThrow("Shopify admin");
    const refused = client({
      Refundable: refundable(3),
      SuggestedRefund: suggestion(true),
      Refund: {
        refundCreate: { userErrors: [{ field: null, message: "No funds." }] },
      },
    });
    expect(refused.admin.refundLine(refund)).rejects.toThrow("No funds.");
  });

  test("subscribes to webhooks, also a second time", async () => {
    const { admin, sent } = client({
      Subscribe: {
        webhookSubscriptionCreate: {
          userErrors: [
            {
              field: null,
              message: "Address for this topic has already been taken",
            },
          ],
        },
      },
    });
    await admin.subscribeWebhooks("https://x.test/api/shopify/webhooks");
    expect(sent.map(({ variables }) => variables.topic)).toEqual([
      "ORDERS_PAID",
      "REFUNDS_CREATE",
      "ORDERS_CANCELLED",
      "APP_UNINSTALLED",
      "PRODUCTS_UPDATE",
    ]);
    expect(sent[0].variables.webhookSubscription).toEqual({
      uri: "https://x.test/api/shopify/webhooks",
    });
  });
});

describe("a store's tokens", () => {
  const run = crypto.randomUUID().slice(0, 8);
  const userId = `test_${run}_owner`;
  const storeIds: string[] = [];
  // No request may delete a store, so this connects as the database's owner.
  afterAll(async () => {
    const owner = new Client({
      connectionString: process.env.DATABASE_URL_UNPOOLED,
    });
    await owner.connect();
    await owner.query("delete from stores where id = any($1)", [storeIds]);
    await owner.end();
  });

  /** A store connected to a pretend shop, with tokens that last this long. */
  async function connected(answer: (sent: Sent) => unknown, lastsMs = 30_000) {
    const storeId = await createStore(userId, {
      slug: `test-${run}-t${storeIds.length}-${crypto.randomUUID().slice(0, 4)}`,
      name: "Tokens",
      tagline: "",
      timezone: "UTC",
      currency: "AUD",
    });
    storeIds.push(storeId);
    const shop = pretendShop(answer);
    const tenant = { storeId, userId };
    const app = appNamed(storeId);
    await saveConnection(tenant, {
      shopDomain: shop.shopDomain,
      app,
      scopes: "",
      tokens: tokensExpiring("first", lastsMs),
    });
    const token = (rejected?: string) =>
      accessToken(storeId, shop.shopDomain, rejected);
    const stored = async () => {
      const [row] = await withPayments(storeId, (tx) =>
        tx
          .select()
          .from(shopifyTokens)
          .where(eq(shopifyTokens.storeId, storeId)),
      );
      return row;
    };
    return { ...shop, app, storeId, tenant, token, stored };
  }

  test("is used as long as it lasts", async () => {
    const { token, sent } = await connected(() => ({}), 3_600_000);
    expect(await token()).toBe("access-first");
    expect(sent).toEqual([]);
  });

  test("is renewed shortly before it expires", async () => {
    const { token, sent, stored, app } = await connected(() =>
      tokenReply("second", 1800),
    );
    const before = Date.now();
    expect(await token()).toBe("access-second");
    expect(sent).toMatchObject([
      {
        path: "/admin/oauth/access_token",
        form: {
          client_id: app.clientId,
          client_secret: app.clientSecret,
          grant_type: "refresh_token",
          refresh_token: "refresh-first",
        },
      },
    ]);
    const row = await stored();
    expect(row.refreshToken).toBe("refresh-second");
    const lasts = row.accessTokenExpiresAt.getTime() - before;
    expect(lasts).toBeGreaterThanOrEqual(1_800_000);
    expect(lasts).toBeLessThan(1_900_000);
  });

  test("is renewed once for two who ask at once", async () => {
    const { token, sent } = await connected(async () => {
      await wait(200);
      return tokenReply("second");
    });
    expect(await Promise.all([token(), token()])).toEqual([
      "access-second",
      "access-second",
    ]);
    expect(sent).toHaveLength(1);
  });

  test("is read again when another server refreshed first", async () => {
    const shop = await connected(async () => {
      await withPayments(shop.storeId, (tx) =>
        tx
          .update(shopifyTokens)
          .set(tokensExpiring("theirs", 3_600_000))
          .where(eq(shopifyTokens.storeId, shop.storeId)),
      );
      return Response.json({ error: "invalid_grant" }, { status: 401 });
    });
    expect(await shop.token()).toBe("access-theirs");
    expect(await getConnection(shop.tenant)).toMatchObject({
      status: "active",
    });
  });

  test("goes by the app it was issued to, not the one entered last", async () => {
    const { token, sent, tenant, app, shopDomain, stored } = await connected(
      () => tokenReply("second"),
    );
    await saveApp(tenant, { shopDomain, ...appNamed("newer") });
    expect(await token()).toBe("access-second");
    expect(sent[0].form).toMatchObject({
      client_id: app.clientId,
      client_secret: app.clientSecret,
    });
    expect(await stored()).toMatchObject(app);
  });

  test("of an app that was just replaced isn't kept", async () => {
    const newer = appNamed("newer");
    const shop = await connected(async () => {
      await saveConnection(shop.tenant, {
        shopDomain: shop.shopDomain,
        app: newer,
        scopes: "",
        tokens: tokensExpiring("newer", 1_800_000),
      });
      return tokenReply("late", 3600);
    });
    expect(await shop.token()).toBe("access-newer");
    expect(await shop.stored()).toMatchObject({
      ...newer,
      accessToken: "access-newer",
    });
  });

  test("ends the connection when Shopify refuses", async () => {
    const { token, tenant } = await connected(() =>
      Response.json({ error: "invalid_grant" }, { status: 401 }),
    );
    expect(token()).rejects.toThrow("no longer");
    await wait(1500);
    expect(await getConnection(tenant)).toMatchObject({
      status: "disconnected",
    });
    expect(token()).rejects.toThrow("isn't connected");
  });

  test("keeps the connection when Shopify is only down", async () => {
    let calls = 0;
    const { token, tenant } = await connected(() => {
      calls++;
      return new Response("", { status: 503 });
    });
    // Early enough that the old one still works.
    expect(await token()).toBe("access-first");
    expect(calls).toBe(3);
    expect(token("access-first")).rejects.toThrow("didn't answer");
    expect(await getConnection(tenant)).toMatchObject({ status: "active" });
  });
});
