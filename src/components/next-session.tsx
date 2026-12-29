import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { skeletonStyles } from "@/components/styles";
import type { PublicEvent } from "@/data/events";
import type { PublicStore } from "@/data/stores";
import { dateParts, formatTime } from "@/lib/format";
import { getLiveSessions } from "@/lib/live";
import { SeatsLeft } from "./status";

type Props = {
  event: PublicEvent;
  store: PublicStore;
  /** Leaves out the sessions after this. */
  until?: Date | null;
};

/** What's on the stub of a ticket: the next date, and the seats left on it. */
export function NextSession(props: Props) {
  return (
    <div className="@container w-full">
      <Suspense fallback={<Fallback />}>
        <LiveSession {...props} />
      </Suspense>
    </div>
  );
}

function Fallback() {
  return (
    <div aria-hidden className="grid gap-2">
      <div className={twMerge(skeletonStyles, "h-9 w-20")} />
      <div className={twMerge(skeletonStyles, "h-4 w-24")} />
    </div>
  );
}

async function LiveSession({ event, store, until }: Props) {
  const sessions = (await getLiveSessions(store.id)).filter(
    (session) =>
      session.eventId === event.id && !(until && session.startsAt > until),
  );
  // The next session someone can still get into, or else the next one at all.
  const next = sessions.find((s) => s.remaining > 0) ?? sessions[0];
  if (!next) return <p className="text-sm text-soft">No upcoming dates</p>;
  const date = dateParts(next.startsAt, store.timezone);
  return (
    <div className="grid gap-3 text-sm @3xs:flex @3xs:items-center @3xs:justify-between">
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
