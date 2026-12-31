import type {
  Conversation,
  Run,
  RunStatus,
  Step,
  TraceStats,
} from "@/data/traces";
import type { AgentName } from "@/db/schema";
import { formatCount } from "@/lib/format";

/** What a step holds, as far as it can be trusted to have a shape. */
type Data = Record<string, unknown>;
const data = (value: unknown): Data =>
  typeof value === "object" && value !== null ? (value as Data) : {};
const string = (value: unknown) => (typeof value === "string" ? value : "");

/** Only a receipt committed with this exact tool execution proves a write. */
export function bookingOutcome(step: Step) {
  if (step.kind !== "tool" || step.tool !== "bookSeats") return "";
  const statuses = step.bookingStatuses;
  if (!statuses?.length)
    return "Booking outcome unknown. Check before retrying.";
  return `Booking creation verified. Current status · ${statuses.join(", ")}.`;
}

export const agentLabel: Record<AgentName, string> = {
  support: "Customer assistant",
  event: "Event assistant",
};

/** Who an assistant talks to. */
export const personLabel: Record<AgentName, string> = {
  support: "Customer",
  event: "Staff",
};

export const runLabel: Record<RunStatus, string> = {
  running: "In progress",
  answered: "Answered",
  waiting: "Asked to confirm",
  usage_limit: "Usage limit",
  step_limit: "Ran out of steps",
  token_limit: "Cut short",
  failed: "Failed",
  left: "Left early",
  unconfirmed: "Never confirmed",
  lost: "Never finished",
};

/** For the endings that don't explain themselves. */
export const runHint: Partial<Record<RunStatus, string>> = {
  step_limit: "It kept using tools and stopped at the limit without an answer.",
  token_limit: "The answer reached the token limit and stopped mid-sentence.",
  lost: "The server stopped before the run could end, most likely on its time limit.",
};

/** What they wrote, also if that was to have a card changed. */
export const customerText = (step: Step) => string(data(step.output).text);
export const modelText = (step: Step) => string(data(step.output).text);
export const modelReasoning = (step: Step) =>
  string(data(step.output).reasoning);
export const cardSummary = (step: Step) => string(data(step.output).summary);
export const wasApproved = (step: Step) => data(step.output).approved === true;
export const wasRetry = (step: Step) => data(step.output).retry === true;

const count = (value: unknown, one: string, many = `${one}s`) =>
  Array.isArray(value)
    ? `${formatCount(value.length)} ${value.length === 1 ? one : many}`
    : "";

/** What a tool did, in a sentence that staff can read. */
export function toolSentence(step: Step): string {
  const input = data(step.input);
  const output = data(step.output);
  const reference = string(input.reference);
  const booking = reference ? ` ${reference}` : "";
  const worked = step.status === "ok";
  switch (step.tool) {
    case "searchEvents": {
      const query = string(input.query);
      const found = count(output.events, "event");
      if (query && output.hint) {
        return `Searched events for “${query}”, found none and got ${found} to suggest`;
      }
      return `${query ? `Searched events for “${query}”` : "Looked at all events"}${found && `, found ${found}`}`;
    }
    case "getEventDetails":
      return `Read about ${string(output.title) || string(input.slug) || "an event"}`;
    case "listMyBookings": {
      const found = count(output.bookings, "booking");
      return `Looked up their bookings${found && `, found ${found}`}`;
    }
    case "bookSeats": {
      if (!worked) return "Tried to make the booking";
      const several = count(output.bookings, "booking");
      // Traces from before it could book several dates have only one, elsewhere.
      return `Made ${several && several !== "1 booking" ? several : "the booking"}`;
    }
    case "changeBooking":
      return `${worked ? "Changed" : "Tried to change"} booking${booking}`;
    case "cancelBooking":
      return `${worked ? "Cancelled" : "Tried to cancel"} booking${booking}`;
    case "requestRefund":
      return `${worked ? "Asked" : "Tried to ask"} for a refund of booking${booking}`;
    case "lookUpStore":
      return "Looked at the store’s hosts and events";
    case "readReport": {
      const [from, until] = [string(input.from), string(input.until)];
      const days = from === until ? from : `${from} to ${until}`;
      return `${worked ? "Read" : "Tried to read"} the numbers of ${days}`;
    }
    case "manageStore":
      return worked
        ? "Changed an event or host"
        : "Tried to change an event or host";
    case "checkSchedule":
      return "Checked a host’s schedule";
    case "reviewQueue":
      return "Reviewed the booking queue";
    case "createHost":
      return worked ? "Added a host" : "Tried to add a host";
    case "createEvent": {
      const title = string(input.title);
      return `${worked ? "Created" : "Tried to create"} ${title ? `“${title}”` : "an event"}`;
    }
    default:
      return `Used ${step.tool || "a tool"}`;
  }
}

export function duration(ms: number | null): string {
  if (ms === null) return "–";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
  const seconds = Math.round(ms / 1000);
  return `${formatCount(Math.floor(seconds / 60))} min ${seconds % 60} s`;
}

/** The message, without the stack trace that follows it. */
export const firstLine = (error: string) =>
  formatQuantities(error.split("\n", 1)[0]);

// Only group quantities with a unit. Preserve trace IDs, dates and raw payloads.
export function formatQuantities(text: string) {
  return text.replace(
    /(?<![\w.,#-])(\d{4,})(?=(?:\.\d+)?\s*(?:ms|milliseconds?|seconds?|minutes?|tokens?|conversations?|calls?|runs?|errors?|failures?|faults?|requests?|refusals?|bookings?|traces?|times?)\b)/gi,
    (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ","),
  );
}

export const tokensOf = (run: Run) =>
  run.steps.reduce((sum, s) => sum + s.inputTokens + s.outputTokens, 0);

/** What a run was billed at. Null if that's not known for all of its answers. */
export function costOf(run: Run): number | null {
  const answers = run.steps.filter(
    (step) => step.kind === "model" && step.status === "ok",
  );
  if (answers.length === 0 || answers.some((step) => step.costUsd === null)) {
    return null;
  }
  return run.steps.reduce((sum, step) => sum + (step.costUsd ?? 0), 0);
}

/** An answer costs a fraction of a cent, so small amounts keep two digits. */
export function dollars(usd: number | null): string {
  if (usd === null) return "–";
  const digits =
    usd < 1
      ? { maximumSignificantDigits: 2 }
      : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return `US$${usd.toLocaleString("en-AU", digits)}`;
}

/** All conversations were paid for, also the ones that led nowhere. */
export const costPerResolved = ({ cost }: Pick<TraceStats, "cost">) =>
  cost.resolved > 0 ? cost.usd / cost.resolved : null;

// ---------------------------------------------------------------------------
// The same conversation as plain text, for a coding agent

const json = (value: unknown) => JSON.stringify(value) ?? "null";
const indent = (text: string) => text.replaceAll("\n", "\n    ");

function stepText(step: Step, person: string): string {
  const { kind, status, tool, error, durationMs } = step;
  const took = `(${duration(durationMs)})`;
  const problem = error && `\n    ${status}: ${indent(error)}`;
  switch (kind) {
    case "customer":
      if (!tool) {
        return `${person}${wasRetry(step) ? " (tried again)" : ""}: ${indent(customerText(step))}`;
      }
      if (wasApproved(step)) return `${person} confirmed ${tool}`;
      return customerText(step)
        ? `${person} asked to change ${tool}: ${indent(customerText(step))}`
        : `${person} declined ${tool}`;
    case "model": {
      const reasoning = modelReasoning(step);
      const output = data(step.output);
      const cached =
        step.cachedInputTokens === null
          ? ""
          : ` (${formatCount(step.cachedInputTokens)} cached)`;
      const cost = step.costUsd === null ? "" : `, ${dollars(step.costUsd)}`;
      return [
        `MODEL ${took} ${formatCount(step.inputTokens)} tokens in${cached}, ${formatCount(step.outputTokens)} out${cost}${status === "ok" ? `, ${string(output.finishReason)}` : `, ${status}`}`,
        reasoning && `    reasoning: ${indent(reasoning)}`,
        modelText(step) && `    said: ${indent(modelText(step))}`,
      ]
        .filter(Boolean)
        .join("\n")
        .concat(problem);
    }
    case "card":
      return status === "ok"
        ? `CARD for ${tool} ${took}: ${indent(cardSummary(step))}\n    input: ${json(step.input)}`
        : `CARD for ${tool} not shown ${took}\n    input: ${json(step.input)}${problem}`;
    case "tool":
      return `TOOL ${tool} ${took} ${status}\n    input: ${json(step.input)}\n    output: ${json(step.output)}${problem}`;
  }
}

export function conversationText(conversation: Conversation): string {
  const { agent } = conversation;
  const person = personLabel[agent].toUpperCase();
  const runs = conversation.runs.map((run, index) => {
    const took = run.endedAt
      ? duration(run.endedAt.getTime() - run.startedAt.getTime())
      : "no end";
    return [
      `## Run ${index + 1}: ${run.status} (${took})`,
      `started ${run.startedAt.toISOString()}, model ${run.model}, release ${run.release || "local"}`,
      ...(run.error ? [`error: ${indent(run.error)}`] : []),
      "",
      ...run.steps.map((step, at) => `${at + 1}. ${stepText(step, person)}`),
    ].join("\n");
  });
  return `# Conversation ${conversation.id} with the ${agentLabel[agent].toLowerCase()} (src/agent/${agent}-agent.ts)\n\n${runs.join("\n\n")}`;
}
