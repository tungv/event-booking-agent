import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  not,
  or,
  sql,
} from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { type Tenant, type Tx, withPayments, withTenant } from "@/db/client";
import { DomainError } from "@/db/errors";
import {
  bookings,
  type CheckoutStatus,
  eventSessions,
  events,
  payments,
  shopifyConnections,
  stores,
} from "@/db/schema";
import { formatSession } from "@/lib/format";
import {
  type ShopifyClient,
  type ShopifyOrderState,
  shopifyFor,
} from "@/shopify/client";
import { ShopifyError } from "@/shopify/errors";
import { keptMoney } from "./bookings-shared";

/**
 * Payments in Shopify. A booking holds its seats, and its payment says for how long.
 * Shopify decides what became of it, and `syncPayment` writes that down.
 *
 * Shopify is never asked inside a transaction, so things can change in between.
 * That's why everything here looks again once it has locked the payment, and why
 * doing any of it twice is harmless.
 *
 * Functions that take a `storeId` work for nobody in particular. In a request, find
 * out first that the person may do it. Those that take a tenant do that themselves.
 */
type StoreTenant = Tenant & { storeId: string };
type Payment = Awaited<ReturnType<typeof findPayment>>;

/** Why its bookings are cancelled when their time to pay runs out. */
export const notPaidInTime = "It wasn't paid for in time.";

const isLapsed = sql<boolean>`${payments.expiresAt} <= now()`;

const unavailable = () =>
  new DomainError(
    "CHECKOUT_UNAVAILABLE",
    "The store can't take payments right now. Try again in a moment.",
  );
const lapsed = () =>
  new DomainError(
    "CHECKOUT_CLOSED",
    "The time to pay for this booking is over. Book again to get your seats.",
  );

export const someoneIsPaying = () =>
  new DomainError(
    "CHECKOUT_OPEN",
    "Someone is paying for a booking right now. Try again in a few minutes.",
  );

/** Only columns that app_payments can read. */
const bookingColumns = {
  id: bookings.id,
  reference: bookings.reference,
  paymentId: bookings.paymentId,
  seats: bookings.seats,
  sessionId: bookings.sessionId,
  totalMinor: bookings.totalMinor,
  refundedMinor: bookings.refundedMinor,
  status: bookings.status,
  paymentStatus: bookings.paymentStatus,
  refundKey: bookings.refundKey,
};

const bookingsOf = (tx: Tx, paymentId: string) =>
  tx
    .select(bookingColumns)
    .from(bookings)
    .where(eq(bookings.paymentId, paymentId))
    // Changing one can lock its session. In the same order as createBookings.
    .orderBy(asc(bookings.sessionId), asc(bookings.id));
type Held = Awaited<ReturnType<typeof bookingsOf>>[number];

const isOpen = ({ status }: Held) =>
  status === "pending" || status === "confirmed";
const toPay = (booking: Held) =>
  isOpen(booking) && booking.paymentStatus === "unpaid";
/** Something was paid for it, whatever happened to that afterwards. */
const wasPaid = ({ paymentStatus }: Held) =>
  paymentStatus !== "unpaid" && paymentStatus !== "not_required";

async function findPayment(tx: Tx, id: string, { lock = false } = {}) {
  const query = tx
    .select({
      id: payments.id,
      status: payments.status,
      draftOrderId: payments.shopifyDraftOrderId,
      orderId: payments.shopifyOrderId,
      variantId: payments.shopifyVariantId,
      invoiceUrl: payments.invoiceUrl,
      refundDue: payments.refundDue,
      lapsed: isLapsed,
    })
    .from(payments)
    .where(eq(payments.id, id));
  const [payment] = await (lock ? query.for("update") : query);
  return payment ?? null;
}

const readPayment = (storeId: string, id: string) =>
  withPayments(storeId, (tx) => findPayment(tx, id));

const updatePayment = (
  tx: Tx,
  id: string,
  values: PgUpdateSetSource<typeof payments>,
) => tx.update(payments).set(values).where(eq(payments.id, id));

const updateBooking = (
  tx: Tx,
  id: string,
  values: Partial<typeof bookings.$inferInsert>,
) => tx.update(bookings).set(values).where(eq(bookings.id, id));

const lineOf = (state: ShopifyOrderState, { reference }: Held) =>
  state.lines.find((line) => line.bookingReference === reference);

/** Whether each booking that's to be paid is in there, just as it is here. */
const covers = (
  state: ShopifyOrderState,
  held: Held[],
  variantId: string | null,
) =>
  held.filter(toPay).every((booking) => {
    const lines = state.lines.filter(
      (line) => line.bookingReference === booking.reference,
    );
    return (
      lines.length === 1 &&
      lines[0].quantity === booking.seats &&
      // An order keeps its lines when the merchant deletes the product.
      (lines[0].variantId === variantId ||
        (state.paid && lines[0].variantId === ""))
    );
  });

/** It would charge for something else than what's to be paid by now. */
const isStale = (
  state: ShopifyOrderState,
  held: Held[],
  variantId: string | null,
) =>
  !covers(state, held, variantId) ||
  held.some((booking) => !toPay(booking) && lineOf(state, booking));

// ---------------------------------------------------------------------------
// What became of it

/** Once everything that was paid has gone back, so has the payment. */
async function closeIfRefunded(tx: Tx, paymentId: string) {
  const charged = (await bookingsOf(tx, paymentId)).filter(wasPaid);
  if (
    charged.length === 0 ||
    charged.some(({ paymentStatus }) => paymentStatus !== "refunded")
  ) {
    return false;
  }
  await updatePayment(tx, paymentId, { status: "refunded", refundDue: false });
  return true;
}

/** Writes down what Shopify said, if that's still about the same draft order. */
function record(
  storeId: string,
  paymentId: string,
  state: ShopifyOrderState | null,
  draftOrderId: string | null,
): Promise<{ payment: Payment; stale: boolean }> {
  return withPayments(storeId, async (tx) => {
    const payment = await findPayment(tx, paymentId, { lock: true });
    if (!payment || payment.draftOrderId !== draftOrderId) {
      return { payment, stale: false };
    }
    await updatePayment(tx, paymentId, { checkedAt: sql`now()` });
    const held = await bookingsOf(tx, paymentId);

    if (payment.status === "open" || payment.status === "expired") {
      const paid =
        state?.orderId &&
        // One that was already refunded has been paid as well.
        (state.paid || state.lines.some((line) => line.refundedMinor > 0));
      if (!paid) {
        return {
          payment,
          stale:
            payment.status === "open" &&
            !state?.orderId &&
            (state
              ? isStale(state, held, payment.variantId)
              : draftOrderId !== null || !held.some(toPay)),
        };
      }
      if (!covers(state, held, payment.variantId)) {
        console.error(
          `Order ${state.orderId} was paid, but isn't what payment ${paymentId} is for.`,
        );
        return { payment, stale: false };
      }
      // Its seats were given up, so whoever paid gets their money back.
      const late = payment.status === "expired";
      payment.status = "paid";
      payment.orderId = state.orderId;
      payment.refundDue = late;
      await updatePayment(tx, paymentId, {
        status: "paid",
        amountMinor: state.totalMinor,
        shopifyOrderId: state.orderId,
        refundDue: late,
      });
      for (const booking of held) {
        const line = lineOf(state, booking);
        // One that was cancelled before the draft order was made isn't in there.
        if (!line || booking.paymentStatus !== "unpaid") continue;
        booking.totalMinor = line.paidMinor;
        booking.paymentStatus = isOpen(booking) ? "paid" : "refund_requested";
        await updateBooking(tx, booking.id, {
          totalMinor: booking.totalMinor,
          paymentStatus: booking.paymentStatus,
          ...(!isOpen(booking) && {
            refundReason: late
              ? "It was paid after its seats were released."
              : "It was paid after the booking was closed.",
          }),
          ...(late && { refundKey: crypto.randomUUID() }),
        });
      }
    }

    // One that was cancelled first can still be refunded after that.
    if ((payment.status === "paid" || payment.status === "refunded") && state) {
      if (state.cancelled && payment.status === "paid") {
        payment.status = "refunded";
        payment.refundDue = false;
        await updatePayment(tx, paymentId, {
          status: "refunded",
          refundDue: false,
        });
      }
      for (const booking of held) {
        const line = lineOf(state, booking);
        if (!wasPaid(booking)) continue;
        // An answer from before the last one can say less.
        const refundedMinor = Math.min(
          booking.totalMinor,
          Math.max(booking.refundedMinor, line?.refundedMinor ?? 0),
        );
        const everything =
          booking.totalMinor > 0 && refundedMinor === booking.totalMinor;
        const refunded =
          booking.paymentStatus !== "refunded" &&
          (state.cancelled || everything);
        if (!refunded && refundedMinor === booking.refundedMinor) continue;
        await updateBooking(tx, booking.id, {
          refundedMinor,
          ...(refunded && {
            paymentStatus: "refunded",
            // The database cancels it, which frees its seats.
            ...(isOpen(booking) && {
              cancelReason: everything
                ? "It was refunded in Shopify."
                : "Its order was cancelled in Shopify.",
            }),
          }),
        });
      }
      if (payment.status === "paid" && (await closeIfRefunded(tx, paymentId))) {
        payment.status = "refunded";
        payment.refundDue = false;
      }
    }
    return { payment, stale: false };
  });
}

/** Asks Shopify, and writes it down. */
async function look(storeId: string, paymentId: string) {
  const { before, done } = await withPayments(storeId, async (tx) => {
    const before = await findPayment(tx, paymentId);
    // Nothing can happen any more to one whose money is all back.
    const done =
      before?.status === "refunded" &&
      !(await bookingsOf(tx, paymentId)).some(keptMoney);
    return { before, done };
  });
  if (!before || done) {
    return { payment: before, stale: false, state: null, client: null };
  }
  const { draftOrderId } = before;
  if (!draftOrderId) {
    const seen = await record(storeId, paymentId, null, null);
    return { ...seen, state: null, client: null };
  }
  const client = await shopifyFor(storeId);
  if (!client) {
    return { payment: before, stale: false, state: null, client };
  }
  const state = await client.getOrderState(draftOrderId);
  const seen = await record(storeId, paymentId, state, draftOrderId);
  return { ...seen, state, client };
}

/** Forgets a draft order that's gone from Shopify, unless it was replaced. */
const forgetDraft = (storeId: string, paymentId: string, draftId: string) =>
  withPayments(storeId, async (tx) => {
    const payment = await findPayment(tx, paymentId, { lock: true });
    if (payment?.status !== "open" || payment.draftOrderId !== draftId) return;
    await updatePayment(tx, paymentId, {
      shopifyDraftOrderId: null,
      shopifyVariantId: null,
      invoiceUrl: null,
    });
  });

/** Gives up its seats, if it's still unpaid and out of time or has none left. */
const release = (
  storeId: string,
  paymentId: string,
  draftOrderId: string | null,
) =>
  withPayments(storeId, async (tx) => {
    const payment = await findPayment(tx, paymentId, { lock: true });
    if (payment?.status !== "open" || payment.draftOrderId !== draftOrderId) {
      return payment?.status ?? null;
    }
    const unpaid = (await bookingsOf(tx, paymentId)).filter(toPay);
    if (unpaid.length > 0 && !payment.lapsed) return payment.status;
    for (const { id } of unpaid) {
      await updateBooking(tx, id, {
        status: "cancelled",
        cancelReason: notPaidInTime,
      });
    }
    await updatePayment(tx, paymentId, { status: "expired" });
    return "expired" as const;
  });

/** Writes down that all of what was paid for a booking went back. */
const markRefunded = (storeId: string, paymentId: string, bookingId: string) =>
  withPayments(storeId, async (tx) => {
    await findPayment(tx, paymentId, { lock: true });
    const booking = (await bookingsOf(tx, paymentId)).find(
      ({ id }) => id === bookingId,
    );
    // Shopify's webhook can be faster than its answer.
    if (!booking || booking.paymentStatus === "refunded") return;
    await updateBooking(tx, bookingId, {
      refundedMinor: booking.totalMinor,
      paymentStatus: "refunded",
    });
    await closeIfRefunded(tx, paymentId);
  });

/** Its key has to be saved by now, or trying again could refund it twice. */
async function refundInShopify(
  storeId: string,
  paymentId: string,
  booking: Held,
  state: ShopifyOrderState,
  client: ShopifyClient,
) {
  if (!booking.refundKey) throw new Error("A refund needs a key.");
  // With a full discount there's nothing to give back.
  if (booking.totalMinor > 0) {
    const line = lineOf(state, booking);
    if (!state.orderId || !line?.lineItemId) {
      throw new Error(
        `There's no order line for booking ${booking.reference}.`,
      );
    }
    await client.refundLine({
      orderId: state.orderId,
      lineItemId: line.lineItemId,
      quantity: line.quantity,
      idempotencyKey: booking.refundKey,
    });
  }
  await markRefunded(storeId, paymentId, booking.id);
}

/** For a payment that came after its seats were released. */
async function giveBack(
  storeId: string,
  paymentId: string,
  state: ShopifyOrderState,
  client: ShopifyClient,
) {
  const due = await withPayments(storeId, (tx) => bookingsOf(tx, paymentId));
  for (const booking of due) {
    if (booking.paymentStatus === "refund_requested" && booking.refundKey) {
      await refundInShopify(storeId, paymentId, booking, state, client);
    }
  }
  return withPayments(storeId, async (tx) => {
    // Unless staff decided otherwise in the meantime, it's closed by now.
    const payment = await findPayment(tx, paymentId, { lock: true });
    if (payment?.refundDue) {
      await updatePayment(tx, paymentId, { refundDue: false });
    }
    return payment?.status ?? null;
  });
}

/**
 * Asks Shopify what became of a payment, and makes it and its bookings match. For
 * the webhook, the pages and the daily job. It can run at any time, twice, or late.
 *
 * Returns its status by now, or null if this store has no such payment. Throws when
 * Shopify can't be reached, or refuses to refund one that was paid too late: try
 * again later. In a store that isn't connected, nothing happens.
 */
export async function syncPayment(
  storeId: string,
  paymentId: string,
): Promise<CheckoutStatus | null> {
  const status = await syncCurrent(storeId, paymentId);
  if (status) await refundWithdrawn(storeId, paymentId);
  return status;
}

// A replaced checkout never pays for the new seats. Only return money for
// matching booking lines from the original shop, using a key per attempt and line.
async function refundWithdrawn(storeId: string, paymentId: string) {
  const { rows } = await withPayments(storeId, (tx) =>
    tx.execute<{
      shop_domain: string;
      draft_id: string;
      refund_keys: Record<string, string>;
    }>(sql`
 SELECT d.shop_domain,d.draft_id,d.refund_keys FROM app.withdrawn_drafts d
 JOIN shopify_connections c ON c.store_id=d.store_id AND c.shop_domain=d.shop_domain
 WHERE d.store_id=${storeId} AND d.payment_id=${paymentId} AND c.status='active'`),
  );
  if (!rows.length) return;
  const client = await shopifyFor(storeId, rows[0].shop_domain);
  if (!client) return;
  for (const { draft_id, refund_keys } of rows) {
    const order = await client.getOrderState(draft_id);
    if (!order?.orderId || !order.paid) continue;
    for (const line of order.lines) {
      if (line.refundedMinor >= line.paidMinor) continue;
      const key = refund_keys[line.bookingReference];
      if (
        typeof key !== "string" ||
        !line.lineItemId ||
        order.lines.filter((l) => l.bookingReference === line.bookingReference)
          .length !== 1
      )
        throw new Error("Cannot match a withdrawn checkout line.");
      await client.refundLine({
        orderId: order.orderId,
        lineItemId: line.lineItemId,
        quantity: line.quantity,
        idempotencyKey: key,
      });
    }
  }
}

async function syncCurrent(
  storeId: string,
  paymentId: string,
): Promise<CheckoutStatus | null> {
  const { payment, stale, state, client } = await look(storeId, paymentId);
  if (!payment) return null;
  if (payment.refundDue && state && client) {
    return giveBack(storeId, paymentId, state, client);
  }
  if (payment.status === "expired" && payment.draftOrderId && client) {
    // It couldn't be deleted back then, and could still be paid.
    if (state && !state.orderId) {
      await client.deleteDraftOrder(payment.draftOrderId);
    }
  }
  if (!stale) return payment.status;

  // Its bookings changed, or its draft order is gone. Nobody should pay this one.
  const { draftOrderId } = payment;
  if (draftOrderId && client) {
    if (!(await client.deleteDraftOrder(draftOrderId))) {
      return (await look(storeId, paymentId)).payment?.status ?? null;
    }
    await forgetDraft(storeId, paymentId, draftOrderId);
  }
  return release(storeId, paymentId, null);
}

// ---------------------------------------------------------------------------
// Paying

/**
 * The address where an open payment can be paid. Makes its draft order if it has
 * none, because Shopify failed before or because the bookings changed.
 *
 * Throws a DomainError if it can't be paid (any more), or Shopify fails.
 */
export async function openCheckout(
  storeId: string,
  paymentId: string,
): Promise<string> {
  // Someone else can be changing it. That rarely happens twice.
  for (let attempt = 0; attempt < 3; attempt++) {
    const found = await withPayments(storeId, async (tx) => {
      const payment = await findPayment(tx, paymentId);
      const held = await tx
        .select({
          ...bookingColumns,
          startsAt: eventSessions.startsAt,
          endsAt: eventSessions.endsAt,
          variantId: events.shopifyVariantId,
          timeZone: stores.timezone,
        })
        .from(bookings)
        .innerJoin(eventSessions, eq(eventSessions.id, bookings.sessionId))
        .innerJoin(events, eq(events.id, eventSessions.eventId))
        .innerJoin(stores, eq(stores.id, bookings.storeId))
        .where(eq(bookings.paymentId, paymentId))
        .orderBy(asc(eventSessions.startsAt));
      return { payment, unpaid: held.filter(toPay) };
    });
    const { payment, unpaid } = found;
    if (!payment) {
      throw new DomainError("NOT_FOUND", "We couldn't find that payment.");
    }
    if (payment.status === "paid" || payment.status === "refunded") {
      throw new DomainError("CHECKOUT_CLOSED", "This has already been paid.");
    }
    if (payment.status === "expired" || payment.lapsed) throw lapsed();
    // Or it could be paid without this ever finding out.
    const client = await shopifyFor(storeId).catch(failed);
    if (!client) throw unavailable();
    if (payment.invoiceUrl) return payment.invoiceUrl;
    if (unpaid.length === 0) {
      throw new DomainError("CHECKOUT_CLOSED", "There's nothing left to pay.");
    }
    // One event for all of them: see createBookings.
    const { variantId } = unpaid[0];
    if (!variantId) throw unavailable();
    const draft = await client
      .createDraftOrder({
        transactionId: paymentId,
        lines: unpaid.map((booking) => ({
          variantId,
          quantity: booking.seats,
          bookingReference: booking.reference,
          date: formatSession(booking, booking.timeZone),
        })),
      })
      .catch(failed);

    const saved = await withPayments(storeId, async (tx) => {
      const now = await findPayment(tx, paymentId, { lock: true });
      if (now?.status !== "open" || now.lapsed || now.draftOrderId) {
        return false;
      }
      // Whoever lets go of the shop waits for this, and then withdraws it.
      const connected = await tx
        .select({ storeId: shopifyConnections.storeId })
        .from(shopifyConnections)
        .where(
          and(
            eq(shopifyConnections.storeId, storeId),
            eq(shopifyConnections.status, "active"),
          ),
        )
        .for("share");
      if (connected.length === 0) return false;
      const alike = (list: Held[]) =>
        list
          .map(({ id, seats, sessionId }) => `${id} ${seats} ${sessionId}`)
          .sort()
          .join();
      const current = (await bookingsOf(tx, paymentId)).filter(toPay);
      if (alike(current) !== alike(unpaid)) return false;
      await updatePayment(tx, paymentId, {
        shopifyDraftOrderId: draft.draftOrderId,
        shopifyVariantId: variantId,
        invoiceUrl: draft.invoiceUrl,
      });
      return true;
    });
    if (saved) return draft.invoiceUrl;
    // Nobody has seen its address, so if this fails it's only left lying around.
    await client.deleteDraftOrder(draft.draftOrderId).catch(console.error);
  }
  throw unavailable();
}

/** Says so to the person, and why to us. */
function failed(error: unknown): never {
  console.error("Shopify failed.", error);
  throw unavailable();
}

/**
 * After its bookings were made or changed, so that it asks for what they are now.
 * The booking counts without it: paying asks for a checkout again.
 */
export async function renewCheckout(storeId: string, paymentId: string) {
  try {
    if ((await syncPayment(storeId, paymentId)) === "open") {
      await openCheckout(storeId, paymentId);
    }
  } catch (error) {
    console.error(`Payment ${paymentId} has no checkout yet.`, error);
  }
}

/** After bookings were closed, so that nobody is asked to pay for them. */
export async function renewCheckouts(
  storeId: string,
  closed: Pick<typeof bookings.$inferSelect, "paymentId" | "paymentStatus">[],
) {
  const unpaid = closed.filter((booking) => booking.paymentStatus === "unpaid");
  // Someone is waiting. Whatever isn't withdrawn by then is once it's looked at, and
  // if it's paid before that, staff decide on a refund.
  const until = Date.now() + 20_000;
  for (const id of new Set(unpaid.map(({ paymentId }) => paymentId))) {
    if (Date.now() >= until) break;
    if (id) await renewCheckout(storeId, id);
  }
}

/**
 * Before its bookings change. Until there's a new draft order, nobody can pay. If
 * it turns out to be paid, that's written down instead, and the database decides
 * whether they can still change.
 */
export async function withdrawCheckout(storeId: string, paymentId: string) {
  const payment = await readPayment(storeId, paymentId);
  if (payment?.status !== "open" || !payment.draftOrderId) return;
  const { draftOrderId } = payment;
  const client = await shopifyFor(storeId).catch(failed);
  if (!client) throw unavailable();
  if (await client.deleteDraftOrder(draftOrderId).catch(failed)) {
    return forgetDraft(storeId, paymentId, draftOrderId);
  }
  const { payment: now } = await look(storeId, paymentId).catch(failed);
  if (now?.status === "open") {
    throw new DomainError(
      "CHECKOUT_CLOSED",
      "This booking is being paid for, so it can't change right now.",
    );
  }
}

/** The payments of a store that can be paid in Shopify right now. */
export const isPayable = (storeId: string) =>
  and(
    eq(payments.storeId, storeId),
    eq(payments.status, "open"),
    isNotNull(payments.shopifyDraftOrderId),
    not(isLapsed),
  );

/**
 * Before the store lets go of its shop: from then on, nobody would find out that
 * one was paid. Throws a DomainError if one can't be withdrawn right now. That
 * lasts 30 minutes at most, because those that ran out of time don't count.
 */
export async function withdrawAllCheckouts(storeId: string) {
  if (!(await shopifyFor(storeId).catch(failed))) return;
  await settlePayments({ storeId, budgetMs: 15_000 });
  const open = await withPayments(storeId, (tx) =>
    tx.select({ id: payments.id }).from(payments).where(isPayable(storeId)),
  );
  for (const { id } of open) {
    try {
      await withdrawCheckout(storeId, id);
    } catch (error) {
      // Shopify no longer lets us in, so there's no more to be done from here.
      if (!(await shopifyFor(storeId).catch(failed))) return;
      throw error instanceof DomainError && error.code === "CHECKOUT_CLOSED"
        ? someoneIsPaying()
        : new DomainError(
            "CHECKOUT_UNAVAILABLE",
            "Shopify didn't answer, so bookings that are waiting to be paid still have a checkout there. Try again in a moment.",
          );
    }
  }
}

/** For the person's own booking only, also when they're staff. */
async function findOwn(tenant: StoreTenant, bookingId: string) {
  const [found] = await withTenant(tenant, (tx) =>
    tx
      .select({ paymentId: bookings.paymentId })
      .from(bookings)
      .where(
        and(
          eq(bookings.storeId, tenant.storeId),
          eq(bookings.id, bookingId),
          sql`${bookings.accountId} = (select app.current_account_id())`,
        ),
      ),
  );
  return found?.paymentId ?? null;
}

/**
 * For the "Pay" button: where the customer pays for a booking of theirs, along with
 * the ones they made together with it. Throws a DomainError if they can't.
 */
export async function payForBooking(
  tenant: StoreTenant,
  bookingId: string,
): Promise<string> {
  const paymentId = await findOwn(tenant, bookingId);
  if (!paymentId) {
    throw new DomainError("NOT_FOUND", "There's nothing to pay for here.");
  }
  await syncPayment(tenant.storeId, paymentId).catch(failed);
  return openCheckout(tenant.storeId, paymentId);
}

export type BookingPayment = {
  paymentId: string;
  /** "expired" from the moment its time is over, whatever has been done about it. */
  status: CheckoutStatus;
  /** Null if this booking can't be paid, or its checkout has yet to be made. */
  invoiceUrl: string | null;
  expiresAt: Date;
  /** For all of its bookings together. Null until it's paid. */
  amountMinor: number | null;
  currency: string;
};

// So that reloading the page doesn't ask Shopify every time.
const freshSeconds = 5;

/**
 * The payment of a booking, for its page. Null if it isn't paid for in Shopify.
 * While it's open, this finds out first whether it has been paid, so read the
 * booking after this and not before.
 */
export async function getBookingPayment(
  tenant: StoreTenant,
  bookingId: string,
): Promise<BookingPayment | null> {
  const read = async () => {
    const [found] = await withTenant(tenant, (tx) =>
      tx
        .select({
          paymentId: payments.id,
          status: payments.status,
          invoiceUrl: payments.invoiceUrl,
          expiresAt: payments.expiresAt,
          amountMinor: payments.amountMinor,
          currency: payments.currency,
          lapsed: isLapsed,
          due: sql<boolean>`${bookings.status} in ('pending', 'confirmed')
            and ${bookings.paymentStatus} = 'unpaid' and exists (
              select 1 from ${shopifyConnections}
              where ${shopifyConnections.storeId} = ${payments.storeId}
                and ${shopifyConnections.status} = 'active'
            )`,
          old: sql<boolean>`coalesce(${payments.checkedAt}, ${payments.createdAt}) < now() - make_interval(secs => ${freshSeconds})`,
        })
        .from(bookings)
        .innerJoin(payments, eq(payments.id, bookings.paymentId))
        .where(
          and(eq(bookings.storeId, tenant.storeId), eq(bookings.id, bookingId)),
        ),
    );
    return found;
  };
  let found = await read();
  if (found?.status === "open" && found.old) {
    try {
      await syncPayment(tenant.storeId, found.paymentId);
      found = await read();
    } catch (error) {
      // The page can do without. It shows what was known before.
      console.error(`Payment ${found.paymentId} wasn't checked.`, error);
    }
  }
  if (!found) return null;
  const { lapsed, due, old: _, ...payment } = found;
  const status =
    payment.status === "open" && lapsed ? "expired" : payment.status;
  return {
    ...payment,
    status,
    invoiceUrl: status === "open" && due ? payment.invoiceUrl : null,
  };
}

/**
 * Which of these payments ran out of time, for the back office's list. Unlike
 * `getBookingPayment`, it asks Shopify nothing.
 */
export async function listExpiredPayments(
  tenant: StoreTenant,
  paymentIds: string[],
): Promise<Set<string>> {
  if (paymentIds.length === 0) return new Set();
  const rows = await withTenant(tenant, (tx) =>
    tx
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.storeId, tenant.storeId),
          inArray(payments.id, paymentIds),
          or(
            eq(payments.status, "expired"),
            and(eq(payments.status, "open"), isLapsed),
          ),
        ),
      ),
  );
  return new Set(rows.map(({ id }) => id));
}

// ---------------------------------------------------------------------------
// Refunds by staff

/**
 * Gives back what was paid for one booking, in Shopify, and then marks it as
 * refunded. If Shopify fails it stays as it is, and trying again is safe.
 */
export async function refundBooking(
  tenant: StoreTenant,
  { bookingId, paymentId }: { bookingId: string; paymentId: string },
) {
  const { storeId } = tenant;
  const read = async () =>
    (await withPayments(storeId, (tx) => bookingsOf(tx, paymentId))).find(
      ({ id }) => id === bookingId,
    );
  // From here on it's known that staff decided this.
  await withTenant(tenant, async (tx) => {
    const { rows } = await tx.execute<{ staff: boolean }>(
      sql`select app.is_staff() as staff`,
    );
    const [booking] = await tx
      .select({ status: bookings.paymentStatus, key: bookings.refundKey })
      .from(bookings)
      .where(and(eq(bookings.storeId, storeId), eq(bookings.id, bookingId)))
      .for("update");
    if (!rows[0].staff || booking?.status !== "refund_requested") {
      throw new DomainError(
        "PAYMENT_NOT_ALLOWED",
        "That payment change isn't allowed for this booking.",
      );
    }
    if (!booking.key) {
      await updateBooking(tx, bookingId, { refundKey: crypto.randomUUID() });
    }
  });
  if (tenant.rehearse) return;

  try {
    // The merchant can have refunded it in Shopify already.
    const { state, client } = await look(storeId, paymentId);
    const booking = await read();
    if (booking?.paymentStatus === "refunded") return;
    if (booking && client) {
      if (!state) throw new Error("Its draft order is gone from the shop.");
      return await refundInShopify(storeId, paymentId, booking, state, client);
    }
  } catch (error) {
    console.error(`Booking ${bookingId} wasn't refunded.`, error);
    if (error instanceof ShopifyError && error.reason === "hidden") {
      throw new DomainError(
        "REFUND_FAILED",
        "Shopify only lets Doorlist see orders of the last 60 days, and this one is older. Refund it in Shopify's admin.",
      );
    }
    throw new DomainError(
      "REFUND_FAILED",
      "Shopify didn't refund this, so it's still waiting. Try again in a moment, or refund it in Shopify.",
    );
  }
  throw new DomainError(
    "REFUND_FAILED",
    "This was paid in Shopify, and the store isn't connected to it any more. Connect it again to refund this.",
  );
}

// ---------------------------------------------------------------------------
// Settling

// Longer than one payment takes. If the server is killed, others wait this long.
const claim = sql`now() + interval '2 minutes'`;
const isFree = or(
  isNull(payments.claimedUntil),
  lte(payments.claimedUntil, sql`now()`),
);

/** Settles one that's claimed. Returns its status by now. */
async function settle(storeId: string, paymentId: string) {
  const status = await syncPayment(storeId, paymentId);
  if (status !== "open") return status;
  const payment = await readPayment(storeId, paymentId);
  if (payment?.status !== "open" || !payment.lapsed) {
    return payment?.status ?? null;
  }
  const { draftOrderId } = payment;
  const client = draftOrderId ? await shopifyFor(storeId) : null;
  // A store that's no longer connected can't be asked, but its seats are free.
  if (!draftOrderId || !client) {
    return release(storeId, paymentId, draftOrderId);
  }
  if (await client.deleteDraftOrder(draftOrderId)) {
    return release(storeId, paymentId, draftOrderId);
  }
  // Paid just now, which still counts. If not, there's an order that has yet to be
  // paid, or that's for something else. Whatever is paid for it goes back.
  if ((await look(storeId, paymentId)).payment?.status === "open") {
    await release(storeId, paymentId, draftOrderId);
  }
  return syncPayment(storeId, paymentId);
}

export type Settled = {
  /** Turned out to be paid, or to be refunded. */
  settled: number;
  /** Weren't paid in time, so their seats are free again. */
  expired: number;
  /** Shopify failed, for example. They'll be tried again next time. */
  failed: number;
  /** Still to be looked at, because of the limit or the time. */
  remaining: number;
};

/**
 * Finds out what became of open payments, and frees the seats of those that weren't
 * paid in time. It goes by the state they're in, so it can run at any time and pick
 * up what an earlier run missed. Payments that another run is busy with are skipped.
 *
 * Without a store, it works for all of them. With `sessionIds`, which needs one, it
 * only takes the overdue payments for those sessions. `recheckPaid` also looks for
 * refunds in Shopify, for payments of the last 30 days, and for late payments of
 * the last 7 that expired, at most twice a day.
 */
export async function settlePayments({
  storeId,
  sessionIds,
  recheckPaid = false,
  limit = 100,
  budgetMs = 50_000,
}: {
  storeId?: string;
  sessionIds?: string[];
  recheckPaid?: boolean;
  limit?: number;
  /** It starts no other payment after this long. */
  budgetMs?: number;
} = {}): Promise<Settled> {
  if (sessionIds && !storeId) throw new Error("Those sessions need a store.");
  const until = Date.now() + budgetMs;
  const isOverdue = and(eq(payments.status, "open"), isLapsed);
  const found = await withPayments(storeId ?? null, (tx) => {
    const connected = sql`exists (
      select 1 from ${shopifyConnections}
      where ${shopifyConnections.storeId} = ${payments.storeId}
        and ${shopifyConnections.status} = 'active'
    )`;
    const wanted = sessionIds
      ? and(
          isOverdue,
          inArray(
            payments.id,
            tx
              .select({ id: bookings.paymentId })
              .from(bookings)
              .where(
                and(
                  inArray(bookings.sessionId, sessionIds),
                  inArray(bookings.status, ["pending", "confirmed"]),
                ),
              ),
          ),
        )
      : or(
          eq(payments.status, "open"),
          and(eq(payments.refundDue, true), connected),
          recheckPaid
            ? and(
                eq(payments.status, "paid"),
                gt(payments.createdAt, sql`now() - interval '30 days'`),
                lt(payments.checkedAt, sql`now() - interval '12 hours'`),
                connected,
              )
            : undefined,
          // A replacement can close before the old tab finishes paying.
          recheckPaid
            ? and(
                connected,
                lt(payments.checkedAt, sql`now() - interval '12 hours'`),
                sql`exists (select 1 from app.withdrawn_drafts d where d.store_id=${payments.storeId}
                  and d.payment_id=${payments.id} and d.withdrawn_at > now() - interval '7 days')`,
              )
            : undefined,
          // Its draft order may still be there, or have been paid too late.
          recheckPaid
            ? and(
                eq(payments.status, "expired"),
                isNotNull(payments.shopifyDraftOrderId),
                gt(payments.createdAt, sql`now() - interval '7 days'`),
                lt(payments.checkedAt, sql`now() - interval '12 hours'`),
                connected,
              )
            : undefined,
        );
    return tx
      .select({
        id: payments.id,
        storeId: payments.storeId,
        status: payments.status,
        total: sql<number>`(${count()} over ())::int`,
      })
      .from(payments)
      .where(
        and(
          storeId ? eq(payments.storeId, storeId) : undefined,
          isFree,
          wanted,
        ),
      )
      .orderBy(
        desc(sql`${isOverdue}`),
        desc(eq(payments.status, "open")),
        // The oldest, but one that keeps failing goes to the back.
        asc(sql`coalesce(${payments.checkedAt}, ${payments.createdAt})`),
      )
      .limit(limit);
  });

  const result = { settled: 0, expired: 0, failed: 0 };
  let handled = 0;
  for (const payment of found) {
    if (Date.now() >= until) break;
    handled++;
    const update = (values: Parameters<typeof updatePayment>[2]) =>
      withPayments(payment.storeId, (tx) =>
        updatePayment(tx, payment.id, values),
      );
    let checked = {};
    try {
      const claimed = await withPayments(payment.storeId, (tx) =>
        tx
          .update(payments)
          .set({ claimedUntil: claim })
          .where(and(eq(payments.id, payment.id), isFree))
          .returning({ id: payments.id }),
      );
      if (claimed.length === 0) continue;
      try {
        const status = await settle(payment.storeId, payment.id);
        if (payment.status === "refunded") checked = { checkedAt: sql`now()` };
        if (status !== payment.status) {
          result[status === "expired" ? "expired" : "settled"]++;
        }
      } catch (error) {
        checked = { checkedAt: sql`now()` };
        throw error;
      } finally {
        await update({ claimedUntil: null, ...checked });
      }
    } catch (error) {
      // Each on its own, so that one that fails doesn't stop the others.
      console.error(`Payment ${payment.id} wasn't settled.`, error);
      result.failed++;
    }
  }
  return { ...result, remaining: (found[0]?.total ?? 0) - handled };
}
