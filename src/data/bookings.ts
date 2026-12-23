import "server-only";
import { and, count, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { type Tenant, withTenant } from "@/db/client";
import { DomainError } from "@/db/errors";
import {
  bookings,
  eventSessions,
  events,
  type PaymentStatus,
  storeAccounts,
} from "@/db/schema";
import type { BookingView, StaffIntent } from "./bookings-shared";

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
  customerName: storeAccounts.name,
  customerEmail: storeAccounts.email,
  sessionId: eventSessions.id,
  startsAt: eventSessions.startsAt,
  endsAt: eventSessions.endsAt,
  eventId: events.id,
  eventSlug: events.slug,
  eventTitle: events.title,
  eventLocation: events.location,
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
      .orderBy(desc(bookings.createdAt))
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

export async function createBooking(
  tenant: StoreTenant,
  accountId: string,
  values: { sessionId: string; seats: number; note: string },
) {
  const [booking] = await withTenant(tenant, (tx) =>
    // The total, status and payment status are set by the bookings_guard trigger.
    tx
      .insert(bookings)
      .values({ ...values, storeId: tenant.storeId, accountId })
      .returning({ id: bookings.id, reference: bookings.reference }),
  );
  return booking;
}

async function updateBooking(
  tenant: StoreTenant,
  where: SQL | undefined,
  values: Partial<
    Record<"status" | "paymentStatus", SQL | string> & {
      sessionId: string;
      seats: number;
      cancelReason: string;
      refundReason: string;
    }
  >,
) {
  const rows = await withTenant(tenant, (tx) =>
    tx
      .update(bookings)
      .set(values as Partial<typeof bookings.$inferInsert>)
      .where(and(eq(bookings.storeId, tenant.storeId), where))
      .returning({ id: bookings.id }),
  );
  if (rows.length === 0) {
    throw new DomainError("NOT_FOUND", "We couldn't find that booking.");
  }
}

// For customer actions, including when the customer happens to be staff.
const myBooking = (bookingId: string) =>
  and(
    eq(bookings.id, bookingId),
    sql`${bookings.accountId} = (select app.current_account_id())`,
  );

export async function changeBooking(
  tenant: StoreTenant,
  bookingId: string,
  values: { sessionId: string; seats: number },
) {
  await updateBooking(tenant, myBooking(bookingId), values);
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
) {
  return findBookings(tenant, viewFilter[view]);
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

// Whoever has paid is owed a decision about their money when a booking closes.
const refundIfPaid = sql`case when ${bookings.paymentStatus} = 'paid'
  then 'refund_requested' else ${bookings.paymentStatus} end`;

const payment = (paymentStatus: PaymentStatus) => ({ paymentStatus });

export async function resolveBooking(
  tenant: StoreTenant,
  bookingId: string,
  intent: StaffIntent,
  reason: string,
) {
  const changes: Record<StaffIntent, Parameters<typeof updateBooking>[2]> = {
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
  await updateBooking(tenant, eq(bookings.id, bookingId), changes[intent]);
}
