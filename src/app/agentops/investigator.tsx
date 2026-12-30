"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { twMerge } from "tailwind-merge";
import type {
  Investigation,
  InvestigationEvent,
  Progress,
} from "@/agent/investigator";
import { Button, PrimaryButton } from "@/components/button";
import { fieldStyles, linkStyles, panelStyles } from "@/components/styles";
import type { AgentName } from "@/db/schema";
import { formatCount } from "@/lib/format";
import { agentLabel, formatQuantities } from "@/lib/trace-text";

const labels: Record<string, string> = {
  comparePeriods: "Compare periods",
  toolPerformance: "Rank tool outcomes",
  scan: "Find conversations",
  inspect: "Inspect traces",
  finish: "Check counts and citations",
};

const examples = [
  [
    "Compare weeks",
    "Did the conversation fault rate change this week versus the previous week? Which tools failed?",
  ],
  [
    "Find failures",
    "Which tools failed in the past week, and did the assistant recover?",
  ],
  [
    "Verify bookings",
    "Inspect the three most recent failed bookSeats calls this week. Which writes committed, what are their current statuses, and which outcomes remain unknown?",
  ],
  [
    "Explain drop-off",
    "Where did abandoned conversations stop in the last 30 days?",
  ],
  [
    "Draft a regression test",
    "Draft a Given / When / Then regression test for a recent fault.",
  ],
];
export function Investigator({
  demoMode,
  store,
  agent,
}: {
  demoMode?: "live" | "scripted";
  store?: string;
  agent?: AgentName;
}) {
  const [question, setQuestion] = useState("");
  const [report, setReport] = useState<Investigation | null>();
  const [pending, setPending] = useState(false);
  const [steps, setSteps] = useState<Progress[]>([]);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function submit() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setPending(true);
    setReport(undefined);
    setSteps([]);
    try {
      const response = await fetch("/agentops/investigate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ store, agent, question }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error();
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) throw new Error();
        const lines = (buffer + value).split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const event: InvestigationEvent = JSON.parse(line);
          if ("report" in event) {
            setReport(event.report);
            return;
          }
          if ("failed" in event) throw new Error();
          const step = event.step;
          setSteps((old) => [
            ...old.filter((s) => s.index !== step.index),
            step,
          ]);
        }
      }
    } catch {
      if (!controller.signal.aborted) setReport(null);
    } finally {
      current.current = null;
      setPending(false);
    }
  }
  return (
    <section
      aria-labelledby="investigator"
      className={twMerge(panelStyles, "grid gap-3 p-4")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="investigator" className="font-display text-xl font-semibold">
          AI investigator
        </h2>
        <span className="text-sm text-soft">
          {store ?? "All stores"} ·{" "}
          {agent ? agentLabel[agent] : "Both assistants"}
        </span>
      </div>
      {demoMode && (
        <p className="text-sm text-soft">
          {demoMode === "live"
            ? "Live AI · AI Gateway receives your question, trace metadata and booking statuses."
            : "Scripted preview · No model requests."}
        </p>
      )}
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex flex-wrap gap-2">
          {examples.map(([title, text]) => (
            <Button
              key={title}
              type="button"
              disabled={pending}
              small
              onClick={() => {
                setQuestion(text);
                setReport(undefined);
                setSteps([]);
              }}
            >
              {title}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <textarea
            className={twMerge(fieldStyles, "min-w-0 flex-1 basis-72")}
            aria-label="Investigation question"
            required
            maxLength={500}
            rows={2}
            disabled={pending}
            placeholder="Ask about failures, tool refusals or abandoned conversations…"
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              setReport(undefined);
              setSteps([]);
            }}
          />
          <PrimaryButton disabled={pending || !question.trim()} type="submit">
            {pending ? "Investigating…" : "Investigate"}
          </PrimaryButton>
        </div>
        <p className="text-sm text-soft">
          Uses traces from the last 7 or 30 days and current booking statuses.
          Keep personal details out of your question.
        </p>
      </form>
      <div aria-live="polite">
        {(pending || steps.length > 0) && (
          <section
            className="border-t border-line py-4"
            aria-label="Investigation timeline"
          >
            <h3 className="font-semibold">Investigation timeline</h3>
            <ol className="mt-3 grid gap-3 text-sm">
              {steps.map((step) => {
                const status =
                  step.status === "running" && !pending
                    ? "Interrupted"
                    : step.status === "running"
                      ? "Running"
                      : step.status === "done"
                        ? "Done"
                        : "Rejected";
                return (
                  <li key={step.index} className="flex items-start gap-3">
                    <span
                      className={
                        status === "Done"
                          ? "text-soft"
                          : status === "Running"
                            ? "motion-safe:animate-pulse"
                            : "text-fault"
                      }
                    >
                      {status}
                    </span>
                    <div>
                      <span className="font-medium">{labels[step.tool]}</span>
                      <p className="mt-0.5">{formatQuantities(step.purpose)}</p>
                      {step.detail && (
                        <p className="mt-1 text-soft">
                          <strong>
                            {step.status === "rejected"
                              ? "Correction"
                              : "Result"}
                          </strong>{" "}
                          · {formatQuantities(step.detail)}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
            {pending && steps.at(-1)?.status !== "running" && (
              <output className="mt-3 block text-sm text-soft motion-safe:animate-pulse">
                {!steps.length
                  ? "Choosing the first check…"
                  : steps.at(-1)?.status === "rejected"
                    ? "Reviewing the failed check…"
                    : "Reviewing results…"}
              </output>
            )}
          </section>
        )}
        {report === null && (
          <p className="text-fault">
            No verified report was returned. Try a narrower question or retry
            shortly.
          </p>
        )}
        {report && (
          <article className="grid gap-4 border-t border-line pt-4">
            {report.counts && (
              <p className="text-sm font-medium">
                Last {report.days} days ·{" "}
                {formatCount(report.counts.conversations)} conversations ·{" "}
                {formatCount(report.counts.withProblems)} with faults ·{" "}
                {formatCount(report.counts.abandoned)} abandoned
              </p>
            )}
            {report.previous && (
              <p className="text-sm text-soft">
                Previous {report.days} days ·{" "}
                {formatCount(report.previous.conversations)} conversations ·{" "}
                {formatCount(report.previous.withProblems)} with faults ·{" "}
                {formatCount(report.previous.abandoned)} abandoned
              </p>
            )}
            <p className="whitespace-pre-line">
              {formatQuantities(report.finding)}
            </p>
            <p>
              <strong>Next check</strong> · {formatQuantities(report.next)}
            </p>
            {report.scenario && (
              <div className="rounded-lg border border-line p-4">
                <h3 className="font-semibold">Regression test draft</h3>
                <p className="mt-2 whitespace-pre-line">
                  {formatQuantities(report.scenario)}
                </p>
              </div>
            )}
            {report.evidence.map((e) => (
              <div key={e.id} className="text-sm">
                <Link
                  className={linkStyles}
                  prefetch={false}
                  href={`/agentops/${e.id}?${new URLSearchParams({ ...(store && { store }), ...(agent && { agent }) })}`}
                >
                  Trace #{e.number} · {agentLabel[e.agent]} ↗
                </Link>
                {e.bookingChecks?.length ? (
                  <p className="mt-1 whitespace-pre-line font-medium">
                    {e.bookingChecks.join("\n")}
                  </p>
                ) : null}
                <p className="mt-1 break-words text-soft">
                  {e.events.join(" · ")}
                </p>
              </div>
            ))}
          </article>
        )}
      </div>
    </section>
  );
}
