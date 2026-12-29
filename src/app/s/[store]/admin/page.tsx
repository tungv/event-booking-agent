import Link from "next/link";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { AgentLink } from "@/components/agent-link";
import { Blocks } from "@/components/skeleton";
import { SeatsLeft } from "@/components/status";
import { linkStyles, panelStyles } from "@/components/styles";
import { countBookings } from "@/data/bookings";
import { getAvailability, listEventsForStaff } from "@/data/events";
import { formatSession } from "@/lib/format";
import { requireStaff } from "@/lib/session";

type Props = PageProps<"/s/[store]/admin">;

export default function OverviewPage({ params }: Props) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Overview
        </h1>
        <Suspense>
          <AgentLink params={params} admin />
        </Suspense>
      </div>
      <div className="mt-6">
        <Suspense fallback={<Blocks count={2} height="h-32" />}>
          <Overview params={params} />
        </Suspense>
      </div>
    </>
  );
}

async function Overview({ params }: Pick<Props, "params">) {
  const { store: slug } = await params;
  const { store, tenant } = await requireStaff(slug);
  const [counts, sessions, events] = await Promise.all([
    countBookings(tenant),
    getAvailability(tenant),
    listEventsForStaff(tenant),
  ]);
  const titles = new Map(events.map((event) => [event.id, event.title]));
  const queues = [
    {
      view: "review",
      label: "Waiting for you to accept",
      count: counts.review,
    },
    { view: "unpaid", label: "Unpaid", count: counts.unpaid },
    { view: "refunds", label: "Refunds to decide", count: counts.refunds },
  ];
  return (
    <div className="grid gap-10">
      <ul className="grid gap-4 sm:grid-cols-3">
        {queues.map((queue) => (
          <li key={queue.view}>
            <Link
              href={`/s/${slug}/admin/bookings?view=${queue.view}`}
              className={twMerge(panelStyles, "block p-5 hover:border-curtain")}
            >
              <span className="block font-display text-4xl font-bold tabular-nums">
                {queue.count}
              </span>
              <span className="mt-1 block text-soft">{queue.label}</span>
            </Link>
          </li>
        ))}
      </ul>
      <section aria-labelledby="next">
        <h2 id="next" className="font-display text-xl font-semibold">
          Next sessions
        </h2>
        {sessions.length === 0 ? (
          <p className={twMerge(panelStyles, "mt-4 p-6 text-soft")}>
            Nothing is coming up.{" "}
            <Link href={`/s/${slug}/admin/events/new`} className={linkStyles}>
              Create an event
            </Link>
          </p>
        ) : (
          <ul className={twMerge(panelStyles, "mt-4 divide-y divide-line")}>
            {sessions.slice(0, 8).map((session) => (
              <li
                key={session.sessionId}
                className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-5 py-3"
              >
                <Link
                  href={`/s/${slug}/admin/events/${session.eventId}`}
                  className="font-medium hover:text-curtain"
                >
                  {titles.get(session.eventId)}
                </Link>
                <span className="mr-auto text-sm text-soft">
                  {formatSession(session, store.timezone)}
                </span>
                <span className="text-sm">
                  <SeatsLeft {...session} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
