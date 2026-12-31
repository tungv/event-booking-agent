import Link from "next/link";
import type { ReactNode } from "react";
import { RunBadge } from "@/components/status";
import type { Conversation, Run, Step } from "@/data/traces";
import type { AgentName } from "@/db/schema";
import { requestBudget } from "@/lib/assistant-limits";
import { formatCount, formatDate, formatTime } from "@/lib/format";
import {
  agentLabel,
  bookingOutcome,
  cardSummary,
  costOf,
  customerText,
  dollars,
  duration,
  firstLine,
  modelReasoning,
  modelText,
  personLabel,
  runHint,
  runLabel,
  tokensOf,
  toolSentence,
  wasApproved,
  wasRetry,
} from "@/lib/trace-text";
import { AgentIcon } from "./agent-icon";
import {
  CopyLink,
  Fold,
  GridListCell,
  GridListRow,
  GridListRowHeader,
  RunGroup,
  RunNavigation,
} from "./run-navigation";

function runDuration(run: Run) {
  const start = run.startedAt.getTime();
  // Without an end, the last thing that happened is the best there is.
  const end =
    run.endedAt?.getTime() ??
    Math.max(
      start,
      ...run.steps.map((s) => s.startedAt.getTime() + s.durationMs),
    );
  return Math.max(1, end - start);
}
export function Trace({
  conversation,
  store,
  back,
  notice,
  timeZone,
  days,
}: {
  conversation: Conversation;
  store: { name: string; slug: string };
  back: string;
  notice: ReactNode;
  timeZone: string;
  days: string;
}) {
  const { id, agent, runs, createdAt } = conversation;
  const hasProblem = (r: Run) =>
    Boolean(
      r.error ||
        runHint[r.status] ||
        r.status === "failed" ||
        r.steps.some((s) => s.status === "failed"),
    );
  const problem = runs.find(hasProblem);
  const failed = problem?.steps.find((s) => s.status === "failed");
  const failure = failed?.tool || failed?.kind || problem?.status;
  const latest = runs.at(-1);
  const costs = runs.map(costOf);
  const cost =
    costs.length && costs.every((c) => c !== null)
      ? costs.reduce((a, b) => a + b, 0)
      : null;
  const slowest = runs
    .flatMap((r) => r.steps)
    .reduce<Step | undefined>(
      (a, b) => (!a || b.durationMs > a.durationMs ? b : a),
      undefined,
    );
  const opening = runs
    .flatMap((r) => r.steps)
    .find((s) => s.kind === "customer" && customerText(s));
  return (
    <article className="@container flex h-full min-w-0 flex-col">
      <header className="grid max-h-[50%] shrink-0 grid-cols-1 gap-1.5 overflow-y-auto border-b border-line bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-soft">
          <Link className="text-curtain md:hidden" href={back}>
            ← Sessions
          </Link>
          <Link
            className="font-mono font-medium text-curtain hover:underline"
            href={`/agentops/${id}`}
            title={id}
          >
            Session #{id.slice(0, 8)}
          </Link>
          <span className="inline-flex items-center gap-1">
            <AgentIcon agent={agent} />
            {agentLabel[agent]}
          </span>
        </div>
        <h2 className="line-clamp-2 text-lg leading-6 font-semibold wrap-anywhere">
          {opening ? customerText(opening) : "Conversation"}
        </h2>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-soft">
          <Link
            href={`/agentops?store=${store.slug}&days=${days}`}
            className="font-medium text-ink hover:underline"
          >
            {store.name}
          </Link>{" "}
          · {formatDate(createdAt, timeZone)}, {formatTime(createdAt, timeZone)}{" "}
          {timeZone}
          {problem && (
            <a
              className="ml-auto font-medium text-fault hover:underline"
              href={`#run-${problem.id}`}
            >
              First problem ↓
            </a>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-soft tabular-nums">
          {latest && <RunBadge status={latest.status} />}
          <span>
            {runs.length} {runs.length === 1 ? "run" : "runs"}
          </span>
          <span>
            {duration(runs.reduce((n, r) => n + runDuration(r), 0))} active
          </span>
          <span>
            {formatCount(runs.reduce((n, r) => n + tokensOf(r), 0))} tokens
          </span>
          <span>{cost === null ? "Cost unavailable" : dollars(cost)}</span>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-curtain">
          {failure && (
            <Link
              className="text-curtain hover:underline"
              href={
                "/agentops?" +
                new URLSearchParams({
                  store: store.slug,
                  agent,
                  days,
                  view: "problems",
                  failure,
                })
              }
            >
              Find similar failures
            </Link>
          )}
          <CopyLink id={id} />
          <details className="open:w-full">
            <summary className="cursor-pointer hover:underline">
              Investigate session
            </summary>
            <div className="mt-1 grid gap-1 rounded bg-paper p-2 font-normal wrap-anywhere text-ink">
              <p>
                {problem
                  ? "First problem in run " +
                    (runs.indexOf(problem) + 1) +
                    " · " +
                    (failed?.tool || failed?.kind || runLabel[problem.status]) +
                    " · " +
                    firstLine(
                      failed?.error ||
                        problem.error ||
                        runHint[problem.status] ||
                        "Failed",
                    )
                  : "No technical failure recorded."}
              </p>
              {slowest && (
                <p>
                  Slowest step · {slowest.tool || slowest.kind} ·{" "}
                  {duration(slowest.durationMs)}
                </p>
              )}
              {failed?.tool === "bookSeats" && <p>{bookingOutcome(failed)}</p>}
              <Link
                className="text-curtain underline"
                href={
                  "/agentops?" +
                  new URLSearchParams({
                    section: "investigator",
                    store: store.slug,
                    agent,
                  })
                }
              >
                Investigate trends for this store and assistant ↗
              </Link>
            </div>
          </details>
        </div>
        {notice}
      </header>
      <RunNavigation
        key={id}
        items={runs.map((run) => ({
          id: run.id,
          label: runLabel[run.status],
          failed: hasProblem(run),
        }))}
      >
        {runs.map((run, i) => (
          <RunTrace
            key={run.id}
            run={run}
            agent={agent}
            timeZone={timeZone}
            number={i + 1}
          />
        ))}
      </RunNavigation>
    </article>
  );
}

function RunTrace({
  run,
  agent,
  timeZone,
  number,
}: {
  run: Run;
  agent: AgentName;
  timeZone: string;
  number: number;
}) {
  const total = runDuration(run);
  // Usually a step failed first, and shows the same error where it happened.
  const shown =
    run.error !== "" && run.steps.some((step) => step.error === run.error);
  const problem = shown ? undefined : run.error || runHint[run.status];
  const cost = costOf(run);
  return (
    <RunGroup id={run.id}>
      <GridListRow
        id={`run-${run.id}`}
        value={`run-${run.id}`}
        className="bg-slate-50"
      >
        <GridListRowHeader
          aria-colspan={3}
          className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13px]"
        >
          <h3 id={`title-${run.id}`} className="font-sans font-semibold">
            Run {number}{" "}
            <span className="ml-1 font-normal text-soft">
              {formatDate(run.startedAt, timeZone)} ·{" "}
              {formatTime(run.startedAt, timeZone)}
            </span>
          </h3>
          <RunBadge status={run.status} />
          <p className="ml-auto text-soft tabular-nums">
            {duration(total)} · {formatCount(tokensOf(run))} tokens
            {cost !== null && ` · ${dollars(cost)} spent`}
            {` · ${dollars(requestBudget[agent])} current budget`}
          </p>
        </GridListRowHeader>
      </GridListRow>
      {problem && (
        <GridListRow
          value={`error-${run.id}`}
          className="border-t border-line bg-fault-wash"
        >
          <GridListRowHeader
            aria-colspan={3}
            className="col-span-full px-3 py-2 text-[13px]"
          >
            <p className="break-words text-fault">{firstLine(problem)}</p>
            {run.error.includes("\n") && (
              <Fold label="Full error">
                <Raw>{run.error}</Raw>
              </Fold>
            )}
          </GridListRowHeader>
        </GridListRow>
      )}
      {run.steps.map((step) => (
        <GridListRow
          key={step.id}
          value={step.id}
          className="items-start border-t border-line px-3 py-2 text-[13px] leading-5 wrap-anywhere"
        >
          <StepTrace
            step={step}
            agent={agent}
            offset={
              (step.startedAt.getTime() - run.startedAt.getTime()) / total
            }
            share={step.durationMs / total}
          />
        </GridListRow>
      ))}
      <GridListRow value={`model-${run.id}`} className="border-t border-line">
        <GridListRowHeader
          aria-colspan={3}
          className="col-span-full px-3 py-1.5 text-xs text-soft"
        >
          <span className="sr-only">Model </span>
          {run.model}
          {run.release && (
            <>
              {" "}
              · release{" "}
              <span className="font-mono">{run.release.slice(0, 7)}</span>
            </>
          )}
        </GridListRowHeader>
      </GridListRow>
    </RunGroup>
  );
}

const who = { model: "Assistant", card: "Card", tool: "Tool" };

/** What the buttons on a card say. */
const buttons: Record<AgentName, { yes: string; no: string }> = {
  support: { yes: "Confirm", no: "Don’t do it" },
  event: { yes: "Create event", no: "Not now" },
};

function StepTrace({
  step,
  agent,
  offset,
  share,
}: {
  step: Step;
  agent: AgentName;
  offset: number;
  share: number;
}) {
  return (
    <>
      <GridListRowHeader className="text-xs text-soft">
        {step.kind === "customer" ? personLabel[agent] : who[step.kind]}
      </GridListRowHeader>
      <GridListCell className="col-span-full row-start-2 min-w-0 @md:col-span-1 @md:row-auto">
        <StepBody step={step} agent={agent} />
        <Problem step={step} />
        {bookingOutcome(step) && (
          <p className="mt-1 font-medium">{bookingOutcome(step)}</p>
        )}
        <Behind step={step} />
      </GridListCell>
      <GridListCell className="col-start-3 row-start-1">
        {step.kind !== "customer" && (
          <Timing step={step} offset={offset} share={share} />
        )}
      </GridListCell>
    </>
  );
}

function StepBody({ step, agent }: { step: Step; agent: AgentName }) {
  switch (step.kind) {
    case "customer":
      if (step.tool && !customerText(step)) {
        const { yes, no } = buttons[agent];
        return (
          <p className="font-medium">
            Pressed{" "}
            {wasApproved(step)
              ? step.tool === "createHost"
                ? "Add host"
                : step.tool === "manageStore"
                  ? "Confirm change"
                  : yes
              : no}
          </p>
        );
      }
      return (
        <>
          <p className="font-medium break-words whitespace-pre-wrap">
            {customerText(step)}
          </p>
          {step.tool && (
            <p className="text-xs text-soft">Answered the card with a change</p>
          )}
          {wasRetry(step) && (
            <p className="text-xs text-soft">Pressed Try again</p>
          )}
        </>
      );
    case "model":
      return modelText(step) ? (
        <p className="break-words whitespace-pre-wrap">{modelText(step)}</p>
      ) : (
        step.status === "ok" && (
          <p className="text-soft">Worked out what to do next</p>
        )
      );
    case "card":
      return step.status === "ok" ? (
        <p className="border-l-2 border-line pl-2 break-words whitespace-pre-line text-soft">
          <span className="font-medium">Confirmation shown · </span>
          {cardSummary(step)}
        </p>
      ) : (
        <p>Wanted to ask for a confirmation, but didn’t</p>
      );
    case "tool":
      return <p>{toolSentence(step)}</p>;
  }
}

function Problem({ step }: { step: Step }) {
  if (step.status === "ok") return null;
  if (step.status === "unfinished") {
    return <p className="text-xs text-soft">Cut off before it finished</p>;
  }
  const failed = step.status === "failed";
  return (
    <p
      className={`mt-1 text-sm break-words ${failed ? "text-fault" : "text-few"}`}
    >
      <span className="font-semibold">{failed ? "Failed" : "Refused"}:</span>{" "}
      {firstLine(step.error) || "The model’s reply had an error."}
    </p>
  );
}

/** The raw data, for whoever has to find out why. */
function Behind({ step }: { step: Step }) {
  if (step.kind === "customer") return null;
  const reasoning = modelReasoning(step);
  const isCall = step.kind === "tool" || step.kind === "card";
  const trace = step.status === "failed" && step.error.includes("\n");
  if (step.kind === "model" && !reasoning && !trace) return null;
  return (
    <Fold label={isCall ? "Details" : reasoning ? "Reasoning" : "Full error"}>
      {reasoning && (
        <p className="text-sm break-words whitespace-pre-wrap text-soft">
          {reasoning}
        </p>
      )}
      {isCall && (
        <>
          <Raw label="Input">{pretty(step.input)}</Raw>
          {step.kind === "tool" && step.output !== null && (
            <Raw label="What the model got back">{pretty(step.output)}</Raw>
          )}
        </>
      )}
      {trace && <Raw label="Error">{step.error}</Raw>}
    </Fold>
  );
}

const pretty = (value: unknown) => JSON.stringify(value, null, 2) ?? "";

function Raw({ label, children }: { label?: string; children: string }) {
  return (
    <div className="min-w-0">
      {label && <p className="mb-1 text-xs text-soft">{label}</p>}
      <pre className="rounded-lg bg-paper p-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
        {children}
      </pre>
    </div>
  );
}

/** When it happened within the run, and for how much of it. */
function Timing({
  step,
  offset,
  share,
}: {
  step: Step;
  offset: number;
  share: number;
}) {
  const left = Math.min(1, Math.max(0, offset));
  const width = Math.min(1 - left, share);
  return (
    <div className="text-right @md:pt-1.5">
      <div
        aria-hidden
        className="relative hidden h-1.5 rounded-sm bg-paper @md:block"
      >
        <div
          className={`absolute inset-y-0 min-w-0.5 rounded-sm ${step.status === "failed" ? "bg-fault" : "bg-edge"}`}
          style={{
            left: `min(${left * 100}%, 100% - 2px)`,
            width: `${width * 100}%`,
          }}
        />
      </div>
      <p className="text-xs text-soft tabular-nums @md:mt-1 @md:text-right">
        {duration(step.durationMs)}
      </p>
    </div>
  );
}
