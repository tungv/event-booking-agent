import { staffSearch } from "./staff-search";
import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { type Tenant, type Tx, withTenant } from "@/db/client";
import { DomainError } from "@/db/errors";
import {
  bookings,
  type EventStatus,
  eventHosts,
  eventMedia,
  eventSeries,
  eventSessions,
  events,
  hosts,
  stores,
} from "@/db/schema";
import { tags } from "@/lib/cache-tags";
import { formatDate, seats } from "@/lib/format";
import {
  bookableUntil,
  continueDates,
  dateAt,
  datesUntil,
  mostDates,
  type Rule,
  repeatDates,
} from "@/lib/repeat";
import { pageOffset, type StaffListView } from "@/lib/staff-list";
import { fromLocalInput, today } from "@/lib/time";
import { renewCheckouts } from "./payments";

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
    /** Set if it's sold in Shopify, and then `priceMinor` means nothing. */
    shopifyVariantId: row.shopifyVariantId,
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
  /** The same for sessions of one series. */
  seriesId: string | null;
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
        // Seats that weren't paid for in time are free. Booking them releases them.
        remaining: sql<number>`${eventSessions.capacity} - ${eventSessions.seatsTaken}
          + coalesce(lapsed.seats, 0)`,
        seriesId: eventSessions.seriesId,
      })
      .from(eventSessions)
      .innerJoin(events, eq(events.id, eventSessions.eventId))
      .leftJoin(
        sql`app.lapsed_seats() as lapsed`,
        sql`lapsed.session_id = ${eventSessions.id}`,
      )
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

export type StaffEventView = StaffListView<
  "created" | "title" | "booked" | "status",
  EventStatus
>;

export function listStaffEventRows(tenant: StoreTenant, view: StaffEventView) {
  return withTenant(tenant, (tx) => {
    // Aggregate hosts separately so two hosts never double the seat counts.
    const names = tx
      .select({
        eventId: eventHosts.eventId,
        names:
          sql<string>`string_agg(${hosts.name}, ', ' order by ${hosts.name})`.as(
            "names",
          ),
      })
      .from(eventHosts)
      .innerJoin(hosts, eq(hosts.id, eventHosts.hostId))
      .where(eq(eventHosts.storeId, tenant.storeId))
      .groupBy(eventHosts.eventId)
      .as("host_names");
    const booked = sql`coalesce(sum(${eventSessions.seatsTaken}), 0)`.mapWith(
      Number,
    );
    const search = staffSearch(view.q, [events.title, names.names]);
    const order = view.direction === "ascending" ? asc : desc;
    const columns = {
      created: events.createdAt,
      title: sql`lower(${events.title})`,
      booked,
      status: sql`${events.status}::text`,
    };
    return tx
      .select({
        matchCount: sql`count(*) over ()`.mapWith(Number),
        id: events.id,
        title: events.title,
        status: events.status,
        createdAt: events.createdAt,
        priceMinor: events.priceMinor,
        shopifyVariantId: events.shopifyVariantId,
        hosts: names.names,
        booked,
        sessions: count(eventSessions.id),
        capacity: sql`coalesce(sum(${eventSessions.capacity}), 0)`.mapWith(
          Number,
        ),
      })
      .from(events)
      .leftJoin(names, eq(names.eventId, events.id))
      .leftJoin(
        eventSessions,
        and(
          eq(eventSessions.eventId, events.id),
          eq(eventSessions.status, "scheduled"),
        ),
      )
      .where(
        and(
          eq(events.storeId, tenant.storeId),
          view.filter ? eq(events.status, view.filter) : undefined,
          search.where,
        ),
      )
      .groupBy(events.id, names.names)
      .orderBy(
        ...search.priority,
        order(columns[view.column]),
        desc(events.createdAt),
        asc(events.id),
      )
      .limit(view.size)
      .offset(pageOffset(view));
  });
}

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
      with: {
        ...withDetails,
        sessions: { ...withDetails.sessions, with: { series: true } },
      },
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

export type SessionValues = { startsAt: Date; endsAt: Date; capacity: number };

/** What the sessions of a series have in common, besides the day they're on. */
type Slot = { startTime: string; minutes: number; capacity: number };

/**
 * `startTime` is like "19:00", and `times` is how many sessions it makes. With null
 * it has no end: it gets the ones that can be booked by now, and more every day.
 */
export type SeriesValues = Rule & Slot & { times: number | null };

/** Dates and times are where the store is, so clock changes don't move them. */
export function sessionOn(
  date: string,
  slot: Slot,
  timeZone: string,
): SessionValues {
  const startsAt = fromLocalInput(`${date}T${slot.startTime}`, timeZone);
  const endsAt = new Date(startsAt.getTime() + slot.minutes * 60_000);
  return { startsAt, endsAt, capacity: slot.capacity };
}

const isAlike = (a: SessionValues, b: SessionValues) =>
  +a.startsAt === +b.startsAt &&
  +a.endsAt === +b.endsAt &&
  a.capacity === b.capacity;

async function timeZoneOf(tx: Tx, storeId: string) {
  const [store] = await tx
    .select({ timeZone: stores.timezone })
    .from(stores)
    .where(eq(stores.id, storeId));
  return store.timeZone;
}

function requireDates(dates: string[], count: number) {
  if (dates.length < count)
    throw new DomainError(
      "SERIES_TOO_LONG",
      "Choose dates before the year 10000.",
    );
}

/** One session, or a series and all of its sessions. Returns how many. */
async function insertSessions(
  tx: Tx,
  storeId: string,
  eventId: string,
  values: SessionValues | SeriesValues,
): Promise<number> {
  const ids = { storeId, eventId };
  if (!("repeat" in values)) {
    await tx.insert(eventSessions).values({ ...ids, ...values });
    return 1;
  }
  const timeZone = await timeZoneOf(tx, storeId);
  const { firstDate, repeat, times, weekdays } = values;
  let dates = repeatDates(firstDate, repeat, times ?? 1, weekdays);
  requireDates(dates, times ?? 1);
  if (times === null) {
    const soon = datesUntil(values, bookableUntil(today(timeZone)));
    // It can start later than that. Then its first date is there already.
    if (soon.length > 0) dates = soon;
  }
  const [series] = await tx
    .insert(eventSeries)
    .values({
      ...ids,
      ...values,
      times: dates.length,
      endless: times === null,
    })
    .returning({ id: eventSeries.id });
  await tx.insert(eventSessions).values(
    dates.map((date, n) => ({
      ...ids,
      ...sessionOn(date, values, timeZone),
      seriesId: series.id,
      seriesIndex: n + 1,
    })),
  );
  return dates.length;
}

/** With its first sessions and series, if there are any. Saves everything or nothing. */
export async function createEvent(
  tenant: StoreTenant,
  values: EventValues,
  hostIds: string[],
  sessions: (SessionValues | SeriesValues)[] = [],
): Promise<string> {
  return withTenant(tenant, async (tx) => {
    const [event] = await tx
      .insert(events)
      .values({ ...values, storeId: tenant.storeId })
      .returning({ id: events.id });
    await assignHosts(tx, tenant.storeId, event.id, hostIds);
    for (const values of sessions) {
      await insertSessions(tx, tenant.storeId, event.id, values);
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
  approved?: { title: string; slug: string; status: EventStatus },
): Promise<string[]> {
  return withTenant(tenant, async (tx) => {
    const media = await tx
      .select({ url: eventMedia.url })
      .from(eventMedia)
      .where(eq(eventMedia.eventId, eventId));
    const [deleted] = await tx
      .delete(events)
      .where(and(eq(events.storeId, tenant.storeId), eq(events.id, eventId)))
      .returning({
        title: events.title,
        slug: events.slug,
        status: events.status,
      });
    if (!deleted) throw notFound();
    if (
      approved &&
      (deleted.title !== approved.title ||
        deleted.slug !== approved.slug ||
        deleted.status !== approved.status)
    )
      throw new DomainError(
        "CHANGED",
        "The event changed. Nothing was deleted. Check the event again.",
      );
    return media.map(({ url }) => url);
  });
}

const isOpen = inArray(bookings.status, ["pending", "confirmed"]);

/** Cancels open bookings for some sessions. Paid ones move to the refund queue. */
async function cancelBookingsOf(tx: Tx, sessionIds: string[], reason: string) {
  if (sessionIds.length === 0) return [];
  return tx
    .update(bookings)
    .set({
      status: "cancelled",
      cancelReason: reason,
      paymentStatus: sql`case when ${bookings.paymentStatus} = 'paid'
        then 'refund_requested' else ${bookings.paymentStatus} end`,
      refundReason: sql`case when ${bookings.paymentStatus} = 'paid'
        then ${reason} else ${bookings.refundReason} end`,
    })
    .where(and(inArray(bookings.sessionId, sessionIds), isOpen))
    .returning({
      paymentId: bookings.paymentId,
      paymentStatus: bookings.paymentStatus,
    });
}

export async function cancelEvent(
  tenant: StoreTenant,
  eventId: string,
  reason: string,
): Promise<number> {
  const closed = await withTenant(tenant, async (tx) => {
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
  if (!tenant.rehearse) await renewCheckouts(tenant.storeId, closed);
  return closed.length;
}

export async function addAppointments(
  tenant: StoreTenant,
  eventId: string,
  first: SessionValues,
  slots: number,
) {
  return withTenant(tenant, async (tx) => {
    const [event] = await tx
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.storeId, tenant.storeId),
          eq(events.id, eventId),
          ne(events.status, "cancelled"),
        ),
      )
      .for("update");
    if (!event) throw notFound();
    const start = +first.startsAt;
    const duration = +first.endsAt - start;
    const conflict = await tx.query.eventSessions.findFirst({
      where: and(
        eq(eventSessions.eventId, eventId),
        eq(eventSessions.status, "scheduled"),
        lt(eventSessions.startsAt, new Date(start + duration * slots)),
        gt(eventSessions.endsAt, first.startsAt),
      ),
    });
    if (conflict)
      throw new DomainError(
        "SLOT_CONFLICT",
        "These appointments overlap an existing session. Choose another time.",
      );
    await tx.insert(eventSessions).values(
      Array.from({ length: slots }, (_, i) => ({
        storeId: tenant.storeId,
        eventId,
        capacity: 1,
        startsAt: new Date(start + i * duration),
        endsAt: new Date(start + (i + 1) * duration),
      })),
    );
  });
}

export async function addSessions(
  tenant: StoreTenant,
  eventId: string,
  values: SessionValues | SeriesValues,
): Promise<number> {
  return withTenant(tenant, (tx) =>
    insertSessions(tx, tenant.storeId, eventId, values),
  );
}

/**
 * A session, once nobody else is changing the ones of its event. Until this is
 * done, nobody can. New bookings wait too: they lock the event before a session,
 * so whoever changes several sessions has to do the same.
 */
async function takeSession(tx: Tx, tenant: StoreTenant, sessionId: string) {
  const find = () =>
    tx.query.eventSessions.findFirst({
      where: and(
        eq(eventSessions.storeId, tenant.storeId),
        eq(eventSessions.id, sessionId),
      ),
      with: { series: true },
    });
  const found = await find();
  if (!found) throw notFound();
  await tx
    .select({ id: events.id })
    .from(events)
    .where(eq(events.id, found.eventId))
    .for("update");
  // Someone could have changed it while this waited.
  return (await find()) ?? found;
}

/** Sessions that are as their series says, and change along with it. */
const isFollowing = and(
  eq(eventSessions.status, "scheduled"),
  eq(eventSessions.detached, false),
);

/**
 * Changes one session. If it's in a series, it's detached from then on, unless
 * this puts it back where the series has it.
 */
export async function updateSession(
  tenant: StoreTenant,
  sessionId: string,
  values: SessionValues,
) {
  await withTenant(tenant, async (tx) => {
    const session = await takeSession(tx, tenant, sessionId);
    const { series, seriesIndex } = session;
    let { detached } = session;
    if (series && seriesIndex && !isAlike(values, session)) {
      const timeZone = await timeZoneOf(tx, tenant.storeId);
      const usual = sessionOn(dateAt(series, seriesIndex), series, timeZone);
      detached = !isAlike(values, usual);
    }
    const rows = await tx
      .update(eventSessions)
      .set({ ...values, detached })
      .where(eq(eventSessions.id, session.id))
      .returning({ id: eventSessions.id });
    if (rows.length === 0) throw notFound();
  });
}

/**
 * Changes a session and the later ones in its series. `firstDate` is the new date
 * of this one, and `times` counts from it. `planned` is how many there were from
 * here on when they decided this, and more than that adds the others. Without an
 * end, it adds the ones that can be booked by now.
 *
 * Bookings belong to a session, so they move along with it. Sessions that were
 * cancelled or detached stay as they are, and keep their place in the series.
 *
 * What came before this session stays as it was. If one series can't describe both
 * any more, that one ends before this session, and the rest get a series of their own.
 */
export async function updateSeries(
  tenant: StoreTenant,
  sessionId: string,
  { planned, times, ...values }: SeriesValues & { planned: number },
): Promise<{ saved: number; added: number; movedBookings: number }> {
  return withTenant(tenant, async (tx) => {
    const session = await takeSession(tx, tenant, sessionId);
    const { series, seriesIndex: index, eventId } = session;
    // Only staff can read the series.
    if (!series || !index) throw notFound();
    if (
      session.detached ||
      session.status !== "scheduled" ||
      session.startsAt <= new Date() ||
      // Otherwise what someone else took out would come back as new sessions.
      planned !== series.times - index + 1
    ) {
      throw new DomainError(
        "SERIES_CHANGED",
        "This series has changed since you opened it. Reload the page to see how it is now.",
      );
    }
    if (times !== null && times < planned) {
      throw new DomainError(
        "SERIES_TOO_SHORT",
        `There are ${planned} sessions from this one on. Cancel the ones you don't want.`,
      );
    }
    if (times !== null && times > Math.max(planned, mostDates)) {
      throw new DomainError(
        "SERIES_TOO_LONG",
        `A series can go on for at most ${mostDates} sessions at a time.`,
      );
    }

    const timeZone = await timeZoneOf(tx, tenant.storeId);
    const { same, dates: all } = continueDates(
      series,
      index,
      values,
      times ?? planned + mostDates,
    );
    requireDates(all, times ?? planned);
    const until = bookableUntil(today(timeZone));
    const dates =
      times === null
        ? all.filter((date, n) => n < planned || date <= until)
        : all;
    const wanted = dates.map((date) => sessionOn(date, values, timeZone));
    const following = await tx
      .select()
      .from(eventSessions)
      .where(
        and(
          eq(eventSessions.seriesId, series.id),
          gte(eventSessions.seriesIndex, index),
          isFollowing,
        ),
      )
      .orderBy(asc(eventSessions.seriesIndex));
    const full = following.find((s) => s.seatsTaken > values.capacity);
    if (full) {
      throw new DomainError(
        "event_sessions_not_oversold",
        `${formatDate(full.startsAt, timeZone)}: ${seats(full.seatsTaken)} booked, so it can't have only ${values.capacity}.`,
      );
    }

    // The upcoming ones before this, which would no longer be as the series says.
    const [before] = await tx
      .select({ count: count() })
      .from(eventSessions)
      .where(
        and(
          eq(eventSessions.seriesId, series.id),
          lt(eventSessions.seriesIndex, index),
          gt(eventSessions.startsAt, sql`now()`),
          isFollowing,
        ),
      );
    const usual = sessionOn(dates[0], series, timeZone);
    const splits =
      index > 1 && (!same || (before.count > 0 && !isAlike(usual, wanted[0])));

    // With the same rule, a session keeps its place, and dates still count from
    // the first one. With another, this session is the first.
    const offset = same ? index - 1 : 0;
    const plan = {
      ...values,
      firstDate: same ? series.firstDate : values.firstDate,
      times: offset + dates.length,
      endless: times === null,
    };
    let seriesId = series.id;
    const ids = { storeId: tenant.storeId, eventId };
    if (splits) {
      [{ id: seriesId }] = await tx
        .insert(eventSeries)
        .values({ ...ids, ...plan })
        .returning({ id: eventSeries.id });
      await tx
        .update(eventSessions)
        .set({
          seriesId,
          seriesIndex: sql`${eventSessions.seriesIndex} - ${index - 1 - offset}`,
        })
        .where(
          and(
            eq(eventSessions.seriesId, series.id),
            gte(eventSessions.seriesIndex, index),
          ),
        );
      await tx
        .update(eventSeries)
        .set({ times: index - 1, endless: false })
        .where(eq(eventSeries.id, series.id));
    } else {
      await tx
        .update(eventSeries)
        .set(plan)
        .where(eq(eventSeries.id, series.id));
    }

    const moved: string[] = [];
    for (const { id, seriesIndex, ...old } of following) {
      const to = wanted[(seriesIndex ?? 0) - index];
      if (isAlike(old, to)) continue;
      await tx.update(eventSessions).set(to).where(eq(eventSessions.id, id));
      if (+old.startsAt !== +to.startsAt) moved.push(id);
    }
    const added = wanted.slice(planned).map((session, n) => ({
      ...ids,
      ...session,
      seriesId,
      seriesIndex: offset + planned + n + 1,
    }));
    if (added.length > 0) await tx.insert(eventSessions).values(added);

    const [open] = await tx
      .select({ count: count() })
      .from(bookings)
      .where(and(inArray(bookings.sessionId, moved), isOpen));
    return {
      saved: following.length,
      added: added.length,
      movedBookings: open.count,
    };
  });
}

/**
 * With `later`, also cancels the sessions after it in the same series, and ends
 * the series if it had no end. Detached ones stay, because they're no longer part
 * of what repeats.
 */
export async function cancelSession(
  tenant: StoreTenant,
  sessionId: string,
  { reason, later }: { reason: string; later: boolean },
  approved?: { session: SessionValues; bookings: number },
): Promise<{ sessions: number; bookings: number }> {
  const { sessions, closed } = await withTenant(tenant, async (tx) => {
    const session = await takeSession(tx, tenant, sessionId);
    const { seriesId, seriesIndex, detached } = session;
    const one = eq(eventSessions.id, session.id);
    const ends = later && seriesId && seriesIndex && !detached;
    const rows = await tx
      .update(eventSessions)
      .set({ status: "cancelled" })
      .where(
        ends
          ? or(
              one,
              and(
                eq(eventSessions.seriesId, seriesId),
                gt(eventSessions.seriesIndex, seriesIndex),
                isFollowing,
              ),
            )
          : one,
      )
      .returning({ id: eventSessions.id });
    if (rows.length === 0) throw notFound();
    if (ends) {
      // Or the daily job would add them again.
      await tx
        .update(eventSeries)
        .set({ endless: false })
        .where(eq(eventSeries.id, seriesId));
    }
    const ids = rows.map(({ id }) => id);
    const closed = await cancelBookingsOf(tx, ids, reason);
    // A booking can land between the card recheck and taking the event lock.
    // Throw inside the transaction so the entire cancellation rolls back.
    if (
      approved &&
      (session.status !== "scheduled" ||
        !isAlike(approved.session, session) ||
        approved.bookings !== closed.length)
    ) {
      throw new DomainError(
        "CARD_OUTDATED",
        "The session or its bookings changed. Nothing was cancelled. Show a fresh card.",
      );
    }
    return { sessions: ids.length, closed };
  });
  if (!tenant.rehearse) await renewCheckouts(tenant.storeId, closed);
  return { sessions, bookings: closed.length };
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
