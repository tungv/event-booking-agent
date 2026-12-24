import "server-only";
import { and, eq } from "drizzle-orm";
import { withScheduler } from "@/db/client";
import { eventSeries, eventSessions, events, stores } from "@/db/schema";
import { bookableUntil, datesUntil } from "@/lib/repeat";
import { today } from "@/lib/time";
import { sessionOn } from "./events";

/**
 * Adds the sessions that series without an end should have by now. Running it
 * twice, or not for a few days, does no harm: it looks at what there is.
 */
export async function extendEndlessSeries({
  now = new Date(),
  eventId: only,
}: {
  now?: Date;
  /** For tests, which share a database: leaves out all other events. */
  eventId?: string;
} = {}) {
  const all = await withScheduler((tx) =>
    tx
      .select({ id: eventSeries.id, eventId: eventSeries.eventId })
      .from(eventSeries)
      .where(only ? eq(eventSeries.eventId, only) : undefined),
  );
  const storeIds = new Set<string>();
  let added = 0;
  let failed = 0;
  // Each on its own, so that one that fails doesn't stop the others.
  for (const { id, eventId } of all) {
    try {
      const result = await extend(id, eventId, now);
      if (result) {
        added += result.added;
        storeIds.add(result.storeId);
      }
    } catch (error) {
      console.error(`Series ${id} wasn't extended.`, error);
      failed++;
    }
  }
  return { added, failed, storeIds: [...storeIds] };
}

function extend(id: string, eventId: string, now: Date) {
  return withScheduler(async (tx) => {
    // Staff who change sessions lock their event as well, so this waits for them
    // and then sees what they did. A cancelled event isn't found.
    const [event] = await tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.id, eventId))
      .for("key share");
    if (!event) return null;
    const [found] = await tx
      .select({ series: eventSeries, timeZone: stores.timezone })
      .from(eventSeries)
      .innerJoin(stores, eq(stores.id, eventSeries.storeId))
      .where(eq(eventSeries.id, id));
    // They may just have ended it.
    if (!found) return null;

    const { series, timeZone } = found;
    const until = bookableUntil(today(timeZone, now));
    const dates = datesUntil(series, until, series.times);
    if (dates.length === 0) return null;
    // Only one of two jobs at the same time gets to do this.
    const counted = await tx
      .update(eventSeries)
      .set({ times: series.times + dates.length })
      .where(and(eq(eventSeries.id, id), eq(eventSeries.times, series.times)))
      .returning({ id: eventSeries.id });
    if (counted.length === 0) return null;

    const sessions = dates
      .map((date, n) => ({
        ...sessionOn(date, series, timeZone),
        storeId: series.storeId,
        eventId,
        seriesId: id,
        seriesIndex: series.times + n + 1,
      }))
      // If this hasn't run for months, some would be in the past by now.
      .filter(({ startsAt }) => startsAt > now);
    if (sessions.length > 0) await tx.insert(eventSessions).values(sessions);
    return { added: sessions.length, storeId: series.storeId };
  });
}
