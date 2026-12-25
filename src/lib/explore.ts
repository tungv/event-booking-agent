import type { PublicEvent } from "@/data/events";
import type { PublicStore } from "@/data/stores";
import { search } from "./search";
import type { ExploreFilter } from "./validation";

export type StoreEvents = { store: PublicStore; events: PublicEvent[] };

const days = { week: 7, month: 30 };

/** The last moment a session can start to be in it. `null` if there isn't one. */
export function untilOf(when: ExploreFilter["when"], now: Date): Date | null {
  if (when === "any") return null;
  return new Date(+now + days[when] * 24 * 60 * 60_000);
}

/**
 * The events that have a session in time, from all of these stores. What's on
 * first comes first, unless they search: then it's the best match.
 */
export function findEvents(
  stores: StoreEvents[],
  { q, when, free }: Pick<ExploreFilter, "q" | "when" | "free">,
  now: Date,
) {
  const until = untilOf(when, now);
  const found = stores
    .flatMap(({ store, events }) =>
      events.map((event) => ({
        store,
        event,
        // The lists are cached, so they can have sessions that started since.
        next: event.sessions.find(({ startsAt }) => startsAt > now)?.startsAt,
      })),
    )
    .filter(({ event, next }) => {
      if (!next || (until && next > until)) return false;
      // What's sold in Shopify has its price there, whatever this one says.
      return !free || (event.priceMinor === 0 && !event.shopifyVariantId);
    })
    .sort((a, b) => Number(a.next) - Number(b.next));
  return search(found, q, ({ store, event }) =>
    [
      event.title,
      event.summary,
      event.description,
      event.location,
      store.name,
      store.tagline,
      ...event.hosts.map((host) => host.name),
    ].join(" "),
  );
}
