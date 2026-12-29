import type { Metadata } from "next";
import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { buttonStyles } from "@/components/button";
import { cardGrid, EventCard } from "@/components/event-card";
import { EventSearch } from "@/components/event-search";
import { SiteHeader } from "@/components/site-header";
import { linkStyles, panelStyles, skeletonStyles } from "@/components/styles";
import { listEventsOfAllStores } from "@/data/explore";
import { listStoresOf } from "@/data/stores";
import { findEvents, untilOf } from "@/lib/explore";
import { getUserId } from "@/lib/session";
import {
  type ExploreFilter,
  exploreFilter,
  exploreTimes,
} from "@/lib/validation";

type Props = PageProps<"/explore">;

export const metadata: Metadata = {
  title: "Explore events",
  description: "What’s coming up, from every store on Doorlist.",
};

export default function ExplorePage({ searchParams }: Props) {
  return (
    <>
      <SiteHeader />
      <main
        id="events"
        className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
            Explore events
          </h1>
          <Link href="/new" className={linkStyles}>
            Create a store
          </Link>
        </div>
        <Suspense fallback={<Loading />}>
          <Explore searchParams={searchParams} />
        </Suspense>
      </main>
    </>
  );
}

function Loading() {
  return (
    <div aria-hidden>
      <div className={twMerge(skeletonStyles, "mt-6 h-10 max-w-xl")} />
      <div className={`mt-20 ${cardGrid}`}>
        {["a", "b", "c"].map((key) => (
          <div
            key={key}
            className={twMerge(skeletonStyles, "h-96 rounded-xl")}
          />
        ))}
      </div>
    </div>
  );
}

const times: Record<ExploreFilter["when"], string> = {
  any: "Any date",
  week: "Next 7 days",
  month: "Next 30 days",
};

/** The address of this page with some of the filter changed. */
function addressOf(filter: ExploreFilter) {
  const params = new URLSearchParams();
  if (filter.q) params.set("q", filter.q);
  if (filter.when !== "any") params.set("when", filter.when);
  if (filter.free) params.set("free", "on");
  if (filter.others) params.set("others", "on");
  return params.size > 0 ? `/explore?${params}` : "/explore";
}

async function Explore({ searchParams }: Pick<Props, "searchParams">) {
  const filter = exploreFilter.parse(await searchParams);
  const [everything, theirs] = await Promise.all([
    listEventsOfAllStores(),
    listStoresTheyRun(),
  ]);
  await io();
  const now = new Date();
  const stores = filter.others
    ? everything.filter(({ store }) => !theirs.has(store.id))
    : everything;
  const found = findEvents(stores, filter, now);
  const until = untilOf(filter.when, now);

  return (
    <>
      <div className="mt-6">
        <EventSearch query={filter.q}>
          {filter.when !== "any" && (
            <input type="hidden" name="when" value={filter.when} />
          )}
          {filter.free && <input type="hidden" name="free" value="on" />}
          {filter.others && <input type="hidden" name="others" value="on" />}
        </EventSearch>
      </div>
      <nav aria-label="Filter" className="mt-4 flex flex-wrap gap-2">
        {exploreTimes.map((when) => (
          <FilterLink
            key={when}
            filter={{ ...filter, when }}
            on={when === filter.when}
          >
            {times[when]}
          </FilterLink>
        ))}
        <span aria-hidden className="mx-1 hidden w-px bg-line sm:block" />
        <FilterLink filter={{ ...filter, free: !filter.free }} on={filter.free}>
          Free
        </FilterLink>
        {theirs.size > 0 && (
          <FilterLink
            filter={{ ...filter, others: !filter.others }}
            on={filter.others}
          >
            Not from my stores
          </FilterLink>
        )}
      </nav>

      <output className="mt-8 block text-sm text-soft">
        {found.length === 1 ? "1 event" : `${found.length} events`}
        {filter.q && ` for “${filter.q}”`}
      </output>
      {found.length === 0 ? (
        <p className={twMerge(panelStyles, "mt-3 p-6 text-soft")}>
          Nothing matches that at the moment.{" "}
          <Link href="/explore" className={linkStyles}>
            See everything that’s on
          </Link>
        </p>
      ) : (
        <ul className={`mt-3 ${cardGrid}`}>
          {found.map(({ event, store }, index) => (
            <li
              key={event.id}
              className="row-span-6 grid grid-rows-subgrid gap-y-0"
            >
              <EventCard
                event={event}
                store={store}
                until={until}
                eager={index < 3}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The ids of the stores where whoever is asking is staff. */
async function listStoresTheyRun(): Promise<Set<string>> {
  const userId = await getUserId();
  const stores = userId ? await listStoresOf(userId) : [];
  return new Set(
    stores.filter(({ role }) => role !== "customer").map(({ id }) => id),
  );
}

function FilterLink({
  filter,
  on,
  children,
}: {
  /** What it leads to. */
  filter: ExploreFilter;
  on: boolean;
  children: string;
}) {
  return (
    <Link
      href={addressOf(filter)}
      aria-current={on ? "true" : undefined}
      scroll={false}
      className={buttonStyles({
        small: true,
        className:
          "aria-[current=true]:border-ink aria-[current=true]:bg-ink aria-[current=true]:text-white",
      })}
    >
      {children}
    </Link>
  );
}
