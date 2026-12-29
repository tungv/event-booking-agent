import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { type Tenant, type Tx, withTenant } from "@/db/client";
import { DomainError, toDomainError } from "@/db/errors";
import {
  bookings,
  eventSessions,
  events,
  type PaymentStatus,
  payments,
  storeAccounts,
  stores,
} from "@/db/schema";
import { formatDate } from "@/lib/format";
import { pageOffset, type StaffListView } from "@/lib/staff-list";
import type { BookingView, StaffIntent } from "./bookings-shared";
import {
  refundBooking,
  renewCheckout,
  renewCheckouts,
  settlePayments,
  withdrawCheckout,
} from "./payments";

type StoreTenant = Tenant & { storeId: string };

const columns = {
  id: bookings.id,
  reference: bookings.reference,
  seats: bookings.seats,
  totalMinor: bookings.totalMinor,
  status: bookings.status,
  paymentStatus: bookings.paymentStatus,
  note: bookings.note,
  cancelReason: bookings.cancelReason,
  refundReason: bookings.refundReason,
  createdAt: bookings.createdAt,
  updatedAt: bookings.updatedAt,
  accountId: bookings.accountId,
  groupId: bookings.groupId,
  /** Null unless it's paid for in Shopify. */
  paymentId: bookings.paymentId,
  refundedMinor: bookings.refundedMinor,
  customerName: storeAccounts.name,
  customerEmail: storeAccounts.email,
  sessionId: eventSessions.id,
  startsAt: eventSessions.startsAt,
  endsAt: eventSessions.endsAt,
  eventId: events.id,
  eventSlug: events.slug,
  eventTitle: events.title,
  eventLocation: events.location,
  eventStatus: events.status,
};

/**
 * RLS already limits this to the caller's own bookings, or to the store's for
 * staff. Staff also shop here, so "mine" still has to filter by user.
 */
function findBookings(tenant: StoreTenant, where?: SQL) {
  return withTenant(tenant, (tx) =>
    tx
      .select(columns)
      .from(bookings)
      .innerJoin(storeAccounts, eq(storeAccounts.id, bookings.accountId))
      .innerJoin(eventSessions, eq(eventSessions.id, bookings.sessionId))
      .innerJoin(events, eq(events.id, eventSessions.eventId))
      .where(and(eq(bookings.storeId, tenant.storeId), where))
      // Bookings made together were created at the same moment.
      .orderBy(desc(bookings.createdAt), asc(eventSessions.startsAt))
      .limit(200),
  );
}

export type Booking = Awaited<ReturnType<typeof findBookings>>[number];

const isMine = (tenant: StoreTenant) =>
  eq(storeAccounts.userId, tenant.userId ?? "");

export async function listMyBookings(tenant: StoreTenant) {
  return findBookings(tenant, isMine(tenant));
}

export async function getMyBooking(
  tenant: StoreTenant,
  by: { id: string } | { reference: string },
): Promise<Booking | null> {
  const match =
    "id" in by
      ? eq(bookings.id, by.id)
      : eq(bookings.reference, by.reference.trim().toUpperCase());
  const [booking] = await findBookings(tenant, and(isMine(tenant), match));
  return booking ?? null;
}

/** The bookings made together with one, itself included, earliest date first. */
export async function listGroup(
  tenant: StoreTenant,
  { groupId, accountId }: Pick<Booking, "groupId" | "accountId">,
): Promise<Booking[]> {
  if (!groupId) return [];
  return findBookings(
    tenant,
    and(eq(bookings.groupId, groupId), eq(bookings.accountId, accountId)),
  );
}

/**
 * Books the same seats in one or more sessions of an event: all of them, or none.
 * Each gets a booking of its own. Returns them with the earliest date first.
 *
 * If the event is sold in Shopify, they share a payment, and have 30 minutes to be
 * paid. `payForBooking` says where. In a store that can't take payments right now,
 * the booking is refused, because nobody could pay for it.
 */
export async function createBookings(
  tenant: StoreTenant,
  accountId: string,
  {
    sessionIds,
    ...values
  }: { sessionIds: string[]; seats: number; note: string },
) {
  const wanted = new Set(sessionIds);
  const several = wanted.size > 1;
  const groupId = several ? crypto.randomUUID() : null;
  await freeLapsedSeats(tenant.storeId, [...wanted]);
  const { made, paymentId } = await withTenant(tenant, async (tx) => {
    const sessions = await tx
      .select({
        id: eventSessions.id,
        eventId: eventSessions.eventId,
        startsAt: eventSessions.startsAt,
        timeZone: stores.timezone,
        variantId: events.shopifyVariantId,
      })
      .from(eventSessions)
      .innerJoin(events, eq(events.id, eventSessions.eventId))
      .innerJoin(stores, eq(stores.id, eventSessions.storeId))
      .where(
        and(
          eq(eventSessions.storeId, tenant.storeId),
          inArray(eventSessions.id, [...wanted]),
        ),
      )
      // Each booking locks its session. In the same order for everyone, so two
      // people who want the same dates can't wait for each other.
      .orderBy(asc(eventSessions.id));
    if (
      sessions.length !== wanted.size ||
      sessions.some(({ eventId }) => eventId !== sessions[0].eventId)
    ) {
      throw new DomainError(
        "SESSION_NOT_FOUND",
        several
          ? "Those sessions aren't all in the same event."
          : "That session doesn't exist in this store.",
      );
    }

    // First, because a booking can't get one later.
    let paymentId: string | null = null;
    if (sessions[0].variantId) {
      const [payment] = await tx
        .insert(payments)
        // The payments_guard trigger sets the rest, and the right currency.
        .values({ storeId: tenant.storeId, accountId, currency: "" })
        .returning({ id: payments.id });
      paymentId = payment.id;
    }

    const made = [];
    for (const { id: sessionId, startsAt, timeZone } of sessions) {
      try {
        // The total, status and payment status are set by the bookings_guard trigger.
        const [booking] = await tx
          .insert(bookings)
          .values({
            ...values,
            storeId: tenant.storeId,
            sessionId,
            accountId,
            groupId,
            paymentId,
          })
          .returning({ id: bookings.id, reference: bookings.reference });
        made.push({ ...booking, startsAt });
      } catch (cause) {
        const error = toDomainError(cause);
        if (!several || !(error instanceof DomainError)) throw error;
        // Which date is in the way, so they can leave it out.
        const date = formatDate(startsAt, timeZone);
        throw new DomainError(error.code, `${date}: ${error.message}`);
      }
    }
    made.sort((a, b) => +a.startsAt - +b.startsAt);
    return { made, paymentId };
  });
  if (paymentId && !tenant.rehearse) {
    await renewCheckout(tenant.storeId, paymentId);
  }
  return made;
}

/**
 * Before booking them: seats that weren't paid for in time look free, but are only
 * released here. It asks Shopify first, so never do this inside a transaction.
 */
async function freeLapsedSeats(storeId: string, sessionIds: string[]) {
  // Someone is waiting. If it takes too long, those seats aren't free yet.
  await settlePayments({ storeId, sessionIds, limit: 20, budgetMs: 8000 });
}

export async function createBooking(
  tenant: StoreTenant,
  accountId: string,
  { sessionId, ...values }: { sessionId: string; seats: number; note: string },
) {
  const [booking] = await createBookings(tenant, accountId, {
    ...values,
    sessionIds: [sessionId],
  });
  return booking;
}

type Changes = Partial<
  Record<"status" | "paymentStatus" | "refundReason", SQL | string> & {
    sessionId: string;
    seats: number;
    cancelReason: string;
  }
>;

const notFound = () =>
  new DomainError("NOT_FOUND", "We couldn't find that booking.");

async function updateIn(
  tx: Tx,
  tenant: StoreTenant,
  where: SQL | undefined,
  values: Changes,
) {
  const rows = await tx
    .update(bookings)
    .set(values as Partial<typeof bookings.$inferInsert>)
    .where(and(eq(bookings.storeId, tenant.storeId), where))
    .returning({
      paymentId: bookings.paymentId,
      paymentStatus: bookings.paymentStatus,
    });
  if (rows.length === 0) throw notFound();
  return rows;
}
type Updated = Awaited<ReturnType<typeof updateIn>>;

async function updateBooking(
  tenant: StoreTenant,
  where: SQL | undefined,
  values: Changes,
) {
  const rows = await withTenant(tenant, (tx) =>
    updateIn(tx, tenant, where, values),
  );
  if (values.status && !tenant.rehearse) {
    await renewCheckouts(tenant.storeId, rows);
  }
}

type Alike = (first: typeof bookings.$inferSelect) => SQL | undefined;

/**
 * A booking and those for later dates that were made together with it, as far as
 * they're `alike`.
 */
async function findFrom(
  tx: Tx,
  tenant: StoreTenant,
  where: SQL | undefined,
  alike: Alike,
) {
  const [first] = await tx
    .select({ booking: bookings, startsAt: eventSessions.startsAt })
    .from(bookings)
    .innerJoin(eventSessions, eq(eventSessions.id, bookings.sessionId))
    .where(and(eq(bookings.storeId, tenant.storeId), where));
  if (!first) throw notFound();
  const { id, groupId, accountId } = first.booking;
  return (
    tx
      .select({ id: bookings.id, paymentId: bookings.paymentId })
      .from(bookings)
      .innerJoin(eventSessions, eq(eventSessions.id, bookings.sessionId))
      .where(
        and(
          eq(bookings.storeId, tenant.storeId),
          or(
            eq(bookings.id, id),
            and(
              groupId ? eq(bookings.groupId, groupId) : sql`false`,
              eq(bookings.accountId, accountId),
              gt(eventSessions.startsAt, first.startsAt),
              alike(first.booking),
            ),
          ),
        ),
      )
      // One at a time, in the order createBookings locks the sessions in.
      .orderBy(asc(bookings.sessionId))
  );
}

/** Updates what `findFrom` finds. All of them, or none. Returns how many. */
async function updateFrom(
  tenant: StoreTenant,
  where: SQL | undefined,
  values: Changes,
  alike: Alike,
): Promise<number> {
  const rows = await withTenant(tenant, async (tx) => {
    const updated: Updated = [];
    for (const { id } of await findFrom(tx, tenant, where, alike)) {
      updated.push(
        ...(await updateIn(tx, tenant, eq(bookings.id, id), values)),
      );
    }
    return updated;
  });
  if (values.status && !tenant.rehearse) {
    await renewCheckouts(tenant.storeId, rows);
  }
  return rows.length;
}

// Whoever has paid is owed a decision about their money when a booking closes.
const refundIfPaid = sql`case when ${bookings.paymentStatus} = 'paid'
  then 'refund_requested' else ${bookings.paymentStatus} end`;

// For customer actions, including when the customer happens to be staff.
const myBooking = (bookingId: string) =>
  and(
    eq(bookings.id, bookingId),
    sql`${bookings.accountId} = (select app.current_account_id())`,
  );

/** Before it's paid in Shopify, this also replaces its checkout there. */
export async function changeBooking(
  tenant: StoreTenant,
  bookingId: string,
  values: { sessionId: string; seats: number },
) {
  const { storeId } = tenant;
  const where = myBooking(bookingId);
  const [held] = await withTenant(tenant, (tx) =>
    tx
      .select({
        sessionId: bookings.sessionId,
        seats: bookings.seats,
        paymentId: bookings.paymentId,
        paymentStatus: bookings.paymentStatus,
      })
      .from(bookings)
      .where(and(eq(bookings.storeId, storeId), where)),
  );
  if (!held) throw notFound();
  const { paymentId } = held;
  // Its own seats too, if they weren't paid for in time.
  await freeLapsedSeats(storeId, [values.sessionId, held.sessionId]);
  const changes =
    values.sessionId !== held.sessionId || values.seats !== held.seats;
  if (
    !paymentId ||
    held.paymentStatus !== "unpaid" ||
    !changes ||
    tenant.rehearse
  ) {
    return updateBooking(tenant, where, values);
  }
  await withdrawCheckout(storeId, paymentId);
  try {
    await updateBooking(tenant, where, values);
  } finally {
    await renewCheckout(storeId, paymentId);
  }
}

export async function cancelBooking(
  tenant: StoreTenant,
  bookingId: string,
  { reason, requestRefund }: { reason: string; requestRefund: boolean },
) {
  await updateBooking(tenant, myBooking(bookingId), {
    status: "cancelled",
    cancelReason: reason,
    ...(requestRefund && {
      paymentStatus: "refund_requested",
      refundReason: reason,
    }),
  });
}

/** Also cancels the later dates booked together with it. Returns how many it was. */
export async function cancelBookingsFrom(
  tenant: StoreTenant,
  bookingId: string,
  { reason, requestRefund }: { reason: string; requestRefund: boolean },
): Promise<number> {
  return updateFrom(
    tenant,
    myBooking(bookingId),
    {
      status: "cancelled",
      cancelReason: reason,
      // Some can be paid and others not.
      ...(requestRefund && {
        paymentStatus: refundIfPaid,
        refundReason: sql`case when ${bookings.paymentStatus} = 'paid'
          then ${reason} else ${bookings.refundReason} end`,
      }),
    },
    () => inArray(bookings.status, ["pending", "confirmed"]),
  );
}

/** For a booking that's already cancelled but still paid. */
export async function requestRefund(
  tenant: StoreTenant,
  bookingId: string,
  reason: string,
) {
  await updateBooking(tenant, myBooking(bookingId), {
    paymentStatus: "refund_requested",
    refundReason: reason,
  });
}

// ---------------------------------------------------------------------------
// Back office

const viewFilter: Record<BookingView, SQL | undefined> = {
  review: eq(bookings.status, "pending"),
  unpaid: and(
    eq(bookings.paymentStatus, "unpaid"),
    inArray(bookings.status, ["pending", "confirmed"]),
  ),
  refunds: eq(bookings.paymentStatus, "refund_requested"),
  all: undefined,
};

export async function listBookingsForStaff(
  tenant: StoreTenant,
  view: BookingView,
  list: StaffListView<"created" | "customer" | "event" | "session"> = {
    page: 1,
    size: 25,
    column: "created",
    direction: "descending",
    q: "",
    filter: "",
  },
) {
  const order = list.direction === "ascending" ? asc : desc;
  const sorts = {
    created: bookings.createdAt,
    session: eventSessions.startsAt,
    customer: sql`lower(coalesce(nullif(${storeAccounts.name}, ''), ${storeAccounts.email}))`,
    event: sql`lower(${events.title})`,
  };
  return withTenant(tenant, (tx) => {
    // Evaluate the group before filtering by reference or limiting the queue.
    const groupDates = tx
      .select({
        id: bookings.id,
        later:
          sql<boolean>`${bookings.groupId} is not null and ${eventSessions.startsAt} < max(${eventSessions.startsAt}) over (
          partition by ${bookings.groupId}, ${bookings.accountId}, ${bookings.status}, ${bookings.paymentStatus}
        )`.as("has_later"),
      })
      .from(bookings)
      .innerJoin(eventSessions, eq(eventSessions.id, bookings.sessionId))
      .where(and(eq(bookings.storeId, tenant.storeId), viewFilter[view]))
      .as("group_dates");
    return tx
      .select({
        ...columns,
        later: groupDates.later,
        matchCount: sql`count(*) over ()`.mapWith(Number),
      })
      .from(bookings)
      .innerJoin(groupDates, eq(groupDates.id, bookings.id))
      .innerJoin(storeAccounts, eq(storeAccounts.id, bookings.accountId))
      .innerJoin(eventSessions, eq(eventSessions.id, bookings.sessionId))
      .innerJoin(events, eq(events.id, eventSessions.eventId))
      .where(
        and(
          eq(bookings.storeId, tenant.storeId),
          list.q
            ? sql`strpos(lower(concat_ws(' ', ${storeAccounts.name}, ${storeAccounts.email}, ${events.title}, ${bookings.reference})), lower(${list.q})) > 0`
            : undefined,
        ),
      )
      .orderBy(
        order(sorts[list.column]),
        desc(bookings.createdAt),
        asc(eventSessions.startsAt),
        asc(bookings.id),
      )
      .limit(list.size)
      .offset(pageOffset(list));
  });
}

export async function countBookings(tenant: StoreTenant) {
  const inView = (view: Exclude<BookingView, "all">) =>
    sql<number>`count(*) filter (where ${viewFilter[view]})::int`;
  const [counts] = await withTenant(tenant, (tx) =>
    tx
      .select({
        review: inView("review"),
        unpaid: inView("unpaid"),
        refunds: inView("refunds"),
        all: count(),
      })
      .from(bookings)
      .where(eq(bookings.storeId, tenant.storeId)),
  );
  return counts;
}

const payment = (paymentStatus: PaymentStatus) => ({ paymentStatus });

/**
 * With `later`, does the same for the later dates they booked with it that are in
 * the same state. Returns how many bookings it was.
 *
 * What was paid in Shopify is also refunded there, one booking after the other. If
 * that fails halfway, the ones before it stay refunded.
 */
export async function resolveBooking(
  tenant: StoreTenant,
  bookingId: string,
  intent: StaffIntent,
  reason: string,
  later = false,
): Promise<number> {
  const changes: Record<StaffIntent, Changes> = {
    accept: { status: "confirmed" },
    decline: {
      status: "rejected",
      cancelReason: reason,
      paymentStatus: refundIfPaid,
    },
    "mark-paid": payment("paid"),
    cancel: {
      status: "cancelled",
      cancelReason: reason,
      paymentStatus: refundIfPaid,
    },
    refund: payment("refunded"),
    "decline-refund": payment("refund_declined"),
  };
  const where = eq(bookings.id, bookingId);
  const alike: Alike = (first) =>
    later
      ? and(
          eq(bookings.status, first.status),
          eq(bookings.paymentStatus, first.paymentStatus),
        )
      : sql`false`;
  if (intent === "refund") {
    const all = await withTenant(tenant, (tx) =>
      findFrom(tx, tenant, where, alike),
    );
    if (all.some(({ paymentId }) => paymentId)) {
      return refundEach(tenant, all);
    }
  }
  if (later) return updateFrom(tenant, where, changes[intent], alike);
  await updateBooking(tenant, where, changes[intent]);
  return 1;
}

async function refundEach(
  tenant: StoreTenant,
  all: { id: string; paymentId: string | null }[],
): Promise<number> {
  let done = 0;
  for (const { id, paymentId } of all) {
    try {
      if (paymentId) await refundBooking(tenant, { bookingId: id, paymentId });
      else
        await updateBooking(tenant, eq(bookings.id, id), payment("refunded"));
    } catch (error) {
      if (done === 0 || !(error instanceof DomainError)) throw error;
      throw new DomainError(
        error.code,
        `${done} of ${all.length} bookings are refunded, but not the rest. ${error.message}`,
      );
    }
    done++;
  }
  return done;
}
