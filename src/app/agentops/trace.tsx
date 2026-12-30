import Link from "next/link";
import type { ReactNode } from "react";
import { RunBadge } from "@/components/status";
import type { Conversation, Run, Step } from "@/data/traces";
import type { AgentName } from "@/db/schema";
import { formatCount, formatDate, formatTime } from "@/lib/format";

import {
  agentLabel,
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
  tokensOf,
  toolSentence,
  wasApproved,
  wasRetry,
} from "@/lib/trace-text";

export function Trace({
  conversation,
  store,
  back,
  outside,
}: {
  conversation: Conversation;
  store: { name: string; slug: string };
  back: string;
  outside: boolean;
}) {
  const { id, agent, runs, createdAt } = conversation;
  const problem = runs.find(
    (r) =>
      r.error ||
      runHint[r.status] ||
      r.status === "failed" ||
      r.steps.some((s) => s.status === "failed"),
  );
  const opening = runs
    .flatMap((r) => r.steps)
    .find((s) => s.kind === "customer" && customerText(s));
  return (
    <article className="@container min-w-0">
      <header className="sticky top-0 z-10 grid gap-1.5 border-b border-line bg-card px-4 py-3">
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
          <span>{agentLabel[agent]}</span>
          <span className="ml-auto">
            {runs.length} {runs.length === 1 ? "run" : "runs"} ·{" "}
            {formatCount(runs.reduce((n, r) => n + tokensOf(r), 0))} tokens
          </span>
        </div>
        <h2 className="line-clamp-2 text-lg leading-6 font-semibold wrap-anywhere">
          {opening ? customerText(opening) : "Conversation"}
        </h2>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-soft">
          <Link
            href={`/agentops?store=${store.slug}`}
            className="font-medium text-ink hover:underline"
          >
            {store.name}
          </Link>{" "}
          · {formatDate(createdAt, "UTC")}, {formatTime(createdAt, "UTC")} UTC
          {problem && (
            <a
              className="ml-auto font-medium text-fault hover:underline"
              href={`#run-${problem.id}`}
            >
              First problem ↓
            </a>
          )}
        </div>
        {outside && (
          <p className="text-xs text-few">
            This session is outside the current list.
          </p>
        )}
      </header>
      <ol className="grid gap-2.5 p-2.5 sm:p-3">
        {runs.map((run, i) => (
          <li
            key={run.id}
            id={`run-${run.id}`}
            className="min-w-0 scroll-mt-40 overflow-hidden rounded-lg border border-line bg-card target:border-curtain"
          >
            <RunTrace run={run} agent={agent} timeZone="UTC" number={i + 1} />
          </li>
        ))}
      </ol>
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
  const start = run.startedAt.getTime();
  // Without an end, the last thing that happened is the best there is.
  const end =
    run.endedAt?.getTime() ??
    Math.max(
      start,
      ...run.steps.map((s) => s.startedAt.getTime() + s.durationMs),
    );
  const total = Math.max(1, end - start);
  // Usually a step failed first, and shows the same error where it happened.
  const shown =
    run.error !== "" && run.steps.some((step) => step.error === run.error);
  const problem = shown ? undefined : run.error || runHint[run.status];
  const cost = costOf(run);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-slate-50 px-3 py-2 text-[13px]">
        <h2 className="font-sans font-semibold">
          Run {number}{" "}
          <span className="ml-1 font-normal text-soft">
            {formatDate(run.startedAt, timeZone)} ·{" "}
            {formatTime(run.startedAt, timeZone)}
          </span>
        </h2>
        <RunBadge status={run.status} />
        <p className="ml-auto text-soft tabular-nums">
          {duration(total)} · {formatCount(tokensOf(run))} tokens
          {cost !== null && ` · ${dollars(cost)}`}
        </p>
      </div>
      {problem && (
        <div className="border-b border-line bg-fault-wash px-3 py-2 text-[13px]">
          <p className="break-words text-fault">{firstLine(problem)}</p>
          {run.error.includes("\n") && (
            <Fold label="Full error">
              <Raw>{run.error}</Raw>
            </Fold>
          )}
        </div>
      )}
      <ol className="divide-y divide-line">
        {run.steps.map((step) => (
          <li
            key={step.id}
            className="grid gap-x-3 gap-y-1 px-3 py-2 text-[13px] leading-5 wrap-anywhere @md:grid-cols-[4.5rem_minmax(0,1fr)_5rem]"
          >
            <StepTrace
              step={step}
              agent={agent}
              offset={(step.startedAt.getTime() - start) / total}
              share={step.durationMs / total}
            />
          </li>
        ))}
      </ol>
      <p className="border-t border-line px-3 py-1.5 text-[11px] text-soft">
        {run.model}
        {run.release && (
          <>
            {" "}
            · release{" "}
            <span className="font-mono">{run.release.slice(0, 7)}</span>
          </>
        )}
      </p>
    </>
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
      <p className="text-xs text-soft">
        {step.kind === "customer" ? personLabel[agent] : who[step.kind]}
      </p>
      <div className="min-w-0">
        <StepBody step={step} agent={agent} />
        <Problem step={step} />
        <Behind step={step} />
      </div>
      {step.kind !== "customer" && (
        <Timing step={step} offset={offset} share={share} />
      )}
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
        <p className="inline-block rounded-lg border-2 border-curtain px-3 py-1.5 break-words whitespace-pre-line">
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

function Fold({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="mt-0.5">
      <summary className="w-fit text-xs text-soft hover:text-ink">
        {label}
      </summary>
      <div className="mt-2 grid gap-3">{children}</div>
    </details>
  );
}

function Raw({ label, children }: { label?: string; children: string }) {
  return (
    <div className="min-w-0">
      {label && <p className="mb-1 text-xs text-soft">{label}</p>}
      {/* Focusable, so that a keyboard can scroll it. */}
      <pre
        // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
        tabIndex={0}
        className="max-h-80 overflow-auto rounded-lg bg-paper p-3 font-mono text-xs leading-relaxed"
      >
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
    <div className="flex items-center gap-3 @md:block @md:pt-1.5">
      <div
        aria-hidden
        className="relative h-1.5 w-24 rounded-sm bg-paper @md:w-full"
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
