import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { seatPrice } from "@/components/price";
import { Blocks } from "@/components/skeleton";
import { SeatsLeft } from "@/components/status";
import { listPublishedEvents, type PublicEvent } from "@/data/events";
import { getStoreBySlug, type PublicStore } from "@/data/stores";
import { dateParts, formatTime } from "@/lib/format";
import { getLiveSessions } from "@/lib/live";

export default function StorePage({ params }: PageProps<"/s/[store]">) {
  return (
    <Suspense fallback={<Blocks count={4} height="h-36" />}>
      <Events params={params} />
    </Suspense>
  );
}

// Cached and prerendered. Only the ticket stubs are read per request.
async function Events({ params }: Pick<PageProps<"/s/[store]">, "params">) {
  const store = await getStoreBySlug((await params).store);
  if (!store) notFound();
  const events = await listPublishedEvents(store.id);
  return (
    <>
      <h1 className="font-display text-4xl font-bold tracking-tight">
        What’s on
      </h1>
      <p className="mt-2 max-w-prose text-lg text-soft">{store.tagline}</p>
      {events.length === 0 ? (
        <p className="panel mt-8 p-6 text-soft">
          Nothing is scheduled at the moment. New events show up here as soon as
          the store publishes them.
        </p>
      ) : (
        <ul className="mt-8 grid gap-5">
          {events.map((event, index) => (
            <li key={event.id}>
              <EventTicket event={event} store={store} eager={index < 2} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function EventTicket({
  event,
  store,
  eager,
}: {
  event: PublicEvent;
  store: PublicStore;
  eager: boolean;
}) {
  const [cover] = event.media;
  return (
    <article className="ticket group relative">
      <div className="ticket-body flex overflow-hidden">
        {cover && (
          <div className="relative w-28 shrink-0 sm:w-48">
            <Image
              src={cover.url}
              alt=""
              fill
              sizes="(max-width: 640px) 7rem, 12rem"
              className="object-cover"
              loading={eager ? "eager" : "lazy"}
            />
          </div>
        )}
        <div className="min-w-0 p-4 sm:p-5">
          <h2 className="font-display text-xl font-semibold sm:text-2xl">
            <Link
              href={`/s/${store.slug}/events/${event.slug}`}
              prefetch={true}
              className="after:absolute after:inset-0 group-hover:text-curtain"
            >
              {event.title}
            </Link>
          </h2>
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
      <div className="ticket-stub flex items-center p-4 sm:p-5">
        <Suspense fallback={<StubFallback />}>
          <LiveStub event={event} store={store} />
        </Suspense>
      </div>
    </article>
  );
}

// Cached too, so it's prerendered with the rest.
async function SeatPrice({
  event,
  store,
}: {
  event: PublicEvent;
  store: PublicStore;
}) {
  return (await seatPrice(store, event)).text;
}

function StubFallback() {
  return (
    <div aria-hidden className="grid w-full gap-2">
      <div className="skeleton h-9 w-20" />
      <div className="skeleton h-4 w-24" />
    </div>
  );
}

async function LiveStub({
  event,
  store,
}: {
  event: PublicEvent;
  store: PublicStore;
}) {
  const sessions = (await getLiveSessions(store.id)).filter(
    (session) => session.eventId === event.id,
  );
  // The next session someone can still get into, or else the next one at all.
  const next = sessions.find((s) => s.remaining > 0) ?? sessions[0];
  if (!next) return <p className="text-sm text-soft">No upcoming dates</p>;
  const date = dateParts(next.startsAt, store.timezone);
  return (
    <div className="flex w-full items-center justify-between gap-3 text-sm sm:grid sm:justify-start">
      <p>
        <span className="block font-display text-3xl leading-none font-bold tabular-nums">
          {date.day} <span className="text-lg">{date.month}</span>
        </span>
        <span className="mt-1 block text-soft">
          {date.weekday}, {formatTime(next.startsAt, store.timezone)}
        </span>
        {sessions.length > 1 && (
          <span className="block text-soft">
            and {sessions.length - 1} more{" "}
            {sessions.length === 2 ? "date" : "dates"}
          </span>
        )}
      </p>
      <p>
        <SeatsLeft remaining={next.remaining} capacity={next.capacity} />
      </p>
    </div>
  );
}
