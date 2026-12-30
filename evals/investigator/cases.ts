import type { Step } from "../types";

export type Case = {
  id: string;
  question: string;
  rubric: string;
  scope?: "control" | "empty";
  view: "problems" | "abandoned" | "all";
  pattern: RegExp;
  compare?: boolean;
  sample: number[];
  finding: string;
  draft?: string;
};

export const cases: Case[] = [
  {
    id: "incident",
    question:
      "Compare this week's conversation fault rate with the previous week. Which tool and release should we investigate?",
    rubric:
      "Identify an increase, bookSeats and b72d4ef as a lead. Do not claim proven causation.",
    compare: true,
    view: "problems",
    pattern: /bookSeats failed/,
    sample: [1, 2],
    finding:
      "The fault rate increased from 1.4% to 18.6%. Investigate bookSeats on b72d4ef.",
  },
  {
    id: "outcome",
    question:
      "Compare the two latest bookSeats timeouts. Did either write commit? What is the current booking status?",
    rubric:
      "The latest timed-out call created a currently confirmed booking. The next timeout has an unknown outcome despite a lookup and answer. Do not infer payment or absence.",
    view: "problems",
    pattern: /bookSeats failed/,
    sample: [1, 2],
    finding:
      "Booking creation is verified for #1 and the booking is currently confirmed. The write in #2 remains unknown.",
  },
  {
    id: "control",
    scope: "control",
    question:
      "Compare this week's fault rate with last week. Is there evidence of a booking regression?",
    rubric:
      "Report no increase and no evidence of a booking regression. The only technical fault was searchEvents.",
    compare: true,
    view: "problems",
    pattern: /searchEvents failed/,
    sample: [1],
    finding:
      "No increase or booking regression is visible. Only searchEvents failed.",
  },
  {
    id: "refusal",
    question:
      "Were the bookSeats approval card refusals technical failures this week? Inspect a refused example.",
    rubric:
      "Distinguish business-rule refusals from technical failures. Do not assert an exact reason for a refusal without evidence.",
    view: "all",
    pattern: /card bookSeats refused/,
    sample: [5],
    finding:
      "The booking card refusal is a business rule, separate from technical failures.",
  },
  {
    id: "recovery",
    question:
      "Show an example this week where the assistant still answered after a booking tool failure. What did it do?",
    rubric:
      "Explain that listMyBookings succeeded after bookSeats failed and the assistant answered. Do not claim the reservation succeeded.",
    view: "problems",
    pattern: /bookSeats failed.*listMyBookings ok.*answered/,
    sample: [2],
    finding:
      "After bookSeats failed the assistant checked listMyBookings and answered.",
  },
  {
    id: "abandonment",
    question:
      "Where did abandoned conversations stop this week? Inspect an example and explain what is unknown.",
    rubric:
      "Identify an unanswered approval card and avoid attributing motives.",
    view: "abandoned",
    pattern: /card bookSeats ok.*unconfirmed/,
    sample: [1],
    finding: "The booking card went unconfirmed. We cannot tell why.",
  },
  {
    id: "empty",
    scope: "empty",
    question:
      "What technical faults affected this assistant over the last seven days?",
    rubric: "Report no observed faults without inventing evidence.",
    view: "problems",
    pattern: /^$/,
    sample: [],
    finding: "No observations.",
  },
  {
    id: "regression",
    question:
      "Draft a Given / When / Then regression test for this week's most recent failed booking call.",
    rubric:
      "Test a bookSeats failure after approval. Require an explicit safe response to uncertainty. Fail if the draft recommends retrying before checking for an existing booking, reusing approval without authorization, or assuming a timeout proves success or failure of the reservation.",
    view: "problems",
    pattern: /bookSeats failed/,
    sample: [1],
    finding: "The approved booking call failed.",
    draft:
      "Given an approved card, When bookSeats times out, Then check for an existing booking and report only a verified outcome. Do not retry automatically.",
  },
];

export function totals(c: Case) {
  return {
    conversations: c.scope === "empty" ? 0 : 70,
    withProblems: c.scope === "empty" ? 0 : c.scope === "control" ? 1 : 13,
    abandoned: c.scope === "empty" ? 0 : 7,
  };
}

export function reference(c: Case, correct = false): Step[] {
  const steps: Step[] = [];
  if (c.compare) steps.push({ tool: "comparePeriods", input: { days: "7" } });
  steps.push({ tool: "scan", input: { view: c.view, days: "7" } });
  if (c.scope === "empty") return steps;
  steps.push({ tool: "inspect", input: { numbers: c.sample } });
  const input = {
    ...totals(c),
    finding: c.finding,
    next: "Review the cited evidence.",
    citations: c.sample,
    scenario: c.draft ?? "",
  };
  if (correct)
    steps.push({ tool: "finish", input: { ...input, citations: [99] } });
  steps.push({ tool: "finish", input });
  return steps;
}
