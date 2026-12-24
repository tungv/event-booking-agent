import "server-only";
import { and, asc, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { type Tenant, type Tx, withTenant } from "@/db/client";
import { DomainError } from "@/db/errors";
import {
  bookings,
  type EventStatus,
  eventHosts,
  eventMedia,
  eventSessions,
  events,
} from "@/db/schema";
import { tags } from "@/lib/cache-tags";

type StoreTenant = Tenant & { storeId: string };

const withDetails = {
  media: { orderBy: asc(eventMedia.createdAt) },
  hosts: { with: { host: true } },
  sessions: { orderBy: asc(eventSessions.startsAt) },
} as const;

type EventRow = Awaited<ReturnType<typeof findEvents>>[number];

function findEvents(tx: Tx, storeId: string) {
  return tx.query.events.findMany({
    where: and(eq(events.storeId, storeId), eq(events.status, "published")),
    with: withDetails,
  });
}

// Leaves out seat counts on purpose: these results are cached, and seats are
// always read live through getAvailability.
function toPublicEvent(row: EventRow) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    description: row.description,
    location: row.location,
    priceMinor: row.priceMinor,
    status: row.status,
    media: row.media.map(({ id, url, alt }) => ({ id, url, alt })),
    hosts: row.hosts.map(({ host: { id, name, title, bio } }) => ({
      id,
      name,
      title,
      bio,
    })),
    sessions: row.sessions
      .filter((session) => session.status === "scheduled")
      .map(({ id, startsAt, endsAt, capacity }) => ({
        id,
        startsAt,
        endsAt,
        capacity,
      })),
  };
}

export type PublicEvent = ReturnType<typeof toPublicEvent>;

/** Shared by every visitor of a store. The store id is part of the cache key. */
export async function listPublishedEvents(
  storeId: string,
): Promise<PublicEvent[]> {
  "use cache";
  cacheLife("hours");
  cacheTag(tags.storeEvents(storeId));
  const rows = await withTenant({ storeId, userId: null }, (tx) =>
    findEvents(tx, storeId),
  );
  const now = new Date();
  return rows
    .map(toPublicEvent)
    .filter((event) => event.sessions.some((s) => s.startsAt > now))
    .sort((a, b) => +a.sessions[0].startsAt - +b.sessions[0].startsAt);
}

/** Includes cancelled events, so an old link explains itself. Never drafts. */
export async function getPublicEvent(
  storeId: string,
  slug: string,
): Promise<PublicEvent | null> {
  "use cache";
  cacheLife("hours");
  cacheTag(tags.storeEvents(storeId));
  const row = await withTenant({ storeId, userId: null }, (tx) =>
    tx.query.events.findFirst({
      where: and(
        eq(events.storeId, storeId),
        eq(events.slug, slug),
        ne(events.status, "draft"),
      ),
      with: withDetails,
    }),
  );
  return row ? toPublicEvent(row) : null;
}

export type Availability = {
  sessionId: string;
  eventId: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  remaining: number;
};

/** Sessions that can be booked right now, with live seat counts. Not cached. */
export async function getAvailability(
  tenant: StoreTenant,
): Promise<Availability[]> {
  return withTenant(tenant, (tx) =>
    tx
      .select({
        sessionId: eventSessions.id,
        eventId: eventSessions.eventId,
        startsAt: eventSessions.startsAt,
        endsAt: eventSessions.endsAt,
        capacity: eventSessions.capacity,
        remaining: sql<number>`${eventSessions.capacity} - ${eventSessions.seatsTaken}`,
      })
      .from(eventSessions)
      .innerJoin(events, eq(events.id, eventSessions.eventId))
      .where(
        and(
          eq(eventSessions.storeId, tenant.storeId),
          eq(eventSessions.status, "scheduled"),
          eq(events.status, "published"),
          gt(eventSessions.startsAt, sql`now()`),
        ),
      )
      .orderBy(asc(eventSessions.startsAt)),
  );
}

// ---------------------------------------------------------------------------
// Back office. RLS refuses all of these to anyone who isn't staff.

const notFound = () =>
  new DomainError("NOT_FOUND", "That event doesn't exist in this store.");

export async function listEventsForStaff(tenant: StoreTenant) {
  return withTenant(tenant, (tx) =>
    tx.query.events.findMany({
      where: eq(events.storeId, tenant.storeId),
      with: { sessions: true, hosts: { with: { host: true } } },
      orderBy: desc(events.createdAt),
    }),
  );
}

export async function getEventForStaff(tenant: StoreTenant, eventId: string) {
  return withTenant(tenant, (tx) =>
    tx.query.events.findFirst({
      where: and(eq(events.storeId, tenant.storeId), eq(events.id, eventId)),
      with: withDetails,
    }),
  );
}

export type EventValues = {
  slug: string;
  title: string;
  summary: string;
  description: string;
  location: string;
  priceMinor: number;
  status: Exclude<EventStatus, "cancelled">;
};

async function assignHosts(
  tx: Tx,
  storeId: string,
  eventId: string,
  hostIds: string[],
) {
  await tx.delete(eventHosts).where(eq(eventHosts.eventId, eventId));
  if (hostIds.length > 0) {
    await tx
      .insert(eventHosts)
      .values(hostIds.map((hostId) => ({ storeId, eventId, hostId })));
  }
}

/** With its first sessions, if there are any. Saves everything or nothing. */
export async function createEvent(
  tenant: StoreTenant,
  values: EventValues,
  hostIds: string[],
  sessions: SessionValues[] = [],
): Promise<string> {
  return withTenant(tenant, async (tx) => {
    const [event] = await tx
      .insert(events)
      .values({ ...values, storeId: tenant.storeId })
      .returning({ id: events.id });
    await assignHosts(tx, tenant.storeId, event.id, hostIds);
    if (sessions.length > 0) {
      await tx.insert(eventSessions).values(
        sessions.map((session) => ({
          ...session,
          storeId: tenant.storeId,
          eventId: event.id,
        })),
      );
    }
    return event.id;
  });
}

export async function updateEvent(
  tenant: StoreTenant,
  eventId: string,
  values: EventValues,
  hostIds: string[],
) {
  await withTenant(tenant, async (tx) => {
    const rows = await tx
      .update(events)
      .set({ ...values, updatedAt: new Date() })
      .where(
        and(
          eq(events.storeId, tenant.storeId),
          eq(events.id, eventId),
          ne(events.status, "cancelled"),
        ),
      )
      .returning({ id: events.id });
    if (rows.length === 0) throw notFound();
    await assignHosts(tx, tenant.storeId, eventId, hostIds);
  });
}

/** Returns the media urls, so the caller can delete the files as well. */
export async function deleteEvent(
  tenant: StoreTenant,
  eventId: string,
  { onlyDraft = false } = {},
): Promise<{ title: string; mediaUrls: string[] }> {
  return withTenant(tenant, async (tx) => {
    const media = await tx
      .select({ url: eventMedia.url })
      .from(eventMedia)
      .where(eq(eventMedia.eventId, eventId));
    const thisEvent = and(
      eq(events.storeId, tenant.storeId),
      eq(events.id, eventId),
    );
    // Part of the delete, so an event that's being published right now is safe.
    const [deleted] = await tx
      .delete(events)
      .where(and(thisEvent, onlyDraft ? eq(events.status, "draft") : undefined))
      .returning({ title: events.title });
    if (!deleted) {
      const [other] = await tx
        .select({ status: events.status })
        .from(events)
        .where(thisEvent);
      // Anyone can see a published event, so finding it doesn't mean it's theirs.
      if (!other || !onlyDraft) throw notFound();
      throw new DomainError(
        "NOT_A_DRAFT",
        `That event is ${other.status}, and only drafts can be deleted here.`,
      );
    }
    return { title: deleted.title, mediaUrls: media.map(({ url }) => url) };
  });
}

/** Cancels open bookings for some sessions. Paid ones move to the refund queue. */
async function cancelBookingsOf(tx: Tx, sessionIds: string[], reason: string) {
  if (sessionIds.length === 0) return 0;
  const rows = await tx
    .update(bookings)
    .set({
      status: "cancelled",
      cancelReason: reason,
      paymentStatus: sql`case when ${bookings.paymentStatus} = 'paid'
        then 'refund_requested' else ${bookings.paymentStatus} end`,
      refundReason: sql`case when ${bookings.paymentStatus} = 'paid'
        then ${reason} else ${bookings.refundReason} end`,
    })
    .where(
      and(
        inArray(bookings.sessionId, sessionIds),
        inArray(bookings.status, ["pending", "confirmed"]),
      ),
    )
    .returning({ id: bookings.id });
  return rows.length;
}

export async function cancelEvent(
  tenant: StoreTenant,
  eventId: string,
  reason: string,
): Promise<number> {
  return withTenant(tenant, async (tx) => {
    // First, so that new bookings are refused from here on.
    const rows = await tx
      .update(events)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(and(eq(events.storeId, tenant.storeId), eq(events.id, eventId)))
      .returning({ id: events.id });
    if (rows.length === 0) throw notFound();
    const sessions = await tx
      .select({ id: eventSessions.id })
      .from(eventSessions)
      .where(eq(eventSessions.eventId, eventId));
    return cancelBookingsOf(
      tx,
      sessions.map(({ id }) => id),
      reason,
    );
  });
}

type SessionValues = { startsAt: Date; endsAt: Date; capacity: number };

export async function addSession(
  tenant: StoreTenant,
  eventId: string,
  values: SessionValues,
) {
  await withTenant(tenant, (tx) =>
    tx
      .insert(eventSessions)
      .values({ ...values, storeId: tenant.storeId, eventId }),
  );
}

export async function updateSession(
  tenant: StoreTenant,
  sessionId: string,
  values: SessionValues,
) {
  const rows = await withTenant(tenant, (tx) =>
    tx
      .update(eventSessions)
      .set(values)
      .where(
        and(
          eq(eventSessions.storeId, tenant.storeId),
          eq(eventSessions.id, sessionId),
        ),
      )
      .returning({ id: eventSessions.id }),
  );
  if (rows.length === 0) throw notFound();
}

export async function cancelSession(
  tenant: StoreTenant,
  sessionId: string,
  reason: string,
): Promise<number> {
  return withTenant(tenant, async (tx) => {
    const rows = await tx
      .update(eventSessions)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(eventSessions.storeId, tenant.storeId),
          eq(eventSessions.id, sessionId),
        ),
      )
      .returning({ id: eventSessions.id });
    if (rows.length === 0) throw notFound();
    return cancelBookingsOf(tx, [sessionId], reason);
  });
}

export async function addMedia(
  tenant: StoreTenant,
  eventId: string,
  files: { url: string; alt: string }[],
) {
  await withTenant(tenant, (tx) =>
    tx
      .insert(eventMedia)
      .values(files.map((f) => ({ ...f, storeId: tenant.storeId, eventId }))),
  );
}

export async function deleteMedia(
  tenant: StoreTenant,
  mediaId: string,
): Promise<string> {
  const [row] = await withTenant(tenant, (tx) =>
    tx
      .delete(eventMedia)
      .where(
        and(eq(eventMedia.storeId, tenant.storeId), eq(eventMedia.id, mediaId)),
      )
      .returning({ url: eventMedia.url }),
  );
  if (!row) throw new DomainError("NOT_FOUND", "That image doesn't exist.");
  return row.url;
}
