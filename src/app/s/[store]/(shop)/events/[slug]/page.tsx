import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { buttonStyles } from "@/components/button";
import { ActionForm, SubmitButton, TextArea } from "@/components/form";
import { seatPrice } from "@/components/price";
import { SeatsInput } from "@/components/seats-input";
import { SessionPicker } from "@/components/session-picker";
import { Lines } from "@/components/skeleton";
import { panelStyles } from "@/components/styles";
import {
  getPublicEvent,
  listPublishedEvents,
  type PublicEvent,
} from "@/data/events";
import { getStoreBySlug, type PublicStore } from "@/data/stores";
import { getLiveSessions } from "@/lib/live";
import { getUserId } from "@/lib/session";
import { atLeastOne, placeholder } from "@/lib/static-params";
import { bookAction } from "../../actions";

type Props = PageProps<"/s/[store]/events/[slug]">;

export async function generateStaticParams({
  params,
}: {
  params: { store: string };
}) {
  const store = await getStoreBySlug(params.store);
  const events = store ? await listPublishedEvents(store.id) : [];
  return atLeastOne(
    events.map(({ slug }) => ({ slug })),
    { slug: placeholder },
  );
}

async function load(params: Props["params"]) {
  const { store: storeSlug, slug } = await params;
  const store = await getStoreBySlug(storeSlug);
  const event = store && (await getPublicEvent(store.id, slug));
  return store && event ? { store, event } : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await load(params);
  if (!found) return {};
  const { event } = found;
  return {
    title: event.title,
    description: event.summary,
    openGraph: { images: event.media.slice(0, 1).map(({ url }) => url) },
  };
}

export default function EventPage({ params }: Props) {
  return (
    <Suspense fallback={<Lines count={8} />}>
      <EventDetails params={params} />
    </Suspense>
  );
}

async function EventDetails({ params }: Pick<Props, "params">) {
  const found = await load(params);
  if (!found) notFound();
  const { store, event } = found;
  const [cover, ...gallery] = event.media;
  const price = await seatPrice(store, event);

  return (
    <article className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div>
        <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
          {event.title}
        </h1>
        <p className="mt-3 text-lg text-soft">{event.summary}</p>
        {cover && (
          <div className="relative mt-6 aspect-3/2 overflow-hidden rounded-xl">
            <Image
              src={cover.url}
              alt={cover.alt}
              fill
              preload
              sizes="(max-width: 1024px) 100vw, 38rem"
              className="object-cover"
            />
          </div>
        )}
        {gallery.length > 0 && (
          <ul className="mt-3 grid grid-cols-3 gap-3">
            {gallery.map((image) => (
              <li
                key={image.id}
                className="relative aspect-3/2 overflow-hidden rounded-lg"
              >
                <Image
                  src={image.url}
                  alt={image.alt}
                  fill
                  sizes="13rem"
                  className="object-cover"
                />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-8 max-w-prose leading-relaxed whitespace-pre-line">
          {event.description}
        </div>
        {event.hosts.length > 0 && (
          <section aria-labelledby="hosts" className="mt-10">
            <h2 id="hosts" className="font-display text-2xl font-semibold">
              {event.hosts.length === 1 ? "Your host" : "Your hosts"}
            </h2>
            <ul className="mt-4 grid gap-5">
              {event.hosts.map((host) => (
                <li key={host.id} className="max-w-prose">
                  <p className="font-medium">
                    {host.name}
                    {host.title && (
                      <span className="font-normal text-soft">
                        , {host.title}
                      </span>
                    )}
                  </p>
                  <p className="mt-1 text-soft">{host.bio}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <aside className="lg:sticky lg:top-6 lg:self-start" aria-label="Booking">
        <div className={twMerge(panelStyles, "grid gap-5 p-5")}>
          <div>
            <p className="font-display text-2xl font-semibold">
              {price.text}
              {price.perSeat && (
                <span className="font-sans text-sm font-normal text-soft">
                  {" "}
                  per seat
                </span>
              )}
            </p>
            {event.location && (
              <p className="mt-1 text-sm text-soft">{event.location}</p>
            )}
          </div>
          {event.status === "cancelled" ? (
            <p>This event has been cancelled, so it can’t be booked.</p>
          ) : (
            <Suspense fallback={<Lines count={4} />}>
              <BookingForm store={store} event={event} />
            </Suspense>
          )}
        </div>
      </aside>
    </article>
  );
}

async function BookingForm({
  store,
  event,
}: {
  store: PublicStore;
  event: PublicEvent;
}) {
  const [live, userId] = await Promise.all([
    getLiveSessions(store.id),
    getUserId(),
  ]);
  const sessions = live.filter((session) => session.eventId === event.id);
  const most = Math.max(0, ...sessions.map((session) => session.remaining));

  if (sessions.length === 0) {
    return <p>There are no upcoming sessions.</p>;
  }
  if (most === 0) {
    return (
      <p>
        Every session is sold out. Seats come back when someone cancels, so
        check again later.
      </p>
    );
  }
  const path = `/s/${store.slug}/events/${event.slug}`;
  return (
    <ActionForm
      action={bookAction.bind(null, store.slug)}
      className="grid gap-5"
    >
      <SessionPicker sessions={sessions} timeZone={store.timezone} several />
      {userId ? (
        <>
          <SeatsInput max={Math.min(20, most)} />
          <TextArea
            name="note"
            label="Note for the store"
            hint="Allergies, access needs, anything they should know."
            maxLength={500}
            rows={2}
          />
          <SubmitButton pending="Booking…">Book seats</SubmitButton>
          <p className="text-[0.8125rem] text-soft">
            {event.shopifyVariantId
              ? "Your seats are held for 30 minutes while you pay. The total is worked out at checkout, with any discounts."
              : "Your seats are held right away. The store confirms the booking and arranges payment with you."}
          </p>
        </>
      ) : (
        <Link
          href={`/sign-in?redirect_url=${encodeURIComponent(path)}`}
          className={buttonStyles({ variant: "primary" })}
        >
          Sign in to book
        </Link>
      )}
    </ActionForm>
  );
}
