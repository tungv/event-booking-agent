import {
  Activity01Icon,
  AiMagicIcon,
  ChartBarLineIcon,
  DashboardSquare01Icon,
  MessageMultiple01Icon,
  Search01Icon,
  Store01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Blocks } from "@/components/skeleton";
import {
  getConversation,
  getTraceStats,
  listConversations,
  operatorStores,
  type TraceStats,
} from "@/data/traces";
import { formatCount } from "@/lib/format";
import { requireOperator } from "@/lib/session";
import {
  agentLabel,
  costPerResolved,
  dollars,
  duration,
  runLabel,
} from "@/lib/trace-text";
import { agentNames, id as idSchema, traceFilter } from "@/lib/validation";
import { Investigator } from "./investigator";
import { SessionGrid, ToolGrid } from "./session-grid";
import { Trace } from "./trace";

type Props = {
  params?: PageProps<"/agentops/[id]">["params"];
  searchParams: PageProps<"/agentops">["searchParams"];
};
const pages = [
  ["sessions", "Conversations", MessageMultiple01Icon],
  ["overview", "Overview", DashboardSquare01Icon],
  ["tools", "Tools", ChartBarLineIcon],
  ["investigator", "AI investigator", AiMagicIcon],
] as const;
const pageSize = 50;
const views = [
  ["all", "All"],
  ["problems", "Problems"],
  ["abandoned", "Abandoned"],
] as const;
const stamp = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
export function Workspace(props: Props) {
  return (
    <Suspense fallback={<Blocks count={4} height="h-16" />}>
      <Content {...props} />
    </Suspense>
  );
}
async function Content({ params, searchParams }: Props) {
  const operator = await requireOperator();
  const stores = await operatorStores(operator);
  const query = await searchParams;
  const { agent, view, q } = traceFilter.parse(query);
  const store = stores.find((s) => s.slug === query.store);
  if (query.store && !store) notFound();
  const tenant = { ...operator, storeId: store?.id ?? null };
  const selected = (await params)?.id ?? query.session;
  if (selected && !idSchema.safeParse(selected).success) notFound();
  const section =
    (!selected && pages.find(([key]) => key === query.section)) || pages[0];
  const sessions = section[0] === "sessions";
  const tool = typeof query.tool === "string" ? query.tool : undefined;
  const scope = { store: store?.slug, agent };
  const page =
    typeof query.page === "string" && /^[1-9]\d{0,5}$/.test(query.page)
      ? Number(query.page)
      : 1;
  const days = query.days === "7" ? "7" : undefined;
  const filters = {
    days,
    ...scope,
    view,
    q,
    tool,
    page: page > 1 ? String(page) : undefined,
  };
  const href = (values: Record<string, string | undefined>) => {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(values)) if (v) search.set(k, v);
    return `/agentops?${search}`;
  };
  const listUrl = href(filters);
  const [rows, stats] = await Promise.all([
    sessions
      ? listConversations(tenant, {
          agent,
          view,
          search: q,
          days: days ? statsDays : 30,
          limit: pageSize + 1,
          offset: (page - 1) * pageSize,
          toolName: tool,
        })
      : [],
    section[0] === "overview" || section[0] === "tools"
      ? getTraceStats(tenant, 7, agent)
      : null,
  ]);
  if (sessions)
    console.info("agentops.list", {
      operator: operator.userId,
      storeId: tenant.storeId,
    });
  const id = typeof selected === "string" && selected ? selected : rows[0]?.id;
  const conversation = id ? await getConversation(tenant, id) : null;
  if (selected && !conversation) notFound();
  const source = stores.find((s) => s.id === conversation?.storeId);
  if (conversation && !source) notFound();
  if (conversation)
    console.info("agentops.detail", {
      operator: operator.userId,
      storeId: conversation.storeId,
      conversationId: id,
    });
  const visible = rows.slice(0, pageSize);
  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)] lg:grid-cols-[12rem_minmax(0,1fr)] lg:grid-rows-1">
      <aside className="flex flex-col gap-2 overflow-auto bg-stage p-2 text-white lg:gap-5 lg:p-3">
        <div className="flex items-center gap-2 px-1 lg:py-2">
          <HugeiconsIcon
            icon={Activity01Icon}
            size={25}
            className="text-rose-300"
          />
          <h1 className="font-display text-lg font-bold tracking-tight">
            AgentOps
          </h1>
          <Link
            href="/"
            className="ml-auto flex items-center gap-1 text-xs text-stage-soft lg:hidden"
          >
            Stores ↗
          </Link>
        </div>
        <nav
          aria-label="Operations"
          className="flex shrink-0 gap-1 overflow-x-auto lg:flex-col"
        >
          {pages.map(([key, label, icon]) => (
            <Link
              key={key}
              href={href({ ...filters, section: key })}
              aria-current={key === section[0] ? "page" : undefined}
              className="flex shrink-0 items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-stage-soft hover:bg-stage-raised aria-[current=page]:bg-white/15 aria-[current=page]:text-white lg:py-2 lg:text-sm"
            >
              <HugeiconsIcon
                icon={icon}
                size={17}
                className="hidden sm:block"
              />
              {label}
            </Link>
          ))}
        </nav>
        {conversation && (
          <nav
            aria-label="Session runs"
            className="hidden min-h-0 flex-col gap-1 border-t border-stage-line pt-4 text-stage-soft lg:flex"
          >
            <h2 className="px-2 pb-1 font-sans text-xs font-medium">
              Session{" "}
              <span className="font-mono text-white">
                #{conversation.id.slice(0, 8)}
              </span>
            </h2>
            <ol className="overflow-y-auto">
              {conversation.runs.map((run, i) => (
                <li key={run.id}>
                  <a
                    className="flex items-center gap-2 rounded px-2 py-1.5 text-xs text-stage-soft hover:bg-stage-raised hover:text-white"
                    href={`#run-${run.id}`}
                  >
                    <span className="shrink-0 font-mono text-stage-soft">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span className="truncate">{runLabel[run.status]}</span>
                    {run.steps.some((s) => s.status === "failed") && (
                      <span
                        className="ml-auto text-rose-300"
                        role="img"
                        aria-label="Failed step"
                      >
                        !
                      </span>
                    )}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <div className="mt-auto hidden shrink-0 border-t border-stage-line pt-3 pb-8 text-stage-soft lg:block">
          <p className="px-2 text-xs leading-5">
            Platform operators
            <br />
            Masked traces · UTC
          </p>
          <Link
            href="/"
            className="mt-2 flex items-center gap-2 rounded-md p-2 text-stage-soft hover:bg-stage-raised"
          >
            <HugeiconsIcon icon={Store01Icon} size={17} />
            All stores ↗
          </Link>
        </div>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-col">
        <form
          key={JSON.stringify(scope)}
          action="/agentops"
          className="flex items-center gap-2 border-b border-line bg-card px-3 py-2"
        >
          <span className="mr-auto hidden font-semibold md:block">
            {section[1]}
          </span>
          <input type="hidden" name="section" value={section[0]} />
          <input type="hidden" name="view" value={view} />
          {days && <input type="hidden" name="days" value={days} />}
          {q && <input type="hidden" name="q" value={q} />}
          {tool && <input type="hidden" name="tool" value={tool} />}
          <select
            aria-label="Store"
            name="store"
            defaultValue={store?.slug ?? ""}
            className="h-8 min-w-0 max-w-56 flex-1 rounded-md border border-line px-2 text-xs"
          >
            <option value="">All stores</option>
            {stores.map((s) => (
              <option key={s.id} value={s.slug}>
                {s.name}
                {stores.some(
                  (other) => other.id !== s.id && other.name === s.name,
                )
                  ? ` · ${s.slug}`
                  : ""}
              </option>
            ))}
          </select>
          <select
            aria-label="Assistant"
            name="agent"
            defaultValue={agent ?? ""}
            className="h-8 min-w-0 max-w-44 flex-1 rounded-md border border-line px-2 text-xs"
          >
            <option value="">Both assistants</option>
            {agentNames.map((a) => (
              <option key={a} value={a}>
                {agentLabel[a]}
              </option>
            ))}
          </select>
          <button
            className="rounded-md bg-curtain px-3 py-1.5 text-xs font-medium text-white hover:bg-curtain-deep"
            type="submit"
          >
            Apply
          </button>
        </form>
        {sessions ? (
          <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-1 md:grid-cols-[19rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]">
            <section
              aria-label="Conversations"
              className={`${selected ? "hidden md:flex" : "flex"} min-h-0 flex-col border-r border-line bg-card`}
            >
              <div className="grid gap-2 border-b border-line p-3">
                <div className="flex items-center justify-between text-xs text-soft">
                  <strong className="text-ink">
                    {visible.length}
                    {rows.length > pageSize ? "+" : ""}{" "}
                    {visible.length === 1 ? "session" : "sessions"}
                  </strong>
                  <span className="flex gap-2">
                    UTC
                    {["7", "30"].map((n) => (
                      <Link
                        key={n}
                        href={href({ ...filters, days: n, page: undefined })}
                        aria-current={(days ?? "30") === n ? "page" : undefined}
                        className="hover:underline aria-[current=page]:font-semibold aria-[current=page]:text-curtain"
                      >
                        {n} days
                      </Link>
                    ))}
                  </span>
                </div>
                <form
                  action="/agentops"
                  className="flex rounded-md border border-line focus-within:border-curtain"
                >
                  {Object.entries({ ...scope, view, tool, days }).map(
                    ([k, v]) =>
                      v && <input key={k} type="hidden" name={k} value={v} />,
                  )}
                  <input
                    key={q}
                    type="search"
                    name="q"
                    maxLength={200}
                    defaultValue={q}
                    placeholder="Search messages, tools or errors"
                    aria-label="Search messages, tools and errors"
                    className="h-8 min-w-0 flex-1 px-2 text-[13px] outline-none"
                  />
                  <button
                    type="submit"
                    aria-label="Search"
                    className="px-2 text-soft hover:text-curtain"
                  >
                    <HugeiconsIcon icon={Search01Icon} size={16} />
                  </button>
                </form>
                <nav
                  aria-label="Filter conversations"
                  className="flex gap-1 rounded-md bg-paper p-0.5"
                >
                  {views.map(([key, label]) => (
                    <Link
                      key={key}
                      href={href({ ...filters, page: undefined, view: key })}
                      aria-current={view === key ? "page" : undefined}
                      className="grow rounded px-1 py-1 text-center text-xs font-medium text-soft hover:text-ink aria-[current=page]:bg-card aria-[current=page]:text-curtain aria-[current=page]:shadow-sm"
                    >
                      {label}
                    </Link>
                  ))}
                </nav>
                {tool && (
                  <Link
                    href={href({
                      ...filters,
                      page: undefined,
                      tool: undefined,
                    })}
                    className="text-xs text-curtain wrap-anywhere"
                  >
                    {tool} ×
                  </Link>
                )}
                {view === "abandoned" && (
                  <p className="text-xs text-soft">
                    Left early or no card response within 30 minutes.
                  </p>
                )}
              </div>
              {visible.length ? (
                <SessionGrid
                  key={listUrl}
                  selected={id}
                  rows={visible.map((c) => ({
                    id: c.id,
                    href: href({ ...filters, session: c.id }),
                    store:
                      stores.find((s) => s.id === c.storeId)?.name ??
                      "Unknown store",
                    time: stamp.format(c.lastAt),
                    agent: c.agent,
                    runs: c.runs,
                    status: c.status,
                    opening: c.opening,
                    problems: c.problems,
                  }))}
                />
              ) : (
                <p className="p-4 text-soft">
                  No matching sessions.{" "}
                  <Link className="text-curtain underline" href="/agentops">
                    Clear filters
                  </Link>
                </p>
              )}
              {(page > 1 || rows.length > pageSize) && (
                <nav
                  aria-label="Session pages"
                  className="grid grid-cols-3 border-t border-line px-3 py-2 text-xs"
                >
                  {page > 1 && (
                    <Link
                      className="text-curtain hover:underline"
                      href={href({ ...filters, page: String(page - 1) })}
                    >
                      ← Newer
                    </Link>
                  )}
                  <span className="col-start-2 text-center text-soft">
                    Page {page}
                  </span>
                  {rows.length > pageSize && (
                    <Link
                      className="text-right text-curtain hover:underline"
                      href={href({ ...filters, page: String(page + 1) })}
                    >
                      Older →
                    </Link>
                  )}
                </nav>
              )}
            </section>
            <div
              key={id}
              className={`${selected ? "block" : "hidden md:block"} min-w-0 overflow-y-auto`}
            >
              {conversation && source ? (
                <Trace
                  conversation={conversation}
                  store={source}
                  back={listUrl}
                  outside={!visible.some((c) => c.id === id)}
                />
              ) : (
                <p className="p-6 text-soft">
                  Select another store or broaden your search.
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="min-h-0 overflow-y-auto p-4">
            {stats && section[0] === "overview" && (
              <Numbers
                stats={stats}
                open={(session) => href({ ...scope, session, days: "7" })}
                link={(view) => href({ ...scope, view, days: "7" })}
              />
            )}
            {stats && section[0] === "tools" && (
              <Tools
                tools={stats.tools}
                link={(tool) => href({ ...scope, tool, days: "7" })}
              />
            )}
            {section[0] === "investigator" && (
              <Investigator
                key={JSON.stringify(scope)}
                store={store?.slug}
                agent={agent}
                demoMode={
                  process.env.NODE_ENV === "development" &&
                  process.env.DESIGN_SERVER
                    ? process.env.DESIGN_INVESTIGATOR === "live"
                      ? "live"
                      : "scripted"
                    : undefined
                }
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
const statsDays = 7;
function Numbers({
  stats,
  open,
  link,
}: {
  stats: TraceStats;
  open: (id: string) => string;
  link: (view: string) => string;
}) {
  const cost = costPerResolved(stats);
  return (
    <section className="grid gap-4">
      <h2 className="text-lg font-semibold">Last 7 days</h2>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line xl:grid-cols-5">
        {(
          [
            ["Conversations", formatCount(stats.conversations), "all"],
            ["With problems", formatCount(stats.withProblems), "problems"],
            ["Abandoned", formatCount(stats.abandoned), "abandoned"],
            ["Median response", duration(stats.medianMs), ""],
            [
              "Per 1,000 resolved",
              dollars(cost === null ? null : cost * 1000),
              "",
            ],
          ] as const
        ).map(([label, value, view]) => {
          const contents = (
            <>
              <span className="text-xs text-soft">
                {label} {view && "↗"}
              </span>
              <strong className="block text-2xl tabular-nums">{value}</strong>
            </>
          );
          return view ? (
            <Link
              key={label}
              href={link(view)}
              className="bg-card p-3 hover:bg-curtain-wash"
            >
              {contents}
            </Link>
          ) : (
            <div key={label} className="bg-card p-3">
              {contents}
            </div>
          );
        })}
      </div>
      <p className="text-xs text-soft">
        {stats.runs} runs ·{" "}
        {stats.runs >= 20 && `95th percentile ${duration(stats.slowMs)} · `}
        {stats.cost.conversations > 0
          ? `${stats.cost.resolved} of ${stats.cost.conversations} conversations with recorded costs were resolved · ${dollars(stats.cost.usd)} total`
          : "No recorded costs"}
      </p>
      <h3 className="font-semibold">Run outcomes</h3>
      <div className="grid gap-2 rounded-lg border border-line bg-card p-3">
        {stats.endings.length === 0 && "No runs in this period."}
        {stats.endings.map((e) => (
          <div key={e.status} className="flex items-center gap-3 text-xs">
            <span className="w-32">{runLabel[e.status]}</span>
            <div className="h-2 flex-1 rounded bg-paper">
              <div
                className="h-full rounded bg-curtain"
                style={{ width: `${(100 * e.runs) / stats.runs}%` }}
              />
            </div>
            <span className="w-12 text-right tabular-nums">{e.runs}</span>
          </div>
        ))}
      </div>
      {stats.errors.length > 0 && (
        <>
          <h3 className="font-semibold">Failures and refusals</h3>
          <ul className="divide-y divide-line rounded-lg border border-line bg-card">
            {stats.errors.map((e) => (
              <li key={JSON.stringify([e.kind, e.tool, e.status, e.error])}>
                <Link
                  prefetch={false}
                  href={open(e.conversationId)}
                  className="flex flex-wrap items-center gap-2 p-2.5 text-xs hover:bg-paper"
                >
                  <span
                    className={
                      e.status === "failed" ? "text-fault" : "text-few"
                    }
                  >
                    {e.status === "failed" ? "Failed" : "Refused"} × {e.times}
                  </span>
                  <strong>{e.tool || e.kind}</strong>
                  <span className="min-w-0 flex-1 basis-48 truncate text-soft">
                    {e.error}
                  </span>
                  <span className="text-curtain">Latest session →</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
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

function Tools({
  tools,
  link,
}: Pick<TraceStats, "tools"> & { link: (tool: string) => string }) {
  if (tools.length === 0) return <p>No tool calls in the last seven days.</p>;
  return (
    <section aria-labelledby="tools">
      <h2 id="tools" className="font-display text-xl font-semibold">
        Tools
      </h2>
      <p className="mt-1 max-w-prose text-sm text-soft">
        In the last {statsDays} days. “Refused” is a rule doing its job, like no
        seats left. “Failed” is a fault to look into.
      </p>
      <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-card">
        <ToolGrid
          rows={tools.map((t) => ({
            id: `${t.kind}-${t.tool}`,
            name: toolNames[t.tool] ?? t.tool,
            approval: t.kind === "card",
            href: link(t.tool),
            calls: formatCount(t.calls),
            refused: formatCount(t.refused),
            failed: formatCount(t.failed),
            median: duration(t.medianMs),
          }))}
        />
      </div>
    </section>
  );
}
