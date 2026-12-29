import Link from "next/link";
import { notFound } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { Blocks } from "@/components/skeleton";
import { RunBadge } from "@/components/status";
import { linkStyles, panelStyles } from "@/components/styles";
import {
  getConversation,
  operatorStores,
  type Run,
  type Step,
} from "@/data/traces";
import type { AgentName } from "@/db/schema";
import { formatCount, formatDate, formatTime } from "@/lib/format";
import { requireOperator } from "@/lib/session";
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
import { id as idSchema } from "@/lib/validation";

type Props = PageProps<"/agentops/[id]">;

export default function ConversationPage({ params }: Props) {
  return (
    <Suspense fallback={<Blocks count={3} height="h-56" />}>
      <Trace params={params} />
    </Suspense>
  );
}

async function Trace({ params }: Pick<Props, "params">) {
  const { id } = await params;
  const tenant = await requireOperator();
  if (!idSchema.safeParse(id).success) notFound();
  const conversation = await getConversation(tenant, id);
  if (!conversation) notFound();
  console.info("agentops.detail", {
    operator: tenant.userId,
    storeId: conversation.storeId,
    conversationId: id,
  });
  const store = (await operatorStores(tenant)).find(
    (s) => s.id === conversation.storeId,
  );
  if (!store) notFound();
  const { agent, createdAt, runs } = conversation;
  return (
    <>
      <Link
        href={`/agentops?store=${store.slug}`}
        className={twMerge(linkStyles, "text-sm")}
      >
        Conversations in {store.name}
      </Link>
      <h1 className="mt-3 font-display text-3xl font-bold tracking-tight">
        Conversation
      </h1>
      <p className="mt-2 text-soft">
        {store.slug} · {store.timezone} · {agentLabel[agent]} ·{" "}
        {formatDate(createdAt, store.timezone)},{" "}
        {formatTime(createdAt, store.timezone)}
      </p>
      <ol className="mt-6 grid gap-5">
        {runs.map((run) => (
          <li key={run.id} className={panelStyles}>
            <RunTrace run={run} agent={agent} timeZone={store.timezone} />
          </li>
        ))}
      </ol>
    </>
  );
}

function RunTrace({
  run,
  agent,
  timeZone,
}: {
  run: Run;
  agent: AgentName;
  timeZone: string;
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
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-3 text-sm">
        <h2 className="font-sans font-semibold">
          {formatTime(run.startedAt, timeZone)}
        </h2>
        <RunBadge status={run.status} />
        <p className="ml-auto text-soft tabular-nums">
          {duration(total)} · {formatCount(tokensOf(run))} tokens
          {cost !== null && ` · ${dollars(cost)}`}
        </p>
      </div>
      {problem && (
        <div className="border-b border-line bg-fault-wash px-5 py-3 text-sm">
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
            className="grid gap-x-5 gap-y-1 px-5 py-3.5 sm:grid-cols-[5.5rem_minmax(0,1fr)_8rem]"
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
      <p className="border-t border-line px-5 py-3 text-xs text-soft">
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
      <p className="text-sm text-soft">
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
          <p className="font-medium">Pressed {wasApproved(step) ? yes : no}</p>
        );
      }
      return (
        <>
          <p className="font-medium break-words whitespace-pre-wrap">
            {customerText(step)}
          </p>
          {step.tool && (
            <p className="text-sm text-soft">Answered the card with a change</p>
          )}
          {wasRetry(step) && (
            <p className="text-sm text-soft">Pressed Try again</p>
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
    return <p className="text-sm text-soft">Cut off before it finished</p>;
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
    <details className="mt-1.5">
      <summary className="w-fit text-sm text-soft hover:text-ink">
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
    <div className="flex items-center gap-3 sm:block sm:pt-1.5">
      <div
        aria-hidden
        className="relative h-1.5 w-24 rounded-sm bg-paper sm:w-full"
      >
        <div
          className={`absolute inset-y-0 min-w-0.5 rounded-sm ${step.status === "failed" ? "bg-fault" : "bg-edge"}`}
          style={{
            left: `min(${left * 100}%, 100% - 2px)`,
            width: `${width * 100}%`,
          }}
        />
      </div>
      <p className="text-xs text-soft tabular-nums sm:mt-1 sm:text-right">
        {duration(step.durationMs)}
      </p>
    </div>
  );
}
