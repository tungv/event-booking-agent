import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { cardGrid, EventCard } from "@/components/event-card";
import { EventSearch } from "@/components/event-search";
import { LegalLinks } from "@/components/legal";
import { SiteHeader } from "@/components/site-header";
import { listEventsOfAllStores } from "@/data/explore";
import { listStores, listStoresOf } from "@/data/stores";
import { findEvents } from "@/lib/explore";
import { getUserId } from "@/lib/session";

import { Hero } from "./hero";
import "./home.css";

export default function Home() {
  return (
    <div id="top" className="home">
      <Hero>
        <SiteHeader />
      </Hero>
      <main className="mx-auto grid max-w-5xl gap-12 px-4 pt-10 sm:px-6">
        <Suspense>
          <YourStores />
        </Suspense>

        <section aria-labelledby="soon">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6">
            <h2 id="soon" className="font-display text-2xl font-semibold">
              Coming up
            </h2>
            <Link href="/explore" className="link text-sm">
              Explore all events
            </Link>
          </div>
          <div className="mt-4">
            <EventSearch />
          </div>
          <Suspense
            fallback={<div className="skeleton mt-4 h-96 rounded-xl" />}
          >
            <ComingUp />
          </Suspense>
        </section>

        <section aria-labelledby="stores">
          <h2 id="stores" className="font-display text-2xl font-semibold">
            Stores
          </h2>
          <Stores />
        </section>
      </main>
      <LegalLinks />
    </div>
  );
}

async function ComingUp() {
  const stores = await listEventsOfAllStores();
  await io();
  const everything = { q: "", when: "any", free: false } as const;
  const found = findEvents(stores, everything, new Date()).slice(0, 3);
  if (found.length === 0) {
    return (
      <p className="mt-4 text-soft">
        Nothing is scheduled at the moment. Have a look at the stores.
      </p>
    );
  }
  return (
    <ul className={`mt-4 ${cardGrid}`}>
      {found.map(({ event, store }) => (
        <li key={event.id} className="ticket-slot">
          <EventCard event={event} store={store} heading="h3" />
        </li>
      ))}
    </ul>
  );
}

async function Stores() {
  const stores = await listStores();
  if (stores.length === 0) {
    return <p className="mt-4 text-soft">No stores yet. Open the first one.</p>;
  }
  return (
    <ul className="mt-4 grid gap-4 sm:grid-cols-2">
      {stores.map((store) => (
        <li key={store.id}>
          <Link
            href={`/s/${store.slug}`}
            className="panel block h-full p-5 hover:border-curtain"
          >
            <span className="font-display text-lg font-semibold">
              {store.name}
            </span>
            <span className="mt-1 block text-soft">{store.tagline}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function YourStores() {
  const userId = await getUserId();
  if (!userId) return null;
  const stores = await listStoresOf(userId);
  if (stores.length === 0) return null;
  return (
    <section aria-labelledby="yours">
      <h2 id="yours" className="font-display text-2xl font-semibold">
        Your accounts
      </h2>
      <ul className="panel mt-4 divide-y divide-line">
        {stores.map((store) => (
          <li
            key={store.id}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3"
          >
            <span className="mr-auto font-medium">{store.name}</span>
            {store.role !== "customer" && (
              <Link className="link text-sm" href={`/s/${store.slug}/admin`}>
                Back office
              </Link>
            )}
            <Link className="link text-sm" href={`/s/${store.slug}/bookings`}>
              My bookings
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
