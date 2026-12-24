import type { Conversation, Run, RunStatus, Step } from "@/data/traces";

/** What a step holds, as far as it can be trusted to have a shape. */
type Data = Record<string, unknown>;
const data = (value: unknown): Data =>
  typeof value === "object" && value !== null ? (value as Data) : {};
const string = (value: unknown) => (typeof value === "string" ? value : "");

export const runLabel: Record<RunStatus, string> = {
  running: "In progress",
  answered: "Answered",
  waiting: "Asked to confirm",
  step_limit: "Ran out of steps",
  token_limit: "Cut short",
  failed: "Failed",
  left: "Customer left",
  lost: "Never finished",
};

/** For the endings that don't explain themselves. */
export const runHint: Partial<Record<RunStatus, string>> = {
  step_limit: "It kept using tools and stopped at the limit without an answer.",
  token_limit: "The answer reached the token limit and stopped mid-sentence.",
  lost: "The server stopped before the run could end, most likely on its time limit.",
};

export const customerText = (step: Step) => string(data(step.output).text);
export const modelText = (step: Step) => string(data(step.output).text);
export const modelReasoning = (step: Step) =>
  string(data(step.output).reasoning);
export const cardSummary = (step: Step) => string(data(step.output).summary);
export const wasApproved = (step: Step) => data(step.output).approved === true;
export const wasRetry = (step: Step) => data(step.output).retry === true;

const count = (value: unknown, one: string, many = `${one}s`) =>
  Array.isArray(value)
    ? `${value.length} ${value.length === 1 ? one : many}`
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
      return `${query ? `Searched events for “${query}”` : "Looked at all events"}${found && `, found ${found}`}`;
    }
    case "getEventDetails":
      return `Read about ${string(output.title) || string(input.slug) || "an event"}`;
    case "listMyBookings": {
      const found = count(output.bookings, "booking");
      return `Looked up their bookings${found && `, found ${found}`}`;
    }
    case "bookSeats":
      return worked ? "Made the booking" : "Tried to make the booking";
    case "changeBooking":
      return `${worked ? "Changed" : "Tried to change"} booking${booking}`;
    case "cancelBooking":
      return `${worked ? "Cancelled" : "Tried to cancel"} booking${booking}`;
    case "requestRefund":
      return `${worked ? "Asked" : "Tried to ask"} for a refund of booking${booking}`;
    default:
      return `Used ${step.tool || "a tool"}`;
  }
}

export function duration(ms: number | null): string {
  if (ms === null) return "–";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

/** The message, without the stack trace that follows it. */
export const firstLine = (error: string) => error.split("\n", 1)[0];

export const tokensOf = (run: Run) =>
  run.steps.reduce((sum, s) => sum + s.inputTokens + s.outputTokens, 0);

// ---------------------------------------------------------------------------
// The same conversation as plain text, for a coding agent

const json = (value: unknown) => JSON.stringify(value) ?? "null";
const indent = (text: string) => text.replaceAll("\n", "\n    ");

function stepText(step: Step): string {
  const { kind, status, tool, error, durationMs } = step;
  const took = `(${duration(durationMs)})`;
  const problem = error && `\n    ${status}: ${indent(error)}`;
  switch (kind) {
    case "customer":
      return tool
        ? `CUSTOMER ${wasApproved(step) ? "confirmed" : "declined"} ${tool}`
        : `CUSTOMER${wasRetry(step) ? " (tried again)" : ""}: ${indent(customerText(step))}`;
    case "model": {
      const reasoning = modelReasoning(step);
      const output = data(step.output);
      return [
        `MODEL ${took} ${step.inputTokens} tokens in, ${step.outputTokens} out${status === "ok" ? `, ${string(output.finishReason)}` : `, ${status}`}`,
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
  const runs = conversation.runs.map((run, index) => {
    const took = run.endedAt
      ? duration(run.endedAt.getTime() - run.startedAt.getTime())
      : "no end";
    return [
      `## Run ${index + 1}: ${run.status} (${took})`,
      `started ${run.startedAt.toISOString()}, model ${run.model}, release ${run.release || "local"}`,
      ...(run.error ? [`error: ${indent(run.error)}`] : []),
      "",
      ...run.steps.map((step, at) => `${at + 1}. ${stepText(step)}`),
    ].join("\n");
  });
  return `# Conversation ${conversation.id}\n\n${runs.join("\n\n")}`;
}
