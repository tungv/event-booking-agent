import Image from "next/image";
import Link from "next/link";
import type { PublicEvent } from "@/data/events";
import type { PublicStore } from "@/data/stores";
import { NextSession } from "./next-session";
import { seatPrice } from "./price";

/** What a seat costs: the store's price, or the list price in Shopify. */
export async function SeatPrice({
  event,
  store,
}: {
  event: PublicEvent;
  store: PublicStore;
}) {
  return (await seatPrice(store, event)).text;
}

/** An event among those of other stores. Goes in an element with `ticket-slot`. */
export function EventCard({
  event,
  store,
  until,
  heading: Heading = "h2",
  eager = false,
}: {
  event: PublicEvent;
  store: PublicStore;
  /** Only shows dates up to this one. */
  until?: Date | null;
  heading?: "h2" | "h3";
  eager?: boolean;
}) {
  const [cover] = event.media;
  return (
    <article className="ticket event-card group relative">
      <div className="ticket-body overflow-hidden">
        <div className="relative aspect-3/2 bg-curtain-wash">
          {cover && (
            <Image
              src={cover.url}
              alt=""
              fill
              sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 20rem"
              className="object-cover"
              loading={eager ? "eager" : "lazy"}
            />
          )}
        </div>
        <div className="event-details p-4 pb-5">
          <p className="text-sm">
            {/* Above the link that covers the whole card. */}
            <Link
              href={`/s/${store.slug}`}
              className="relative z-1 font-medium text-curtain hover:underline"
            >
              {store.name}
            </Link>
          </p>
          <Heading className="mt-1 font-display text-xl leading-snug font-semibold">
            <Link
              href={`/s/${store.slug}/events/${event.slug}`}
              className="after:absolute after:inset-0 group-hover:text-curtain"
            >
              {event.title}
            </Link>
          </Heading>
          <p className="mt-1 text-soft">{event.summary}</p>
          <p className="mt-3 text-sm">
            <span className="font-medium">
              <SeatPrice event={event} store={store} />
            </span>
            {event.location && (
              <span className="text-soft"> · {event.location}</span>
            )}
          </p>
        </div>
      </div>
      <div className="ticket-stub flex items-center p-4">
        <NextSession event={event} store={store} until={until} />
      </div>
    </article>
  );
}

/** A grid for them. Each of its items needs the class `ticket-slot`. */
export const cardGrid = "event-grid grid gap-5 sm:grid-cols-2 lg:grid-cols-3";
