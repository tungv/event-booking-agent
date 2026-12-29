import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { cardGrid, EventCard } from "@/components/event-card";
import { EventSearch } from "@/components/event-search";
import { LegalLinks } from "@/components/legal";
import { SiteHeader } from "@/components/site-header";
import { linkStyles, panelStyles, skeletonStyles } from "@/components/styles";
import { listEventsOfAllStores } from "@/data/explore";
import { listStores, listStoresOf } from "@/data/stores";
import { findEvents } from "@/lib/explore";
import { getUserId } from "@/lib/session";

import { Hero } from "./hero";
import { Landing } from "./landing";

export default function Home() {
  return (
    <Landing>
      <Hero>
        <SiteHeader landing />
      </Hero>
      <main className="mx-auto mt-8 grid max-w-5xl gap-12 px-4 pt-10 sm:px-6">
        <Suspense>
          <YourStores />
        </Suspense>

        <section aria-labelledby="soon">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6">
            <h2
              id="soon"
              className="font-editorial text-[2rem] font-normal tracking-[-0.045em]"
            >
              Coming up
            </h2>
            <Link href="/explore" className={twMerge(linkStyles, "text-sm")}>
              Explore all events
            </Link>
          </div>
          <div className="mt-4">
            <EventSearch />
          </div>
          <Suspense
            fallback={
              <div
                className={twMerge(skeletonStyles, "mt-4 h-96 rounded-xl")}
              />
            }
          >
            <ComingUp />
          </Suspense>
        </section>

        <section
          aria-labelledby="stores"
          className="min-h-[calc(100dvh-var(--bar))]"
        >
          <h2
            id="stores"
            className="font-editorial text-[2rem] font-normal tracking-[-0.045em]"
          >
            Stores
          </h2>
          <Stores />
        </section>
      </main>
      <LegalLinks />
    </Landing>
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
        <li
          key={event.id}
          className="row-span-6 grid grid-rows-subgrid gap-y-0"
        >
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
            className={twMerge(
              panelStyles,
              "block h-full p-5 hover:border-curtain",
            )}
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
      <h2
        id="yours"
        className="font-editorial text-[2rem] font-normal tracking-[-0.045em]"
      >
        Your accounts
      </h2>
      <ul className={twMerge(panelStyles, "mt-4 divide-y divide-line")}>
        {stores.map((store) => (
          <li
            key={store.id}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3"
          >
            <span className="mr-auto font-medium">{store.name}</span>
            {store.role !== "customer" && (
              <Link
                className={twMerge(linkStyles, "text-sm")}
                href={`/s/${store.slug}/admin`}
              >
                Back office
              </Link>
            )}
            <Link
              className={twMerge(linkStyles, "text-sm")}
              href={`/s/${store.slug}/bookings`}
            >
              My bookings
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
