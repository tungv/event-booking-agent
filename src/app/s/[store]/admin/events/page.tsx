import Link from "next/link";
import { Suspense } from "react";
import { Blocks } from "@/components/skeleton";
import { EventBadge } from "@/components/status";
import { listEventsForStaff } from "@/data/events";
import { formatDate, formatMoney } from "@/lib/format";
import { requireStaff } from "@/lib/session";

import { today, toLocalInput } from "@/lib/time";
import { SessionCalendar } from "./session-calendar";

type Props = PageProps<"/s/[store]/admin/events">;

export default function EventsAdminPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<Blocks count={4} height="h-20" />}>
      <Events params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Events({ params, searchParams }: Props) {
  const { store: slug } = await params;
  const { store, tenant } = await requireStaff(slug);
  const events = await listEventsForStaff(tenant);
  const { month } = await searchParams;
  const current = today(store.timezone);
  const calendar =
    typeof month === "string" && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Events
        </h1>
        <div className="flex flex-wrap gap-2">
          <Link
            className="btn"
            href={
              calendar
                ? `/s/${slug}/admin/events`
                : `?month=${current.slice(0, 7)}`
            }
          >
            {calendar ? "Event list" : "Session calendar"}
          </Link>
          <Link
            href={`/s/${slug}/admin/events/new`}
            className="btn btn-primary"
          >
            New event
          </Link>
        </div>
      </div>
      {calendar ? (
        <SessionCalendar
          entries={events
            .flatMap(({ id, title, status, sessions }) =>
              sessions.map(
                ({
                  id: sessionId,
                  startsAt,
                  status: sessionStatus,
                  seatsTaken,
                  capacity,
                }) => ({
                  event: { id, title, status },
                  session: {
                    id: sessionId,
                    startsAt,
                    status: sessionStatus,
                    seatsTaken,
                    capacity,
                  },
                  key: toLocalInput(startsAt, store.timezone).slice(0, 10),
                }),
              ),
            )
            .sort(
              (a, b) =>
                a.session.startsAt.getTime() - b.session.startsAt.getTime(),
            )}
          slug={slug}
          timezone={store.timezone}
          month={month}
          current={current}
        />
      ) : events.length === 0 ? (
        <p className="panel mt-6 p-6 text-soft">
          Your first event starts as a draft, so nobody sees it until you
          publish.
        </p>
      ) : (
        <ul className="panel mt-6 divide-y divide-line">
          {events.map((event) => {
            const scheduled = event.sessions.filter(
              (session) => session.status === "scheduled",
            );
            const taken = scheduled.reduce((sum, s) => sum + s.seatsTaken, 0);
            const capacity = scheduled.reduce((sum, s) => sum + s.capacity, 0);
            return (
              <li
                key={event.id}
                className="relative flex flex-wrap items-center gap-x-6 gap-y-1 px-5 py-4 hover:bg-paper"
              >
                <div className="min-w-0 flex-1 basis-64">
                  <h2 className="font-semibold">
                    <Link
                      href={`/s/${slug}/admin/events/${event.id}`}
                      className="after:absolute after:inset-0"
                    >
                      {event.title}
                    </Link>
                  </h2>
                  <p className="text-sm text-soft">
                    {event.shopifyVariantId
                      ? "Sold in Shopify"
                      : formatMoney(event.priceMinor, store.currency)}
                    {event.hosts.length > 0 &&
                      ` · with ${event.hosts.map((h) => h.host.name).join(", ")}`}
                    {` · created ${formatDate(event.createdAt, store.timezone)}`}
                  </p>
                </div>
                <p className="text-sm tabular-nums">
                  {scheduled.length === 0
                    ? "No sessions"
                    : `${taken} of ${capacity} seats booked`}
                </p>
                <EventBadge status={event.status} />
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
