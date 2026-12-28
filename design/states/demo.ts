import { toMajor } from "@/lib/format";
import { demo, guests } from "../../scripts/demo-stores";
import type { State } from "../state";

/** What `bun run db:seed` creates, plus some bookings to manage. */
const state: State = {
  sampleTraces: true,
  stores: demo.map(({ store, hosts, events }) => ({
    ...store,
    currency: store.currency as "AUD",
    hosts,
    people: {
      owner: { role: "owner" },
      staff: { role: "staff" },
      customer: {},
      linh: guests[0],
      daniel: guests[1],
      priya: guests[2],
    },
    events: events.map((event, e) => ({
      title: event.title,
      summary: event.summary,
      description: event.description,
      location: event.location,
      price: toMajor(event.priceMinor, store.currency),
      images: [event.poster],
      hosts: event.hosts,
      sessions: event.sessions.map(([days, time], s) => ({
        starts: `+${days}d ${time}`,
        minutes: event.minutes,
        capacity: event.capacity,
        bookings:
          s === 0
            ? event.booked.map((seats, b) => ({
                by: ["linh", "daniel", "priya"][b],
                seats,
                status:
                  b < event.booked.length - 1
                    ? ("confirmed" as const)
                    : ("pending" as const),
              }))
            : // One each of what customers have most often.
              s === 1
              ? [
                  (
                    [
                      { status: "confirmed", payment: "paid" },
                      { status: "pending", note: "One of us is vegetarian." },
                      { status: "cancelled", cancelReason: "Can’t make it" },
                    ] as const
                  )[e % 3],
                ]
              : [],
      })),
    })),
  })),
};

export default state;
