import "server-only";
import {
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  lt,
  type SQL,
  sql,
} from "drizzle-orm";
import { type Tenant, withTenant } from "@/db/client";
import { bookings, eventSessions, events } from "@/db/schema";

type StoreTenant = Tenant & { storeId: string };

const isOpen = inArray(bookings.status, ["pending", "confirmed"]);
const total = (where: SQL | undefined) =>
  sql<number>`coalesce(sum(${bookings.totalMinor}) filter (where ${where}), 0)::float8`;

/**
 * Where the money of some bookings is. Every amount is in one of these, except
 * for what nobody owes: unpaid bookings that were cancelled or declined.
 */
const money = {
  /** What staff marked as paid, and the store keeps. */
  paid: total(inArray(bookings.paymentStatus, ["paid", "refund_declined"])),
  unpaid: total(and(eq(bookings.paymentStatus, "unpaid"), isOpen)),
  refundRequested: total(eq(bookings.paymentStatus, "refund_requested")),
  refunded: total(eq(bookings.paymentStatus, "refunded")),
};
export type Money = Record<keyof typeof money, number>;

/**
 * How the store did from one moment until another. Says nothing about who booked.
 *
 * There are two ways to count, because the app doesn't know when a booking was
 * paid: by when its session is, and by when it was made.
 */
export async function getReport(
  tenant: StoreTenant,
  { from, until, eventId }: { from: Date; until: Date; eventId?: string },
) {
  const ofEvent = eventId ? eq(eventSessions.eventId, eventId) : undefined;
  const held = and(
    eq(eventSessions.storeId, tenant.storeId),
    gte(eventSessions.startsAt, from),
    lt(eventSessions.startsAt, until),
    ofEvent,
  );
  const made = and(
    eq(bookings.storeId, tenant.storeId),
    gte(bookings.createdAt, from),
    lt(bookings.createdAt, until),
    ofEvent,
  );
  const { rows, paid, booked } = await withTenant(tenant, async (tx) => ({
    rows: await tx
      .select({
        eventId: events.id,
        title: events.title,
        eventStatus: events.status,
        startsAt: eventSessions.startsAt,
        endsAt: eventSessions.endsAt,
        status: eventSessions.status,
        capacity: eventSessions.capacity,
        booked: eventSessions.seatsTaken,
      })
      .from(eventSessions)
      .innerJoin(events, eq(events.id, eventSessions.eventId))
      .where(held)
      .orderBy(asc(eventSessions.startsAt), asc(eventSessions.id)),
    // Also for cancelled sessions, or refunds that are still due would be missing.
    paid: await tx
      .select({ eventId: eventSessions.eventId, title: events.title, ...money })
      .from(bookings)
      .innerJoin(eventSessions, eq(eventSessions.id, bookings.sessionId))
      .innerJoin(events, eq(events.id, eventSessions.eventId))
      .where(held)
      .groupBy(eventSessions.eventId, events.title),
    booked: await tx
      .select({
        count: count(),
        closed: sql<number>`(count(*) filter (where not ${isOpen}))::int`,
        seats: sql<number>`coalesce(sum(${bookings.seats}) filter (where ${isOpen}), 0)::int`,
        ...money,
      })
      .from(bookings)
      .innerJoin(eventSessions, eq(eventSessions.id, bookings.sessionId))
      .where(made),
  }));

  // Cancelling an event leaves its sessions as they were.
  const isCancelled = (row: (typeof rows)[number]) =>
    row.status === "cancelled" || row.eventStatus === "cancelled";
  return {
    /**
     * Those that go ahead, or did. Without the ones of drafts, unless someone
     * booked them before their event became one.
     */
    sessions: rows.filter(
      (row) =>
        !isCancelled(row) &&
        (row.eventStatus === "published" || row.booked > 0),
    ),
    cancelled: rows.filter(isCancelled).length,
    /** For each event with bookings, the money for these sessions. */
    money: paid,
    /** What was booked in this time, for whenever that is. */
    made: booked[0],
  };
}

export type Report = Awaited<ReturnType<typeof getReport>>;
