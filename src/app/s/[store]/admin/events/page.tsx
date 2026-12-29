import Link from "next/link";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { buttonStyles } from "@/components/button";
import { Blocks } from "@/components/skeleton";
import { StaffListBoundary } from "@/components/staff-list-boundary";
import { panelStyles } from "@/components/styles";

import { listEventsForStaff, listStaffEventRows } from "@/data/events";
import { formatDate, formatMoney } from "@/lib/format";
import { requireStaff } from "@/lib/session";

import { staffListView } from "@/lib/staff-list";
import { today, toLocalInput } from "@/lib/time";
import { EventGrid } from "./event-grid";
import { SessionCalendar } from "./session-calendar";

type Props = PageProps<"/s/[store]/admin/events">;

export default function EventsAdminPage({ params, searchParams }: Props) {
  return (
    <StaffListBoundary name="events">
      <Suspense fallback={<Blocks count={4} height="h-20" />}>
        <Events params={params} searchParams={searchParams} />
      </Suspense>
    </StaffListBoundary>
  );
}

async function Events({ params, searchParams }: Props) {
  const { store: slug } = await params;
  const { store, tenant } = await requireStaff(slug);
  const query = await searchParams;
  const { month } = query;
  const current = today(store.timezone);
  const calendar =
    typeof month === "string" && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month);
  const view = staffListView(
    query,
    ["created", "title", "booked", "status"],
    ["published", "draft", "cancelled"],
    "status",
    "descending",
  );
  const events = calendar ? await listEventsForStaff(tenant) : null;
  const rows = calendar ? [] : await listStaffEventRows(tenant, view);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Events
        </h1>
        <div className="flex flex-wrap gap-2">
          <Link
            className={buttonStyles()}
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
            className={buttonStyles({ variant: "primary" })}
          >
            New event
          </Link>
        </div>
      </div>
      {calendar && events ? (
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
      ) : view.page === 1 && !rows.length && !view.q && !view.filter ? (
        <p className={twMerge(panelStyles, "mt-6 p-6 text-soft")}>
          Your first event starts as a draft, so nobody sees it until you
          publish.
        </p>
      ) : (
        <EventGrid
          count={rows[0]?.matchCount ?? 0}
          slug={slug}
          view={view}
          events={rows.map(
            ({ priceMinor, shopifyVariantId, createdAt, ...row }) => ({
              ...row,
              price: shopifyVariantId
                ? "Sold in Shopify"
                : formatMoney(priceMinor, store.currency),
              created: formatDate(createdAt, store.timezone),
            }),
          )}
        />
      )}
    </>
  );
}
