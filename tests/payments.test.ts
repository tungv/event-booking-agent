/** Paying for bookings in Shopify, with a fake shop. Each test has its own store. */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { joinStore } from "@/data/accounts";
import {
  cancelBooking,
  cancelBookingsFrom,
  changeBooking,
  createBookings,
  getMyBooking,
  requestRefund,
  resolveBooking,
} from "@/data/bookings";
import { keptMoney } from "@/data/bookings-shared";
import {
  cancelEvent,
  cancelSession,
  createEvent,
  deleteEvent,
  getAvailability,
} from "@/data/events";
import {
  getBookingPayment,
  openCheckout,
  payForBooking,
  settlePayments,
  syncPayment,
} from "@/data/payments";
import { disconnectShop, getConnection, saveConnection } from "@/data/shopify";
import { createStore } from "@/data/stores";
import * as db from "@/db/client";
import { withPayments, withTenant } from "@/db/client";
import {
  bookings,
  events,
  payments,
  shopifyConnections,
  shopifyTokens,
} from "@/db/schema";
import { ShopifyError } from "@/shopify/errors";
import { fakeShopify, installFakeShopify } from "@/shopify/fake";

const run = crypto.randomUUID().slice(0, 8);
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000);
const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error) => error.code ?? error,
  );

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

/** A connected store, with an event that has 3 sessions of 5 seats at 50.00. */
async function open(name: string) {
  const userId = `test_${run}_${name}_owner`;
  const storeId = await createStore(userId, {
    slug: `test-${run}-pay-${name}`,
    name,
    tagline: "",
    timezone: "UTC",
    currency: "AUD",
  });
  storeIds.push(storeId);
  const staff = { storeId, userId };
  const shop = fakeShopify(storeId);
  const { variantId, productId } = shop.setVariant({ priceMinor: 5000 });
  await withTenant(staff, (tx) =>
    tx.insert(shopifyConnections).values({
      storeId,
      shopDomain: `test-${run}.myshopify.com`,
    }),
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
    [24, 48, 72].map((start) => ({
      startsAt: inHours(start),
      endsAt: inHours(start + 1),
      capacity: 5,
    })),
  );
  const link = (shopifyVariantId: string | null) =>
    withTenant(staff, (tx) =>
      tx
        .update(events)
        .set({
          shopifyVariantId,
          shopifyProductId: shopifyVariantId && productId,
        })
        .where(eq(events.id, eventId)),
    );
  await link(variantId);
  const available = () => getAvailability({ storeId, userId: null });
  const sessionIds = (await available()).map(({ sessionId }) => sessionId);
  const customer = async (who: string) => {
    const tenant = { storeId, userId: `test_${run}_${name}_${who}` };
    const accountId = await joinStore(tenant, { name: who, email: "" });
    return { ...tenant, accountId };
  };
  const ann = await customer("ann");
  const book = (dates = [0], seats = 2, who = ann) =>
    createBookings(who, who.accountId, {
      sessionIds: dates.map((n) => sessionIds[n]),
      seats,
      note: "",
    });
  const paymentOf = async (bookingId: string) => {
    const { rows } = await owner.query(
      `select p.* from payments p join bookings b on b.payment_id = p.id
       where b.id = $1`,
      [bookingId],
    );
    return rows[0];
  };
  /** Books, and says which payment and draft order that made. */
  const checkout = async (dates = [0], seats = 2, who = ann) => {
    const made = await book(dates, seats, who);
    const payment = await paymentOf(made[0].id);
    return {
      made,
      id: made[0].id,
      paymentId: payment.id as string,
      draftId: payment.shopify_draft_order_id as string,
    };
  };
  const stateOf = async (id: string, who = ann) => {
    const booking = await getMyBooking(who, { id });
    return [booking?.status, booking?.paymentStatus, booking?.totalMinor];
  };
  return {
    storeId,
    staff,
    shop,
    variantId,
    eventId,
    link,
    sessionIds,
    customer,
    ann,
    book,
    checkout,
    paymentOf,
    stateOf,
    left: async () => (await available()).map(({ remaining }) => remaining),
    sync: (paymentId: string) => syncPayment(storeId, paymentId),
    settle: (options: Parameters<typeof settlePayments>[0] = {}) =>
      settlePayments({ storeId, ...options }),
    runOut: (paymentId: string) =>
      owner.query(
        "update payments set expires_at = now() - interval '1 minute' where id = $1",
        [paymentId],
      ),
    disconnect: () =>
      withPayments(storeId, (tx) =>
        tx.update(shopifyConnections).set({ status: "disconnected" }),
      ),
  };
}

const nothing = { settled: 0, expired: 0, failed: 0, remaining: 0 };

describe("a checkout", () => {
  test("is made along with the booking", async () => {
    const { shop, checkout, stateOf, ann, variantId } = await open("starts");
    const { id, made, draftId, paymentId } = await checkout();
    expect(await stateOf(id)).toEqual(["pending", "unpaid", 0]);
    expect(shop.draftOrders.get(draftId)).toMatchObject({
      transactionId: paymentId,
      lines: [{ bookingReference: made[0].reference, quantity: 2, variantId }],
    });
    const payment = await getBookingPayment(ann, id);
    expect(payment).toMatchObject({
      paymentId,
      status: "open",
      amountMinor: null,
      currency: "AUD",
      invoiceUrl: shop.draftOrders.get(draftId)?.invoiceUrl,
    });
    expect(await payForBooking(ann, id)).toBe(payment?.invoiceUrl ?? "");
    expect(shop.draftOrders.size).toBe(1);
  });

  test("is shared by dates that are booked together", async () => {
    const { shop, checkout, paymentOf, stateOf, sync } = await open("several");
    const { made, draftId, paymentId } = await checkout([0, 1, 2], 1);
    for (const { id } of made) {
      expect((await paymentOf(id)).id).toBe(paymentId);
    }
    expect(shop.draftOrders.get(draftId)?.lines).toHaveLength(3);
    shop.pay(draftId);
    expect(await sync(paymentId)).toBe("paid");
    for (const { id } of made) {
      expect(await stateOf(id)).toEqual(["pending", "paid", 5000]);
    }
    expect((await paymentOf(made[0].id)).amount_minor).toBe(15000);
  });

  test("can be made later when Shopify is down", async () => {
    const { shop, checkout, ann, stateOf } = await open("down");
    shop.fail("createDraftOrder");
    const { id, draftId } = await checkout();
    expect(draftId).toBeNull();
    expect((await stateOf(id))[0]).toBe("pending");
    expect(await getBookingPayment(ann, id)).toMatchObject({
      status: "open",
      invoiceUrl: null,
    });
    expect(await code(payForBooking(ann, id))).toBe("CHECKOUT_UNAVAILABLE");
    shop.recover();
    expect(await payForBooking(ann, id)).toStartWith("https://");
  });

  test("is only for whoever booked", async () => {
    const { checkout, customer, staff } = await open("private");
    const { id } = await checkout();
    const bob = await customer("bob");
    expect(await code(payForBooking(bob, id))).toBe("NOT_FOUND");
    expect(await getBookingPayment(bob, id)).toBeNull();
    expect(await code(payForBooking(staff, id))).toBe("NOT_FOUND");
    expect(await getBookingPayment(staff, id)).toMatchObject({
      status: "open",
    });
  });

  test("isn't made for a rehearsal", async () => {
    const { shop, ann, sessionIds, left } = await open("rehearses");
    await createBookings({ ...ann, rehearse: true }, ann.accountId, {
      sessionIds,
      seats: 1,
      note: "",
    });
    expect(shop.draftOrders.size).toBe(0);
    expect(await left()).toEqual([5, 5, 5]);
  });

  test("is refused without a shop, unless the event isn't sold there", async () => {
    const { book, disconnect, left, link, stateOf } = await open("gone");
    await disconnect();
    expect(await code(book())).toBe("CHECKOUT_UNAVAILABLE");
    expect(await left()).toEqual([5, 5, 5]);
    await link(null);
    const [{ id }] = await book();
    expect(await stateOf(id)).toEqual(["pending", "unpaid", 200]);
  });
});

describe("what Shopify says", () => {
  test("a full discount is paid", async () => {
    const { shop, checkout, sync, stateOf } = await open("free");
    const { id, draftId, paymentId } = await checkout();
    expect(await sync(paymentId)).toBe("open");
    shop.pay(draftId, { discountPercent: 100 });
    expect(await sync(paymentId)).toBe("paid");
    expect(await stateOf(id)).toEqual(["pending", "paid", 0]);
  });

  test("counts however often and late it's heard", async () => {
    const { shop, checkout, sync, stateOf } = await open("twice");
    const { id, draftId, paymentId } = await checkout();
    shop.pay(draftId);
    // The refund can be heard of before the payment.
    shop.refund(draftId);
    const all = await Promise.all([1, 2, 3].map(() => sync(paymentId)));
    expect(all).toEqual(["refunded", "refunded", "refunded"]);
    expect(await sync(paymentId)).toBe("refunded");
    expect(await stateOf(id)).toEqual(["cancelled", "refunded", 10000]);
  });

  test.serial("a missing payment stops after the initial lookup", async () => {
    const { storeId } = await open("missing");
    // A withdrawn draft belongs to an existing payment. Don't open another
    // transaction to search for drafts when the payment itself was absent.
    const transactions = spyOn(db, "withPayments");
    try {
      expect(await syncPayment(storeId, crypto.randomUUID())).toBeNull();
      expect(
        transactions.mock.calls.filter(([id]) => id === storeId),
      ).toHaveLength(1);
    } finally {
      transactions.mockRestore();
    }
  });

  test("another draft order doesn't pay for it", async () => {
    const { shop, checkout, sync, stateOf, variantId } = await open("other");
    const { id, made, paymentId } = await checkout();
    const other = await shop.createDraftOrder({
      transactionId: paymentId,
      lines: [
        {
          variantId,
          quantity: 2,
          bookingReference: made[0].reference,
          date: "",
        },
      ],
    });
    shop.pay(other.draftOrderId);
    expect(await sync(paymentId)).toBe("open");
    expect((await stateOf(id))[1]).toBe("unpaid");
  });

  test("an order for fewer seats doesn't count, and goes back in the end", async () => {
    const { shop, checkout, sync, settle, runOut, stateOf, left } =
      await open("fewer");
    const { id, draftId, paymentId } = await checkout();
    const draft = shop.draftOrders.get(draftId);
    if (!draft) throw new Error("There's no draft order.");
    draft.lines[0].quantity = 1;
    shop.pay(draftId);
    expect(await sync(paymentId)).toBe("open");
    expect(await stateOf(id)).toEqual(["pending", "unpaid", 0]);
    await runOut(paymentId);
    expect(await settle()).toEqual({ ...nothing, settled: 1 });
    expect((await stateOf(id)).slice(0, 2)).toEqual(["cancelled", "refunded"]);
    expect(shop.refunds.size).toBe(1);
    expect(await left()).toEqual([5, 5, 5]);
  });

  test("an order still counts when its product was deleted after it", async () => {
    const { shop, checkout, sync, stateOf } = await open("deleted");
    const { id, draftId, paymentId } = await checkout();
    shop.pay(draftId);
    const line = shop.draftOrders.get(draftId)?.lines[0];
    if (line) line.variantId = "";
    expect(await sync(paymentId)).toBe("paid");
    expect(await stateOf(id)).toEqual(["pending", "paid", 10000]);
  });

  test("the event can be linked to something else in the meantime", async () => {
    const { shop, checkout, sync, stateOf, link } = await open("relinked");
    const { id, draftId, paymentId } = await checkout();
    await link(shop.setVariant({ priceMinor: 1 }).variantId);
    expect(await sync(paymentId)).toBe("open");
    expect(shop.draftOrders.has(draftId)).toBe(true);
    await link(null);
    shop.pay(draftId);
    expect(await sync(paymentId)).toBe("paid");
    expect(await stateOf(id)).toEqual(["pending", "paid", 10000]);
  });

  test("paying for a booking that was cancelled asks for a refund", async () => {
    const { shop, checkout, sync, stateOf, ann } = await open("crossed");
    const { made, draftId, paymentId } = await checkout([0, 1]);
    // They paid before the cancelled one was taken out.
    shop.pay(draftId);
    await cancelBooking(ann, made[0].id, { reason: "", requestRefund: false });
    expect(await sync(paymentId)).toBe("paid");
    expect(await stateOf(made[0].id)).toEqual([
      "cancelled",
      "refund_requested",
      10000,
    ]);
    expect((await stateOf(made[1].id))[1]).toBe("paid");
    // Staff decide about that one.
    expect(shop.refunds.size).toBe(0);
  });

  test("the page finds out by itself, but not every second", async () => {
    const { shop, checkout, ann, stateOf } = await open("reads");
    const { id, draftId, paymentId } = await checkout();
    shop.pay(draftId);
    expect((await getBookingPayment(ann, id))?.status).toBe("open");
    await owner.query(
      `update payments set created_at = now() - interval '1 minute',
         checked_at = null where id = $1`,
      [paymentId],
    );
    shop.fail("getOrderState");
    expect((await getBookingPayment(ann, id))?.status).toBe("open");
    shop.recover();
    expect(await getBookingPayment(ann, id)).toMatchObject({
      status: "paid",
      amountMinor: 10000,
      invoiceUrl: null,
    });
    expect((await stateOf(id))[1]).toBe("paid");
  });
});

describe("before it's paid", () => {
  test("other seats get another draft order", async () => {
    const { shop, checkout, ann, sessionIds, sync, stateOf, paymentOf } =
      await open("resized");
    const { id, draftId, paymentId } = await checkout();
    await changeBooking(ann, id, { sessionId: sessionIds[1], seats: 4 });
    expect(shop.draftOrders.has(draftId)).toBe(false);
    const next = await paymentOf(id);
    expect(next.id).toBe(paymentId);
    shop.pay(next.shopify_draft_order_id);
    expect(await sync(paymentId)).toBe("paid");
    expect(await stateOf(id)).toEqual(["pending", "paid", 20000]);
  });

  test("a late charge on an earlier draft is refunded once even after the replacement is paid", async () => {
    const { shop, checkout, ann, sessionIds, paymentOf, sync } =
      await open("oldtab");
    const { id, draftId, paymentId } = await checkout();
    const old = shop.draftOrders.get(draftId);
    if (!old) throw Error("Missing original draft");
    await changeBooking(ann, id, { sessionId: sessionIds[0], seats: 3 });
    const current = (await paymentOf(id)).shopify_draft_order_id;
    shop.pay(current);
    await sync(paymentId);
    shop.draftOrders.set(draftId, old);
    shop.pay(draftId);
    shop.fail("refundLine");
    await expect(sync(paymentId)).rejects.toThrow("down");
    shop.recover();
    await Promise.all([sync(paymentId), sync(paymentId)]);
    expect(shop.refunds.size).toBe(1);
    expect(old.lines[0].refundedMinor).toBe(10000);
    expect(shop.draftOrders.get(current)?.lines[0].refundedMinor).toBe(0);
    expect(await paymentOf(id)).toMatchObject({
      status: "paid",
      amount_minor: 15000,
    });
  });

  test("a change that's refused leaves something to pay", async () => {
    const { checkout, ann, sessionIds, stateOf } = await open("refused");
    const { id } = await checkout();
    const values = { sessionId: sessionIds[0], seats: 9 };
    expect(await code(changeBooking(ann, id, values))).toBe(
      "event_sessions_not_oversold",
    );
    expect((await getBookingPayment(ann, id))?.invoiceUrl).toStartWith("http");
    expect(await stateOf(id)).toEqual(["pending", "unpaid", 0]);
  });

  test("the seats stay as they are once it turns out to be paid", async () => {
    const { shop, checkout, ann, sessionIds, stateOf } = await open("locked");
    const { id, draftId } = await checkout();
    shop.pay(draftId);
    const [sessionId, other] = sessionIds;
    expect(await code(changeBooking(ann, id, { sessionId, seats: 3 }))).toBe(
      "SEATS_LOCKED",
    );
    expect((await stateOf(id))[1]).toBe("paid");
    await changeBooking(ann, id, { sessionId: other, seats: 2 });
    expect(await stateOf(id)).toEqual(["pending", "paid", 10000]);
  });

  test("nothing changes while Shopify can't be reached", async () => {
    const { shop, checkout, ann, sessionIds } = await open("unreachable");
    const { id } = await checkout();
    shop.fail("deleteDraftOrder");
    const change = changeBooking(ann, id, {
      sessionId: sessionIds[0],
      seats: 3,
    });
    expect(await code(change)).toBe("CHECKOUT_UNAVAILABLE");
    expect((await getMyBooking(ann, { id }))?.seats).toBe(2);
  });

  test("nothing changes while they're at the checkout", async () => {
    const { shop, checkout, ann, sessionIds, stateOf } = await open("busy");
    const { id, draftId } = await checkout();
    shop.atCheckout.add(draftId);
    const change = { sessionId: sessionIds[0], seats: 3 };
    expect(await code(changeBooking(ann, id, change))).toBe("CHECKOUT_CLOSED");
    expect((await getMyBooking(ann, { id }))?.seats).toBe(2);
    // Cancelling is always possible. If they pay after all, staff decide.
    await cancelBooking(ann, id, { reason: "", requestRefund: false });
    expect((await stateOf(id))[0]).toBe("cancelled");
    expect(shop.draftOrders.has(draftId)).toBe(true);
  });

  test("nobody can pay for what the store cancelled", async () => {
    const { shop, staff, checkout, sessionIds, eventId, paymentOf } =
      await open("called");
    const { made, draftId } = await checkout([0, 1, 2]);
    await cancelSession(staff, sessionIds[0], { reason: "Ill", later: false });
    expect(shop.draftOrders.has(draftId)).toBe(false);
    // The other dates still go on, with a checkout of their own.
    const next = (await paymentOf(made[1].id)).shopify_draft_order_id;
    expect(
      shop.draftOrders.get(next)?.lines.map((line) => line.bookingReference),
    ).toEqual([made[1].reference, made[2].reference]);
    expect(await cancelEvent(staff, eventId, "Ill")).toBe(2);
    expect(shop.draftOrders.size).toBe(0);
    expect((await paymentOf(made[1].id)).status).toBe("expired");
    expect(await code(deleteEvent(staff, eventId))).toBe("bookings_session_fk");
  });

  test("an event can be cancelled while Shopify is down", async () => {
    const { shop, staff, checkout, eventId, stateOf } = await open("calledoff");
    const { id } = await checkout();
    shop.fail("getOrderState");
    expect(await cancelEvent(staff, eventId, "Ill")).toBe(1);
    expect((await stateOf(id))[0]).toBe("cancelled");
  });

  test("a cancelled date is taken out of the checkout", async () => {
    const { shop, checkout, ann, paymentOf } = await open("fewerdates");
    const { made, draftId } = await checkout([0, 1, 2]);
    await cancelBooking(ann, made[0].id, { reason: "", requestRefund: false });
    expect(shop.draftOrders.has(draftId)).toBe(false);
    const { shopify_draft_order_id } = await paymentOf(made[1].id);
    const lines = shop.draftOrders.get(shopify_draft_order_id)?.lines;
    expect(lines?.map((line) => line.bookingReference)).toEqual([
      made[1].reference,
      made[2].reference,
    ]);
    // Without any left there's nothing to pay, and no reason to wait.
    await cancelBookingsFrom(ann, made[1].id, {
      reason: "",
      requestRefund: false,
    });
    expect(shop.draftOrders.size).toBe(0);
    expect((await paymentOf(made[1].id)).status).toBe("expired");
  });
});

describe("after 30 minutes", () => {
  test("seats are free, first to see and then to book", async () => {
    const { shop, checkout, ann, left, runOut, stateOf, customer, book } =
      await open("lapses");
    const { id, draftId, paymentId } = await checkout([0], 5);
    const bob = await customer("bob");
    expect(await left()).toEqual([0, 5, 5]);
    expect(await code(book([0], 1, bob))).toBe("event_sessions_not_oversold");
    await runOut(paymentId);
    expect(await left()).toEqual([5, 5, 5]);
    expect(await getBookingPayment(ann, id)).toMatchObject({
      status: "expired",
      invoiceUrl: null,
    });
    expect(await code(payForBooking(ann, id))).toBe("CHECKOUT_CLOSED");
    // Not until someone wants them.
    expect((await stateOf(id))[0]).toBe("pending");
    await book([1], 1, bob);
    expect((await stateOf(id))[0]).toBe("pending");
    await book([0], 4, bob);
    expect(await stateOf(id)).toEqual(["cancelled", "unpaid", 0]);
    expect(await left()).toEqual([1, 4, 5]);
    expect(shop.draftOrders.has(draftId)).toBe(false);
  });

  test("they can also be moved into", async () => {
    const { checkout, runOut, customer, sessionIds, book } =
      await open("moves");
    const { paymentId } = await checkout([0], 5);
    const bob = await customer("bob");
    const [{ id }] = await book([1], 3, bob);
    await runOut(paymentId);
    await changeBooking(bob, id, { sessionId: sessionIds[0], seats: 3 });
    expect((await getMyBooking(bob, { id }))?.sessionId).toBe(sessionIds[0]);
  });

  test("a late payment counts while they're still held", async () => {
    const { shop, checkout, runOut, stateOf, customer, book } =
      await open("justintime");
    const { id, draftId, paymentId } = await checkout([0], 5);
    await runOut(paymentId);
    shop.pay(draftId);
    const bob = await customer("bob");
    expect(await code(book([0], 1, bob))).toBe("event_sessions_not_oversold");
    expect(await stateOf(id)).toEqual(["pending", "paid", 25000]);
  });

  /** Paid in a tab that was still open, although its draft order was deleted. */
  const payTooLate = async (name: string) => {
    const store = await open(name);
    const { shop, checkout, runOut, settle } = store;
    const { made, draftId, paymentId } = await checkout([0, 1]);
    const draft = shop.draftOrders.get(draftId);
    if (!draft) throw new Error("There's no draft order.");
    await runOut(paymentId);
    expect(await settle()).toEqual({ ...nothing, expired: 1 });
    shop.draftOrders.set(draftId, draft);
    shop.pay(draftId);
    return { ...store, made, draftId, paymentId };
  };

  test("once they're released, a late payment goes back", async () => {
    const { shop, made, sync, paymentId, stateOf, left } =
      await payTooLate("toolate");
    expect(await sync(paymentId)).toBe("refunded");
    expect(await sync(paymentId)).toBe("refunded");
    for (const { id } of made) {
      expect(await stateOf(id)).toEqual(["cancelled", "refunded", 10000]);
    }
    expect(shop.refunds.size).toBe(2);
    expect(await left()).toEqual([5, 5, 5]);
  });

  test("a refund that fails is tried again", async () => {
    const { shop, made, sync, paymentId, stateOf, settle } =
      await payTooLate("retries");
    shop.fail("refundLine");
    await expect(sync(paymentId)).rejects.toThrow("down");
    expect(await settle()).toEqual({ ...nothing, failed: 1 });
    expect((await stateOf(made[0].id))[1]).toBe("refund_requested");
    shop.recover();
    expect(await settle()).toEqual({ ...nothing, settled: 1 });
    expect((await stateOf(made[0].id))[1]).toBe("refunded");
    expect(await settle()).toEqual(nothing);
  });

  test("an order that has yet to be paid doesn't keep them", async () => {
    const { shop, checkout, runOut, settle, stateOf, sync } =
      await open("pending");
    const { id, draftId, paymentId } = await checkout();
    shop.pay(draftId);
    const real = shop.getOrderState.bind(shop);
    shop.getOrderState = async (draft) => {
      const state = await real(draft);
      return state && { ...state, paid: false };
    };
    await runOut(paymentId);
    expect(await settle()).toEqual({ ...nothing, expired: 1 });
    expect(await stateOf(id)).toEqual(["cancelled", "unpaid", 0]);
    shop.getOrderState = real;
    expect(await sync(paymentId)).toBe("refunded");
  });

  test("someone who lingers at the checkout doesn't keep them", async () => {
    const { shop, checkout, runOut, settle, stateOf, left } =
      await open("lingers");
    const { id, draftId, paymentId } = await checkout();
    shop.atCheckout.add(draftId);
    await runOut(paymentId);
    expect(await settle()).toEqual({ ...nothing, expired: 1 });
    expect(await stateOf(id)).toEqual(["cancelled", "unpaid", 0]);
    expect(await left()).toEqual([5, 5, 5]);
    // They pay after that, and no webhook tells about it.
    shop.pay(draftId);
    expect(await settle({ recheckPaid: true })).toEqual(nothing);
    await owner.query(
      "update payments set checked_at = now() - interval '1 day' where id = $1",
      [paymentId],
    );
    expect(await settle({ recheckPaid: true })).toEqual({
      ...nothing,
      settled: 1,
    });
    expect((await stateOf(id))[1]).toBe("refunded");
    expect(shop.refunds.size).toBe(1);
  });

  test("what couldn't be deleted then is deleted later", async () => {
    const { shop, checkout, runOut, settle, sync } = await open("leaves");
    const { draftId, paymentId } = await checkout();
    shop.atCheckout.add(draftId);
    await runOut(paymentId);
    await settle();
    expect(shop.draftOrders.has(draftId)).toBe(true);
    shop.atCheckout.clear();
    expect(await sync(paymentId)).toBe("expired");
    expect(shop.draftOrders.has(draftId)).toBe(false);
  });

  test("they're released too when the shop is gone", async () => {
    const { checkout, runOut, settle, disconnect, stateOf } =
      await open("uninstalled");
    const { id, paymentId } = await checkout();
    await disconnect();
    expect(await settle()).toEqual(nothing);
    await runOut(paymentId);
    expect(await settle()).toEqual({ ...nothing, expired: 1 });
    expect((await stateOf(id))[0]).toBe("cancelled");
  });
});

describe("settling", () => {
  test("stops at its limit or time, and says what's left", async () => {
    const { checkout, runOut, settle, customer } = await open("bounded");
    const paymentIds = [];
    for (const who of ["one", "two", "three"]) {
      const made = await checkout([0], 1, await customer(who));
      paymentIds.push(made.paymentId);
    }
    for (const paymentId of paymentIds) await runOut(paymentId);
    expect(await settle({ budgetMs: 0 })).toEqual({ ...nothing, remaining: 3 });
    expect(await settle({ limit: 2 })).toEqual({
      ...nothing,
      expired: 2,
      remaining: 1,
    });
    expect(await settle()).toEqual({ ...nothing, expired: 1 });
    expect(await settle()).toEqual(nothing);
  });

  test("leaves alone what another run is busy with", async () => {
    const { storeId, checkout, runOut, settle } = await open("claimed");
    const { paymentId } = await checkout();
    await runOut(paymentId);
    const claim = (claimedUntil: Date) =>
      withPayments(storeId, (tx) =>
        tx
          .update(payments)
          .set({ claimedUntil })
          .where(eq(payments.id, paymentId)),
      );
    await claim(inHours(1));
    expect(await settle()).toEqual(nothing);
    // It was killed, and never let go.
    await claim(inHours(-1));
    expect(await settle()).toEqual({ ...nothing, expired: 1 });
  });

  test("goes on when Shopify fails for one", async () => {
    const { shop, checkout, runOut, settle, stateOf } = await open("fails");
    const { id, paymentId } = await checkout();
    await runOut(paymentId);
    shop.fail("getOrderState");
    expect(await settle()).toEqual({ ...nothing, failed: 1 });
    expect((await stateOf(id))[0]).toBe("pending");
    shop.recover();
    expect(await settle()).toEqual({ ...nothing, expired: 1 });
  });

  test("finds payments and refunds that no webhook told about", async () => {
    const { shop, checkout, settle, stateOf } = await open("missed");
    const { id, draftId, paymentId } = await checkout();
    shop.pay(draftId);
    expect(await settle()).toEqual({ ...nothing, settled: 1 });
    expect((await stateOf(id))[1]).toBe("paid");
    shop.refund(draftId);
    // It was checked just now.
    expect(await settle({ recheckPaid: true })).toEqual(nothing);
    const age = (column: string, days: number) =>
      owner.query(
        `update payments set ${column} = now() - make_interval(days => $2) where id = $1`,
        [paymentId, days],
      );
    await age("checked_at", 1);
    await age("created_at", 31);
    expect(await settle({ recheckPaid: true })).toEqual(nothing);
    await age("created_at", 29);
    expect(await settle()).toEqual(nothing);
    expect(await settle({ recheckPaid: true })).toEqual({
      ...nothing,
      settled: 1,
    });
    expect(await stateOf(id)).toEqual(["cancelled", "refunded", 10000]);
  });

  test("sees all stores without one, and sessions need theirs", async () => {
    for (const name of ["here", "there"]) await (await open(name)).checkout();
    // Without any time, or it would settle what other tests are busy with.
    const { remaining, ...done } = await settlePayments({ budgetMs: 0 });
    expect(remaining).toBeGreaterThanOrEqual(2);
    expect(done).toEqual({ settled: 0, expired: 0, failed: 0 });
    await expect(settlePayments({ sessionIds: [] })).rejects.toThrow("store");
  });
});

describe("a refund", () => {
  const paidFor = async (name: string, dates = [0]) => {
    const store = await open(name);
    const { made, draftId, paymentId } = await store.checkout(dates);
    store.shop.pay(draftId);
    await store.sync(paymentId);
    return { ...store, made, id: made[0].id, draftId, paymentId };
  };
  const withRefund = { reason: "sick", requestRefund: true };

  test("happens in Shopify when staff approve it", async () => {
    const { shop, ann, staff, id, paymentId, stateOf, paymentOf } =
      await paidFor("approved");
    expect(await code(resolveBooking(staff, id, "refund", ""))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    await cancelBooking(ann, id, withRefund);
    expect(await code(resolveBooking(ann, id, "refund", ""))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    expect(shop.refunds.size).toBe(0);
    expect(await resolveBooking(staff, id, "refund", "")).toBe(1);
    expect(shop.refunds.size).toBe(1);
    expect(await stateOf(id)).toEqual(["cancelled", "refunded", 10000]);
    expect(await paymentOf(id)).toMatchObject({
      id: paymentId,
      status: "refunded",
    });
  });

  test("waits when Shopify fails, and then happens once", async () => {
    const { shop, ann, staff, id, stateOf } = await paidFor("stuck");
    await cancelBooking(ann, id, withRefund);
    shop.fail("refundLine");
    expect(await code(resolveBooking(staff, id, "refund", ""))).toBe(
      "REFUND_FAILED",
    );
    expect((await stateOf(id))[1]).toBe("refund_requested");
    // Now it does it, but the answer gets lost.
    shop.recover();
    const real = shop.refundLine.bind(shop);
    const keys: string[] = [];
    shop.refundLine = async (input) => {
      keys.push(input.idempotencyKey);
      await real(input);
      throw new Error("Timed out.");
    };
    expect(await code(resolveBooking(staff, id, "refund", ""))).toBe(
      "REFUND_FAILED",
    );
    expect(await code(resolveBooking(staff, id, "decline-refund", ""))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    shop.refundLine = real;
    await resolveBooking(staff, id, "refund", "");
    expect((await stateOf(id))[1]).toBe("refunded");
    expect([...shop.refunds.keys()]).toEqual(keys);
  });

  test("can be for one date of several", async () => {
    const { shop, ann, staff, made, sync, paymentId, draftId, stateOf } =
      await paidFor("partly", [0, 1, 2]);
    await cancelBooking(ann, made[0].id, withRefund);
    await resolveBooking(staff, made[0].id, "refund", "");
    expect((await stateOf(made[0].id))[1]).toBe("refunded");
    expect(await sync(paymentId)).toBe("paid");
    expect(await stateOf(made[1].id)).toEqual(["pending", "paid", 10000]);
    // The merchant does the next one in Shopify.
    shop.refund(draftId, made[1].reference);
    expect(await sync(paymentId)).toBe("paid");
    expect((await stateOf(made[1].id)).slice(0, 2)).toEqual([
      "cancelled",
      "refunded",
    ]);
    expect((await stateOf(made[2].id))[1]).toBe("paid");
    shop.refund(draftId, made[2].reference);
    expect(await sync(paymentId)).toBe("refunded");
  });

  test("can be for the later dates as well", async () => {
    const { shop, ann, staff, made, stateOf } = await paidFor(
      "later",
      [0, 1, 2],
    );
    await cancelBookingsFrom(ann, made[0].id, withRefund);
    expect(await resolveBooking(staff, made[0].id, "refund", "", true)).toBe(3);
    expect(shop.refunds.size).toBe(3);
    for (const { id } of made) expect((await stateOf(id))[1]).toBe("refunded");
  });

  test("of 0 needs nothing from Shopify", async () => {
    const { shop, checkout, sync, ann, staff, stateOf } = await open("zero");
    const { id, draftId, paymentId } = await checkout();
    shop.pay(draftId, { discountPercent: 100 });
    await sync(paymentId);
    await cancelBooking(ann, id, { reason: "", requestRefund: false });
    await requestRefund(ann, id, "");
    await resolveBooking(staff, id, "refund", "");
    expect((await stateOf(id))[1]).toBe("refunded");
    expect(shop.refunds.size).toBe(0);
  });

  test("of a part is noted, and leaves the booking alone", async () => {
    const { shop, id, draftId, paymentId, sync, storeId, stateOf } =
      await paidFor("goodwill");
    const line = shop.draftOrders.get(draftId)?.lines[0];
    if (line) line.refundedMinor = 1000;
    expect(await sync(paymentId)).toBe("paid");
    expect(await stateOf(id)).toEqual(["pending", "paid", 10000]);
    const [{ refundedMinor }] = await withPayments(storeId, (tx) =>
      tx
        .select({ refundedMinor: bookings.refundedMinor })
        .from(bookings)
        .where(eq(bookings.id, id)),
    );
    expect(refundedMinor).toBe(1000);
  });

  test("a cancelled order frees the seats", async () => {
    const { shop, draftId, paymentId, sync, left, made, stateOf } =
      await paidFor("voided", [0, 1]);
    expect(await left()).toEqual([3, 3, 5]);
    shop.cancel(draftId);
    expect(await sync(paymentId)).toBe("refunded");
    expect((await stateOf(made[1].id)).slice(0, 2)).toEqual([
      "cancelled",
      "refunded",
    ]);
    expect(await left()).toEqual([5, 5, 5]);
  });

  test("isn't claimed when an order is only cancelled", async () => {
    const { shop, ann, draftId, paymentId, sync, id, stateOf } =
      await paidFor("kept");
    shop.cancel(draftId, { refund: false });
    expect(await sync(paymentId)).toBe("refunded");
    expect(await stateOf(id)).toEqual(["cancelled", "refunded", 10000]);
    const read = async () => {
      const booking = await getMyBooking(ann, { id });
      if (!booking) throw new Error("There's no booking.");
      return booking;
    };
    const kept = await read();
    expect(keptMoney(kept)).toBe(true);
    expect(kept.refundedMinor).toBe(0);
    expect(kept.cancelReason).toBe("Its order was cancelled in Shopify.");
    // The merchant sends it back after all.
    shop.refund(draftId);
    expect(await sync(paymentId)).toBe("refunded");
    expect(await read()).toMatchObject({ refundedMinor: 10000 });
    expect(keptMoney(await read())).toBe(false);
  });

  test("gives back what the merchant left of it", async () => {
    const { shop, ann, staff, id, draftId, stateOf } = await paidFor("rest");
    const line = shop.draftOrders.get(draftId)?.lines[0];
    if (!line) throw new Error("There's no line.");
    line.refundedQuantity = 1;
    line.refundedMinor = 5000;
    await cancelBooking(ann, id, withRefund);
    await resolveBooking(staff, id, "refund", "");
    expect((await stateOf(id))[1]).toBe("refunded");
    expect(line.refundedMinor).toBe(10000);
  });

  test("of an order that's too old to see is left to Shopify", async () => {
    const { shop, ann, staff, id, stateOf } = await paidFor("old");
    await cancelBooking(ann, id, withRefund);
    shop.fail("getOrderState", new ShopifyError("Hidden.", "hidden"));
    await expect(resolveBooking(staff, id, "refund", "")).rejects.toThrow(
      "60 days, and this one is older. Refund it in Shopify's admin.",
    );
    expect((await stateOf(id))[1]).toBe("refund_requested");
  });

  test("needs a store that's still connected", async () => {
    const { ann, staff, id, disconnect, stateOf, paymentId, storeId } =
      await paidFor("cutoff");
    await cancelBooking(ann, id, withRefund);
    await disconnect();
    expect(await code(resolveBooking(staff, id, "refund", ""))).toBe(
      "REFUND_FAILED",
    );
    expect((await stateOf(id))[1]).toBe("refund_requested");
    expect(await code(openCheckout(storeId, paymentId))).toBe(
      "CHECKOUT_CLOSED",
    );
  });
});

describe("letting go of the shop", () => {
  const tokens = {
    accessToken: "access",
    accessTokenExpiresAt: inHours(1),
    refreshToken: "refresh",
    refreshTokenExpiresAt: inHours(24),
  };

  test("withdraws what's open, and notes what was paid", async () => {
    const { shop, staff, checkout, customer, stateOf, runOut, settle, left } =
      await open("letsgo");
    const { id, draftId, paymentId } = await checkout();
    const bob = await customer("bob");
    const theirs = await checkout([1], 1, bob);
    shop.pay(theirs.draftId);
    await disconnectShop(staff);
    expect(await getConnection(staff)).toBeNull();
    expect(shop.draftOrders.has(draftId)).toBe(false);
    expect(await stateOf(theirs.id, bob)).toEqual(["pending", "paid", 5000]);
    await runOut(paymentId);
    expect(await settle()).toEqual({ ...nothing, expired: 1 });
    expect((await stateOf(id))[0]).toBe("cancelled");
    expect(await left()).toEqual([5, 4, 5]);
  });

  test("waits while someone is paying, or Shopify is down", async () => {
    const { shop, staff, ann, checkout } = await open("holdson");
    const { draftId } = await checkout();
    shop.atCheckout.add(draftId);
    expect(await code(disconnectShop(staff))).toBe("CHECKOUT_OPEN");
    shop.atCheckout.clear();
    shop.fail("deleteDraftOrder");
    expect(await code(disconnectShop(staff))).toBe("CHECKOUT_UNAVAILABLE");
    shop.recover();
    // Someone who may not do it changes nothing.
    expect(await code(disconnectShop(ann))).toBe("OWNER_ONLY");
    expect(shop.draftOrders.has(draftId)).toBe(true);
    expect((await getConnection(staff))?.status).toBe("active");
  });

  test("doesn't wait longer than the time to pay", async () => {
    const { shop, staff, checkout, runOut } = await open("frozen");
    const { paymentId } = await checkout();
    shop.fail("getOrderState");
    shop.fail("deleteDraftOrder");
    await runOut(paymentId);
    await disconnectShop(staff);
    expect(await getConnection(staff)).toBeNull();
  });

  test("goes ahead once Shopify no longer lets us in", async () => {
    const { staff, checkout, disconnect } = await open("lockedout");
    await checkout();
    await disconnect();
    await disconnectShop(staff);
    expect(await getConnection(staff)).toBeNull();
  });

  test("happens for another one too, but not for the same again", async () => {
    const { shop, staff, checkout, eventId } = await open("swaps");
    const { draftId } = await checkout();
    const app = { clientId: "one", clientSecret: "the-secret-of-one" };
    const save = (shopDomain: string) =>
      saveConnection(staff, { shopDomain, app, scopes: "", tokens });
    await save(`test-${run}.myshopify.com`);
    expect(shop.draftOrders.has(draftId)).toBe(true);
    await save(`test-${run}-next.myshopify.com`);
    expect(shop.draftOrders.has(draftId)).toBe(false);
    const [event] = await withTenant(staff, (tx) =>
      tx.select().from(events).where(eq(events.id, eventId)),
    );
    expect(event.shopifyVariantId).toBeNull();
  });

  test("for another app too, but the events stay linked", async () => {
    const { shop, staff, ann, checkout, eventId } = await open("reapps");
    const { id, draftId } = await checkout();
    const shopDomain = `test-${run}.myshopify.com`;
    const save = (name: string, clientSecret = `the-secret-of-${name}`) => {
      const app = { clientId: name, clientSecret };
      return saveConnection(staff, { shopDomain, app, scopes: "", tokens });
    };
    await save("one");
    // The same app with a new secret can go on with what's there.
    await save("one", "a-newer-secret-of-one");
    expect(shop.draftOrders.has(draftId)).toBe(true);

    shop.atCheckout.add(draftId);
    expect(await code(save("two"))).toBe("CHECKOUT_OPEN");
    const app = async () => {
      const [row] = await withPayments(staff.storeId, (tx) =>
        tx.select().from(shopifyTokens),
      );
      return [row.clientId, row.clientSecret];
    };
    expect(await app()).toEqual(["one", "a-newer-secret-of-one"]);
    shop.atCheckout.clear();

    await save("two");
    expect(await app()).toEqual(["two", "the-secret-of-two"]);
    expect(shop.draftOrders.has(draftId)).toBe(false);
    const [event] = await withTenant(staff, (tx) =>
      tx.select().from(events).where(eq(events.id, eventId)),
    );
    expect(event.shopifyVariantId).not.toBeNull();
    // The customer gets a new checkout when they go to pay.
    expect(await payForBooking(ann, id)).toStartWith("https://");
    expect(shop.draftOrders.size).toBe(1);
  });
});

test("a query that fails doesn't tell which values it had", async () => {
  const { storeId } = await open("quiet");
  const error = await withPayments(storeId, (tx) =>
    tx
      .update(payments)
      .set({ invoiceUrl: "https://secret-link", amountMinor: 1 })
      .where(sql`${payments.id} = ${"secret-value"}`),
  ).catch((error) => error);
  expect(error.message).toStartWith("Failed query");
  expect(Bun.inspect(error)).not.toContain("secret-link");
});

// The verification runner supplies a private temporary directory. Only model
// variables leave the fixture, never booking references or customer data.
const traceDir = process.env.TLA_TRACE_DIR;
if (traceDir) {
  test("TLA seat capacity", async () => {
    const { book, left, customer } = await open("capacity");
    const bob = await customer("bob");
    const snapshot = async () => ({ remaining: (await left())[0] });
    const trace = [await snapshot()];
    await book([0], 3);
    trace.push(await snapshot());
    expect(await code(book([0], 3, bob))).toBe("event_sessions_not_oversold");
    trace.push(await snapshot());
    await book([0], 2, bob);
    trace.push(await snapshot());
    expect(trace.map((s) => s.remaining)).toEqual([5, 2, 2, 0]);
    await Bun.write(`${traceDir}/seats.json`, JSON.stringify(trace));
  });
  test("TLA refund decision", async () => {
    const { ann, staff, shop, checkout, sync } = await open("decision");
    const { id, draftId, paymentId } = await checkout();
    shop.pay(draftId);
    await sync(paymentId);
    await cancelBooking(ann, id, { reason: "sick", requestRefund: true });
    const trace = [];
    const snapshot = async () => {
      const [row] = await withPayments(staff.storeId, (tx) =>
        tx
          .select({ key: bookings.refundKey, status: bookings.paymentStatus })
          .from(bookings)
          .where(eq(bookings.id, id)),
      );
      return { key: !!row.key, status: row.status, sent: shop.refunds.size };
    };
    trace.push(await snapshot());
    const refund = shop.refundLine.bind(shop);
    shop.refundLine = async (input) => {
      trace.push(await snapshot());
      expect(await code(resolveBooking(staff, id, "decline-refund", ""))).toBe(
        "PAYMENT_NOT_ALLOWED",
      );
      trace.push(await snapshot());
      await refund(input);
      trace.push(await snapshot());
    };
    await resolveBooking(staff, id, "refund", "");
    trace.push(await snapshot());
    await Bun.write(`${traceDir}/refund.json`, JSON.stringify(trace));
  });
  test("TLA replaced checkout", async () => {
    const { ann, shop, checkout, sync, sessionIds, paymentOf } =
      await open("replacement");
    const { id, draftId, paymentId } = await checkout();
    const old = shop.draftOrders.get(draftId);
    if (!old) throw Error("Missing original draft");
    const snapshot = async (checked = false) => {
      const row = await paymentOf(id);
      const current = row.shopify_draft_order_id;
      return {
        replaced: current !== draftId,
        oldPaid: !!old.orderId,
        currentPaid: !!shop.draftOrders.get(current)?.orderId,
        recorded: row.status === "paid",
        checked,
        refunds: shop.refunds.size,
      };
    };
    const trace = [await snapshot()];
    await changeBooking(ann, id, { sessionId: sessionIds[0], seats: 3 });
    trace.push(await snapshot());
    // Same conditional late-tab assumption as payTooLate above.
    shop.draftOrders.set(draftId, old);
    shop.pay(draftId);
    trace.push(await snapshot());
    await sync(paymentId);
    trace.push(await snapshot(true));
    shop.pay((await paymentOf(id)).shopify_draft_order_id);
    trace.push(await snapshot());
    await sync(paymentId);
    trace.push(await snapshot(true));
    expect(old.lines[0].refundedMinor).toBe(10000);
    expect(shop.refunds.size).toBe(1);
    expect((await paymentOf(id)).amount_minor).toBe(15000);
    await Bun.write(`${traceDir}/checkout.json`, JSON.stringify(trace));
  });
}
