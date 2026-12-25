/** What the Explore page finds in the events of all stores. */
import { describe, expect, test } from "bun:test";
import type { PublicEvent } from "@/data/events";
import type { PublicStore } from "@/data/stores";
import { findEvents, type StoreEvents, untilOf } from "@/lib/explore";
import { exploreFilter } from "@/lib/validation";

const now = new Date("2027-01-08T12:00:00Z");
const inDays = (days: number) => new Date(+now + days * 24 * 60 * 60_000);

/** An event with a session on each of these days from now. */
function event(title: string, days: number[], priceMinor = 1000): PublicEvent {
  return {
    id: title,
    slug: title,
    title,
    summary: "",
    description: "",
    location: "",
    priceMinor,
    shopifyVariantId: null,
    status: "published",
    media: [],
    hosts: [],
    sessions: days.map((day) => ({
      id: `${title} ${day}`,
      startsAt: inDays(day),
      endsAt: inDays(day + 0.1),
      capacity: 10,
    })),
  };
}

function store(name: string, events: PublicEvent[]): StoreEvents {
  const details = { tagline: "", timezone: "UTC", currency: "AUD" };
  const store: PublicStore = { id: name, slug: name, name, ...details };
  return { store, events };
}

const stores = [
  store("Clay", [
    event("Wheel", [-7, 5, 12]),
    event("Kiln", [40], 0),
    event("Over", [-2]),
  ]),
  store("Supper", [event("Phở", [2]), event("Rooftop", [20], 0)]),
];
const find = (filter: Record<string, string>) =>
  findEvents(stores, exploreFilter.parse(filter), now).map(
    ({ event }) => event.title,
  );

describe("exploring events", () => {
  test("mixes the stores by date, without what's over", () => {
    // The wheel's first session was a week ago. It's the next one that counts.
    expect(find({})).toEqual(["Phở", "Wheel", "Rooftop", "Kiln"]);
  });

  test("what's sold in Shopify isn't free, whatever its own price says", () => {
    const sold = { ...event("Sold", [3], 0), shopifyVariantId: "variant" };
    const found = findEvents(
      [store("Lantern", [sold, event("Open", [4], 0)])],
      exploreFilter.parse({ free: "on" }),
      now,
    );
    expect(found.map(({ event }) => event.title)).toEqual(["Open"]);
  });

  test.each([
    [{ when: "week" }, ["Phở", "Wheel"]],
    [{ when: "month" }, ["Phở", "Wheel", "Rooftop"]],
    [{ free: "on" }, ["Rooftop", "Kiln"]],
    [{ when: "month", free: "on" }, ["Rooftop"]],
    [{ q: "pho" }, ["Phở"]],
    [{ q: "clay" }, ["Wheel", "Kiln"]],
    [{ q: "opera" }, []],
  ] as [Record<string, string>, string[]][])("%j", (filter, titles) => {
    expect(find(filter)).toEqual(titles);
  });

  test("an address that makes no sense shows everything", () => {
    const filter = exploreFilter.parse({
      q: ["a", "b"],
      when: "yesterday",
      free: "maybe",
      others: ["on", "on"],
    });
    expect(filter).toEqual({ q: "", when: "any", free: false, others: false });
  });

  test("any date has no last moment", () => {
    expect(untilOf("any", now)).toBeNull();
    expect(untilOf("week", now)).toEqual(inDays(7));
  });
});
