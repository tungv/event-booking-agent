/** The fake shop, which other tests rely on, and who gets a client. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { createStore } from "@/data/stores";
import { withTenant } from "@/db/client";
import { shopifyConnections } from "@/db/schema";
import { shopifyFor } from "@/shopify/client";
import { FakeShopify, fakeShopify, installFakeShopify } from "@/shopify/fake";

describe("the fake shop", () => {
  async function order() {
    const shop = new FakeShopify();
    const { variantId } = shop.setVariant({ priceMinor: 1001 });
    const line = (bookingReference: string, quantity: number) => ({
      variantId,
      quantity,
      bookingReference,
      date: "1 May",
    });
    const { draftOrderId, invoiceUrl } = await shop.createDraftOrder({
      transactionId: "t",
      lines: [line("ONE", 3), line("TWO", 1)],
    });
    return { shop, variantId, draftOrderId, invoiceUrl };
  }

  test("a draft order becomes an order once it's paid", async () => {
    const { shop, draftOrderId, variantId, invoiceUrl } = await order();
    expect(invoiceUrl).toStartWith("https://");
    expect(await shop.getOrderState(draftOrderId)).toMatchObject({
      orderId: null,
      paid: false,
      cancelled: false,
      totalMinor: 4004,
    });
    // Too late for this one.
    shop.setPrice(variantId, 9);
    const { orderId } = shop.pay(draftOrderId);
    expect(await shop.getOrderState(draftOrderId)).toMatchObject({
      orderId,
      paid: true,
      totalMinor: 4004,
      lines: [
        { bookingReference: "ONE", quantity: 3, paidMinor: 3003 },
        { bookingReference: "TWO", quantity: 1, paidMinor: 1001 },
      ],
    });
    expect(await shop.deleteDraftOrder(draftOrderId)).toBe(false);
  });

  test("one that isn't paid can be deleted", async () => {
    const { shop, draftOrderId } = await order();
    expect(await shop.deleteDraftOrder(draftOrderId)).toBe(true);
    expect(await shop.getOrderState(draftOrderId)).toBeNull();
  });

  test("a full discount is still a paid order", async () => {
    const { shop, draftOrderId } = await order();
    shop.pay(draftOrderId, { discountPercent: 100 });
    expect(await shop.getOrderState(draftOrderId)).toMatchObject({
      paid: true,
      totalMinor: 0,
    });
  });

  test("the same key refunds once", async () => {
    const { shop, draftOrderId } = await order();
    const { orderId } = shop.pay(draftOrderId);
    const state = async () => (await shop.getOrderState(draftOrderId))?.lines;
    const lineItemId = (await state())?.[0].lineItemId ?? "";
    const refund = { orderId, lineItemId, quantity: 3, idempotencyKey: "k" };
    await shop.refundLine(refund);
    await shop.refundLine(refund);
    expect((await state())?.map((line) => line.refundedMinor)).toEqual([
      3003, 0,
    ]);
    expect(shop.refundLine({ ...refund, quantity: 1 })).rejects.toThrow("key");
    expect(
      shop.refundLine({ ...refund, idempotencyKey: "other" }),
    ).rejects.toThrow("0 that are left");
    // The merchant refunds what's left.
    shop.cancel(draftOrderId);
    expect(await shop.getOrderState(draftOrderId)).toMatchObject({
      cancelled: true,
      lines: [{ refundedMinor: 3003 }, { refundedMinor: 1001 }],
    });
  });

  test("it can be down", async () => {
    const { shop } = await order();
    shop.fail("shopCurrency");
    expect(shop.shopCurrency()).rejects.toThrow("down");
    shop.recover();
    expect(await shop.shopCurrency()).toBe("AUD");
  });
});

describe("a store's client", () => {
  const run = crypto.randomUUID().slice(0, 8);
  const userId = `test_${run}_owner`;
  let storeId: string;
  beforeAll(async () => {
    installFakeShopify();
    storeId = await createStore(userId, {
      slug: `test-${run}-shopify`,
      name: "Shopify",
      tagline: "",
      timezone: "UTC",
      currency: "AUD",
    });
  });
  const asOwner = <T>(run: Parameters<typeof withTenant<T>>[1]) =>
    withTenant({ storeId, userId }, run);
  const mine = () => eq(shopifyConnections.storeId, storeId);
  // No request may delete a store, so this connects as the database's owner.
  afterAll(async () => {
    const owner = new Client({
      connectionString: process.env.DATABASE_URL_UNPOOLED,
    });
    await owner.connect();
    await owner.query("delete from stores where id = $1", [storeId]);
    await owner.end();
  });

  test("is there while the store is connected", async () => {
    expect(await shopifyFor(storeId)).toBeNull();
    await asOwner((tx) =>
      tx
        .insert(shopifyConnections)
        .values({ storeId, shopDomain: `test-${run}.myshopify.com` }),
    );
    expect(await shopifyFor(storeId)).toBe(fakeShopify(storeId));
    await asOwner((tx) =>
      tx
        .update(shopifyConnections)
        .set({ status: "disconnected" })
        .where(mine()),
    );
    expect(await shopifyFor(storeId)).toBeNull();
  });
});
