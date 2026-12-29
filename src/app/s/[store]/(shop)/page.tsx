import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { SeatPrice } from "@/components/event-card";
import { NextSession } from "@/components/next-session";
import { Blocks } from "@/components/skeleton";
import { panelStyles } from "@/components/styles";
import { ticketBody, ticketStub, ticketStyles } from "@/components/ticket";
import { listPublishedEvents, type PublicEvent } from "@/data/events";
import { getStoreBySlug, type PublicStore } from "@/data/stores";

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
        <p className={twMerge(panelStyles, "mt-8 p-6 text-soft")}>
          Nothing is scheduled at the moment. New events show up here as soon as
          the store publishes them.
        </p>
      ) : (
        <ul className="mt-8 grid gap-5">
          {events.map((event, index) => (
            <li key={event.id} className="@container">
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
    <article className={`${ticketStyles} group relative`}>
      <div className={`${ticketBody} flex overflow-hidden`}>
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
      <div className={`${ticketStub} flex items-center p-4 sm:p-5`}>
        <NextSession event={event} store={store} />
      </div>
    </article>
  );
}
