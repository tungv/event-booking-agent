"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useOptimistic } from "react";
import { twMerge } from "tailwind-merge";
import { buttonStyles } from "@/components/button";
import { DisplayTime } from "@/components/display-time";
import { panelStyles } from "@/components/styles";
import type { listEventsForStaff } from "@/data/events";
import { formatTime, locale } from "@/lib/format";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type StaffEvent = Awaited<ReturnType<typeof listEventsForStaff>>[number];

type Props = {
  entries: {
    event: Pick<StaffEvent, "id" | "title" | "status">;
    session: Pick<
      StaffEvent["sessions"][number],
      "id" | "startsAt" | "status" | "seatsTaken" | "capacity"
    >;
    key: string;
  }[];
  slug: string;
  timezone: string;
  month: string;
  current: string;
};

export function SessionCalendar({
  entries,
  slug,
  timezone,
  month: confirmedMonth,
  current,
}: Props) {
  const router = useRouter();
  const [month, setMonth] = useOptimistic(confirmedMonth);
  function monthLink(target: string) {
    const href = `?month=${target}`;
    return {
      href,
      onNavigate(event: { preventDefault(): void }) {
        event.preventDefault();
        startTransition(() => {
          setMonth(target);
          router.push(href, { scroll: false });
        });
      },
    };
  }
  // Use UTC for date-only arithmetic after converting session times to store dates.
  const first = new Date(`${month}-01T00:00:00Z`);
  const date = (offset: number, day = 1) =>
    new Date(
      Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + offset, day),
    );
  const leading = (first.getUTCDay() + 6) % 7;
  const days = date(1, 0).getUTCDate();
  const sessions = entries.filter((item) => item.key.startsWith(month));
  const grouped = Map.groupBy(sessions, (item) => item.key);
  return (
    <section
      aria-label="Session calendar"
      className={twMerge(panelStyles, "mt-6 overflow-hidden")}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="font-display text-xl font-bold">
            <DisplayTime
              value={first}
              locale={locale}
              options={{
                month: "long",
                year: "numeric",
                timeZone: "UTC",
              }}
            />
          </h2>
          <p className="text-sm text-soft">
            {sessions.length} {sessions.length === 1 ? "session" : "sessions"} ·{" "}
            {timezone}
          </p>
        </div>
        <nav aria-label="Calendar months" className="flex gap-2">
          <Link
            className={buttonStyles()}
            aria-label="Previous month"
            {...monthLink(date(-1).toISOString().slice(0, 7))}
          >
            ←
          </Link>
          <Link className={buttonStyles()} {...monthLink(current.slice(0, 7))}>
            Today
          </Link>
          <Link
            className={buttonStyles()}
            aria-label="Next month"
            {...monthLink(date(1).toISOString().slice(0, 7))}
          >
            →
          </Link>
        </nav>
      </div>
      {!sessions.length && (
        <p className="border-t border-line p-4 text-soft">
          No sessions this month.
        </p>
      )}
      <div className="grid gap-px border-t border-line bg-line md:grid-cols-7">
        {weekdays.map((day) => (
          <div
            key={day}
            className="hidden bg-paper p-2 text-center text-xs font-semibold text-soft md:block"
          >
            {day}
          </div>
        ))}
        {Array.from({ length: Math.ceil((leading + days) / 7) * 7 }, (_, i) => {
          const day = i - leading + 1;
          const value = date(0, day);
          const key = value.toISOString().slice(0, 10);
          const items = grouped.get(key);
          if (day < 1 || day > days)
            return <div key={key} className="hidden bg-paper md:block" />;
          return (
            <div
              key={key}
              className={`min-w-0 bg-card p-2 md:block md:min-h-28 ${items ? "" : "hidden"}`}
            >
              <time
                dateTime={key}
                aria-current={current === key ? "date" : undefined}
                className="inline-flex min-w-6 justify-center rounded-full px-1 text-sm font-semibold leading-6 aria-[current=date]:bg-curtain aria-[current=date]:text-white"
              >
                <span className="md:hidden">
                  {weekdays[i % 7]}
                  &nbsp;
                </span>
                {day}
              </time>
              {items?.map(({ event, session }) => (
                <Link
                  key={session.id}
                  href={`/s/${slug}/admin/events/${event.id}#session-${session.id}`}
                  className={`mt-1 block rounded-md border-l-2 p-1.5 text-xs wrap-anywhere hover:underline ${session.status === "cancelled" ? "border-edge bg-gone-wash text-gone" : "border-curtain bg-curtain-wash text-curtain-deep"}`}
                >
                  <span className="block">
                    {formatTime(session.startsAt, timezone)}
                  </span>
                  <strong className="block">{event.title}</strong>
                  {session.status === "cancelled"
                    ? "Cancelled"
                    : `${session.seatsTaken}/${session.capacity} booked`}
                  {event.status !== "published" && (
                    <span className="block capitalize">{event.status}</span>
                  )}
                </Link>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
