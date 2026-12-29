import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { Button, buttonStyles } from "@/components/button";
import { Select } from "@/components/select";
import { Blocks } from "@/components/skeleton";
import { AgentBadge, ProblemBadge, RunBadge } from "@/components/status";
import { fieldStyles, panelStyles } from "@/components/styles";
import {
  type ConversationSummary,
  getTraceStats,
  listConversations,
  operatorStores,
  type TraceStats,
} from "@/data/traces";
import type { AgentName } from "@/db/schema";
import { formatCount, formatDate, formatTime } from "@/lib/format";
import { requireOperator } from "@/lib/session";
import {
  agentLabel,
  costPerResolved,
  dollars,
  duration,
} from "@/lib/trace-text";
import {
  agentNames,
  type ConversationView,
  traceFilter,
} from "@/lib/validation";
import { Investigator } from "./investigator";

type Props = PageProps<"/agentops">;

export default function AgentOpsPage(props: Props) {
  return (
    <>
      <h1 className="font-display text-3xl font-bold tracking-tight">
        AgentOps
      </h1>
      <p className="mt-2 max-w-prose text-soft">
        What customers and staff asked the assistants, and what those did about
        it. Their names, email addresses, phone numbers and notes are left out.
        Only platform operators have access. Times are in UTC.
      </p>
      <div className="mt-6">
        <Suspense fallback={<Blocks count={4} height="h-28" />}>
          <AgentOps {...props} />
        </Suspense>
      </div>
    </>
  );
}

const statsDays = 7;
const listDays = 30;

async function AgentOps({ searchParams }: Props) {
  const operator = await requireOperator();
  const stores = await operatorStores(operator);
  const { store: slug } = await searchParams;
  const store = stores.find((s) => s.slug === slug);
  if (slug && !store) notFound();
  const { agent, view, q } = traceFilter.parse(await searchParams);
  const tenant = { ...operator, storeId: store?.id ?? null };
  console.info("agentops.list", {
    operator: operator.userId,
    storeId: tenant.storeId,
  });
  const [conversations, stats] = await Promise.all([
    listConversations(tenant, { agent, view, search: q, days: listDays }),
    getTraceStats(tenant, statsDays, agent),
  ]);
  const base = "/agentops";
  /** This page with another filter, and the others as they are. */
  const filtered = (change: { agent?: AgentName; view?: ConversationView }) => {
    const next = { agent, view, store: store?.slug, ...change };
    return `${base}?${new URLSearchParams({
      ...(next.store && { store: next.store }),
      ...(next.agent && { agent: next.agent }),
      view: next.view,
      ...(q && { q }),
    })}`;
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-10">
      <form action={base} className="flex flex-wrap items-center gap-3">
        <label htmlFor="store" className="font-medium">
          Store
        </label>
        <Select
          key={store?.slug ?? ""}
          id="store"
          name="store"
          defaultValue={store?.slug ?? ""}
          className="max-w-xs"
        >
          <option value="">All stores</option>
          {stores.map((s) => (
            <option key={s.id} value={s.slug}>
              {s.name} · {s.slug}
            </option>
          ))}
        </Select>
        {agent && <input type="hidden" name="agent" value={agent} />}
        <input type="hidden" name="view" value={view} />
        {q && <input type="hidden" name="q" value={q} />}
        <Button small type="submit">
          Apply
        </Button>
      </form>
      {/* Above the numbers, because those are filtered too. */}
      <nav aria-label="Assistant" className="-mb-4 flex flex-wrap gap-2">
        {[undefined, ...agentNames].map((option) => (
          <FilterLink
            key={option ?? "both"}
            href={filtered({ agent: option })}
            current={option === agent}
          >
            {option ? agentLabel[option] : "Both assistants"}
          </FilterLink>
        ))}
      </nav>
      <Investigator
        demoMode={
          process.env.NODE_ENV === "development" && process.env.DESIGN_SERVER
            ? process.env.DESIGN_INVESTIGATOR === "live"
              ? "live"
              : "scripted"
            : undefined
        }
        key={JSON.stringify([store?.slug, agent])}
        store={store?.slug}
        agent={agent}
      />
      <Numbers stats={stats} />
      <section aria-labelledby="conversations">
        <h2 id="conversations" className="font-display text-xl font-semibold">
          Conversations
        </h2>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <nav aria-label="Filter" className="mr-auto flex flex-wrap gap-2">
            {(
              [
                ["all", "All"],
                ["problems", "With a problem"],
                ["abandoned", "Abandoned"],
              ] as const
            ).map(([option, label]) => (
              <FilterLink
                key={option}
                href={filtered({ view: option })}
                current={option === view}
              >
                {label}
              </FilterLink>
            ))}
          </nav>
          <form action={base} className="flex gap-2">
            {store && <input type="hidden" name="store" value={store.slug} />}
            {agent && <input type="hidden" name="agent" value={agent} />}
            <input type="hidden" name="view" value={view} />
            <input
              key={q}
              type="search"
              name="q"
              defaultValue={q}
              maxLength={200}
              aria-label="Search messages, tools and errors"
              placeholder="Message, tool or error"
              className={twMerge(fieldStyles, "h-8 w-56 py-1 text-sm")}
            />
            <Button type="submit" small>
              Search
            </Button>
          </form>
        </div>
        {view === "abandoned" && (
          <p className="mt-4 max-w-prose text-sm text-soft">
            They left before the answer was done, or didn’t answer a card within
            30 minutes.
          </p>
        )}
        {conversations.length === 0 ? (
          <p className={twMerge(panelStyles, "mt-5 p-6 text-soft")}>
            {q
              ? `Nothing in the last ${listDays} days matches “${q}”.`
              : nothing[view]}
          </p>
        ) : (
          <ul className={twMerge(panelStyles, "mt-5 divide-y divide-line")}>
            {conversations.map((conversation) => (
              <Row
                key={conversation.id}
                conversation={conversation}
                href={`${base}/${conversation.id}`}
                store={stores.find((s) => s.id === conversation.storeId)?.slug}
              />
            ))}
          </ul>
        )}
      </section>
      <Tools tools={stats.tools} />
    </div>
  );
}

const nothing: Record<ConversationView, string> = {
  all: `Nobody has asked anything in the last ${listDays} days.`,
  problems: `Nothing went wrong in the last ${listDays} days.`,
  abandoned: `Nobody left in the middle in the last ${listDays} days.`,
};

function FilterLink({
  href,
  current,
  children,
}: {
  href: string;
  current: boolean;
  children: string;
}) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={buttonStyles({
        small: true,
        className:
          "aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white",
      })}
    >
      {children}
    </Link>
  );
}

function Numbers({ stats }: { stats: TraceStats }) {
  const cost = costPerResolved(stats);
  const numbers = [
    { value: formatCount(stats.conversations), label: "Conversations" },
    { value: formatCount(stats.withProblems), label: "Had a problem" },
    { value: formatCount(stats.abandoned), label: "Abandoned" },
    { value: duration(stats.medianMs), label: "Typical time to respond" },
    {
      // A single one costs a fraction of a cent.
      value: dollars(cost === null ? null : cost * 1000),
      label: "Per 1,000 resolved chats",
    },
  ];
  return (
    <section aria-label={`Last ${statsDays} days`}>
      {/* Three that count conversations, and below them two that measure. */}
      <dl className="grid gap-4 sm:grid-cols-6">
        {numbers.map(({ value, label }) => (
          <div
            key={label}
            className={twMerge(
              panelStyles,
              "flex flex-col-reverse p-5 sm:col-span-2 sm:nth-[n+4]:col-span-3",
            )}
          >
            <dt className="mt-1 text-soft">{label}</dt>
            <dd className="font-display text-4xl font-bold">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-soft">
        In the last {statsDays} days.
        {stats.runs >= 20 &&
          ` One response in 20 took longer than ${duration(stats.slowMs)}.`}
        {stats.cost.resolved > 0 &&
          ` The model cost ${dollars(stats.cost.usd)} in total, and ${formatCount(stats.cost.resolved)} of ${formatCount(stats.cost.conversations)} conversations ended with an answer.`}
      </p>
    </section>
  );
}

function Row({
  conversation: c,
  href,
  store,
}: {
  conversation: ConversationSummary;
  href: string;
  store: string | undefined;
}) {
  return (
    <li>
      <Link
        href={href}
        prefetch={false}
        className="group flex flex-wrap items-start gap-x-6 gap-y-2 px-5 py-4"
      >
        <span className="min-w-0 flex-1 basis-72">
          <span className="line-clamp-2 font-medium group-hover:text-curtain">
            {c.opening || "No message"}
          </span>
          <span className="mt-0.5 block text-sm text-soft">
            {store} · {formatDate(c.lastAt, "UTC")},{" "}
            {formatTime(c.lastAt, "UTC")}
          </span>
        </span>
        <span className="flex flex-wrap gap-1.5">
          <AgentBadge agent={c.agent} />
          {c.problems > 0 && <ProblemBadge count={c.problems} />}
          <RunBadge status={c.status} />
        </span>
      </Link>
    </li>
  );
}

const toolNames: Record<string, string> = {
  searchEvents: "Search events",
  getEventDetails: "Read an event",
  listMyBookings: "Look up bookings",
  bookSeats: "Book seats",
  changeBooking: "Change a booking",
  cancelBooking: "Cancel a booking",
  requestRefund: "Ask for a refund",
  lookUpStore: "Look at the store",
  manageStore: "Change an event or host",
  checkSchedule: "Check a host’s schedule",
  reviewQueue: "Review requests",
  createHost: "Add a host",
  createEvent: "Create an event",
};

function Tools({ tools }: Pick<TraceStats, "tools">) {
  if (tools.length === 0) return null;
  return (
    <section aria-labelledby="tools">
      <h2 id="tools" className="font-display text-xl font-semibold">
        Tools
      </h2>
      <p className="mt-1 max-w-prose text-sm text-soft">
        In the last {statsDays} days. “Refused” is a rule doing its job, like no
        seats left. “Failed” is a fault to look into.
      </p>
      <div className={twMerge(panelStyles, "mt-4 overflow-x-auto")}>
        <table className="w-full text-sm">
          <thead className="text-left text-soft">
            <tr className="border-b border-line [&>th]:px-5 [&>th]:py-3 [&>th]:font-medium">
              <th scope="col">Tool</th>
              <th scope="col" className="text-right">
                Used
              </th>
              <th scope="col" className="text-right">
                Refused
              </th>
              <th scope="col" className="text-right">
                Failed
              </th>
              <th scope="col" className="text-right whitespace-nowrap">
                Typical time
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {tools.map((tool) => (
              <tr
                key={`${tool.kind} ${tool.tool}`}
                className="tabular-nums [&>td]:px-5 [&>td]:py-2.5 [&>td]:text-right [&>th]:px-5 [&>th]:py-2.5"
              >
                <th scope="row" className="text-left font-medium">
                  {toolNames[tool.tool] ?? tool.tool}
                  {tool.kind === "card" && (
                    <span className="font-normal text-soft">
                      {" "}
                      (asking first)
                    </span>
                  )}
                </th>
                <td>{formatCount(tool.calls)}</td>
                <td>{formatCount(tool.refused)}</td>
                <td className={tool.failed ? "font-semibold text-fault" : ""}>
                  {formatCount(tool.failed)}
                </td>
                <td className="whitespace-nowrap">{duration(tool.medianMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
