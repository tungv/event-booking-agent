import "server-only";
import type {
  LanguageModel,
  LanguageModelUsage,
  ProviderMetadata,
  Telemetry,
} from "ai";
import { z } from "zod";
import { changeIn } from "@/agent/change";
import { billed } from "@/agent/cost";
import { addStep, endRun, type NewStep, startRun } from "@/data/traces";
import { DomainError } from "@/db/errors";
import type { AgentName, AgentRunStatus, AgentStepKind } from "@/db/schema";
import { maskFor } from "@/lib/mask";

const longestText = 10_000;
/**
 * Fields that hold a customer's own words to the store, like an allergy. And the
 * link to their checkout, which works for whoever has it.
 */
const privateFields = new Set(["note", "reason", "payLink"]);
/** The same link, where someone or the model wrote it out. */
const payLink = /https?:\/\/[^\s"'<>]*\/invoices\/[^\s"'<>)]+/gi;
/** How long to wait for a tool that's still busy after they have left. */
const patience = 5_000;

type End = Partial<
  Pick<
    NewStep,
    | "status"
    | "output"
    | "error"
    | "inputTokens"
    | "cachedInputTokens"
    | "outputTokens"
    | "costUsd"
  >
>;
type Step = { id: string; end: (result: End) => void; ended: Promise<void> };

export type AgentTrace = ReturnType<typeof startTrace>;

/**
 * Records one run of an assistant: what the person said, each answer of the
 * model, each card and each tool call. Plug `telemetry` into the agent, and
 * call `close` when the response has ended, whichever way it did.
 *
 * Every step is saved when it ends, in a transaction of its own. A booking that
 * is refused rolls back and its trace doesn't, and a function that's killed
 * leaves the steps up to then. Saving never delays or breaks the conversation.
 *
 * The person's name, email addresses, phone numbers and notes are taken out
 * before anything is saved, so nobody who reads a trace can see them.
 */
export function startTrace({
  agent,
  tenant,
  accountId,
  person,
  chatId,
  model,
  lastMessage,
  retry = false,
  signal,
}: {
  agent: AgentName;
  tenant: { storeId: string; userId: string | null };
  /** Whoever is asking, a customer or someone from staff. */
  accountId: string;
  /** Only to recognise the name and take it out. */
  person: { name: string; storeName: string };
  chatId: string;
  model: LanguageModel;
  /** The newest message only. The rest is the browser's word for what happened. */
  lastMessage: unknown;
  retry?: boolean;
  signal?: AbortSignal;
}) {
  const storable = storableFor(
    maskFor(person, agent === "event" ? "[staff]" : "[customer]"),
  );
  const runId = crypto.randomUUID();
  const startedAt = new Date();
  const steps = new Set<Step>();
  const tools = new Map<string, Step>();
  // What attempt() caught, by tool call. The AI SDK only sees a normal result.
  const caught = new Map<string, unknown>();
  let modelStep: Step | undefined;
  let position = 0;
  let outcome:
    | { status: Exclude<AgentRunStatus, "running">; error: string }
    | undefined;
  let lastError: unknown;
  let closed = false;

  let saving = Promise.resolve();
  function save(write: () => Promise<void>) {
    saving = saving.then(write).catch((error) => {
      console.error("Couldn't save part of the assistant's trace.", error);
    });
  }

  function begin(
    kind: AgentStepKind,
    details: Pick<NewStep, "tool" | "toolCallId" | "input"> = {},
    at = new Date(),
  ): Step {
    const place = position++;
    const { promise, resolve } = Promise.withResolvers<void>();
    const step: Step = {
      id: crypto.randomUUID(),
      ended: promise,
      end(result) {
        if (!steps.delete(step) || closed) return;
        const durationMs = Math.max(0, Date.now() - at.getTime());
        save(() =>
          addStep(tenant, runId, {
            id: step.id,
            kind,
            position: place,
            startedAt: at,
            durationMs,
            ...details,
            ...result,
            input: storable(details.input),
            output: storable(result.output),
            error: storable(result.error ?? ""),
          }),
        );
        resolve();
      },
    };
    steps.add(step);
    return step;
  }

  const answers = answersIn(lastMessage);
  const confirmed = new Map(
    answers
      .filter((answer) => answer.approved)
      .map(({ toolCallId }) => [toolCallId, Promise.withResolvers<void>()]),
  );
  const text = textIn(lastMessage);
  const fromPerson: NewStep[] = [
    ...answers.map(({ tool, toolCallId, approved, change }) => ({
      tool,
      toolCallId,
      output: { approved, ...(change && { text: change }) },
    })),
    ...(text ? [{ output: { text, ...(retry && { retry }) } }] : []),
  ].map((step) => ({
    ...step,
    kind: "customer",
    position: position++,
    output: storable(step.output),
    startedAt,
  }));
  save(() =>
    startRun(
      tenant,
      { accountId, agent, chatId },
      {
        id: runId,
        model: typeof model === "string" ? model : model.modelId,
        release: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
        startedAt,
      },
      fromPerson,
    ),
  );

  function endModel(result: {
    content: ReadonlyArray<{ type: string }>;
    finishReason: string;
    usage: LanguageModelUsage;
    providerMetadata?: ProviderMetadata;
  }) {
    modelStep?.end({
      status: result.finishReason === "error" ? "failed" : "ok",
      output: {
        text: joined(result.content, "text"),
        reasoning: joined(result.content, "reasoning"),
        finishReason: result.finishReason,
      },
      inputTokens: result.usage.inputTokens ?? 0,
      cachedInputTokens: result.usage.inputTokenDetails.cacheReadTokens,
      outputTokens: result.usage.outputTokens ?? 0,
      costUsd: billed(result.providerMetadata),
    });
    modelStep = undefined;
    // Calls to tools that don't exist, or with input that doesn't fit. They
    // never run, so this is the only sign of them.
    for (const part of result.content) {
      if (part.type !== "tool-call" || !("invalid" in part && part.invalid)) {
        continue;
      }
      const call = part as unknown as {
        toolName: string;
        toolCallId: string;
        input: unknown;
        error?: unknown;
      };
      begin("tool", {
        tool: call.toolName,
        toolCallId: call.toolCallId,
        input: call.input,
      }).end({ status: "failed", error: describe(call.error) });
    }
  }

  const telemetry: Telemetry = {
    onStepStart() {
      if (outcome?.status !== "usage_limit") modelStep = begin("model");
    },
    onLanguageModelCallEnd: endModel,
    onStepEnd(event) {
      if (modelStep) endModel(event);
    },
    onStepError({ error }) {
      if (signal?.aborted) return;
      modelStep?.end({ status: "failed", error: describe(error) });
      modelStep = undefined;
    },
    onToolExecutionStart({ toolCall }) {
      const { toolName: tool, toolCallId, input } = toolCall;
      tools.set(toolCallId, begin("tool", { tool, toolCallId, input }));
    },
    onToolExecutionEnd({ toolCall, toolOutput }) {
      const { toolCallId } = toolCall;
      const error =
        toolOutput.type === "tool-error"
          ? toolOutput.error
          : caught.get(toolCallId);
      tools.get(toolCallId)?.end({
        ...(toolOutput.type === "tool-result" && { output: toolOutput.output }),
        ...(error !== undefined && blame(error)),
      });
      confirmed.get(toolCallId)?.resolve();
    },
    onEnd(event) {
      if (!("stoppedBy" in event)) return;
      // An answer that nobody was there for isn't one.
      outcome ??= signal?.aborted
        ? { status: "left", error: "" }
        : howItEnded(event.stoppedBy, event.finishReason, lastError);
    },
    onAbort() {
      outcome ??= { status: "left", error: "" };
    },
    onError(event) {
      outcome ??= signal?.aborted
        ? { status: "left", error: "" }
        : {
            status: "failed",
            error: describe((event as { error?: unknown }).error),
          };
    },
  };

  return {
    telemetry,
    limited(reason: string) {
      outcome = { status: "usage_limit", error: reason };
    },
    toolStepId(toolCallId: string) {
      return tools.get(toolCallId)?.id;
    },

    /** An exception that a tool turned into a normal answer for the model. */
    caught(toolCallId: string, error: unknown) {
      caught.set(toolCallId, error);
    },

    /** They were asked to confirm, or the request was turned down first. */
    card(
      call: { tool: string; toolCallId: string; input: unknown },
      startedAt: Date,
      result: { summary: string } | { error: unknown },
    ) {
      const asked = "summary" in result;
      // The SDK checks again after a yes. Nobody sees a card then.
      if (asked && confirmed.has(call.toolCallId)) return;
      begin("card", call, startedAt).end(
        asked ? { output: result } : blame(result.error),
      );
      // It was possible when they were asked, and isn't anymore.
      if (!asked) confirmed.get(call.toolCallId)?.resolve();
    },

    /** Something went wrong outside the agent's own events. */
    error(error: unknown) {
      lastError = error;
    },

    /** Finishes the trace. Without this, the run looks like it was killed. */
    async close() {
      // A booking can still go through after the customer has closed the page.
      const busy = [...tools.values()].map((step) => step.ended);
      // And what they confirmed right before that may not even have started.
      if (!outcome && lastError === undefined) {
        busy.push(...[...confirmed.values()].map(({ promise }) => promise));
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.all(busy),
        new Promise((resolve) => {
          timer = setTimeout(resolve, patience);
        }),
      ]);
      clearTimeout(timer);
      for (const step of steps) step.end({ status: "unfinished" });
      closed = true;
      const end = outcome ?? {
        status: lastError === undefined ? ("left" as const) : "failed",
        error: lastError === undefined ? "" : describe(lastError),
      };
      save(() => endRun(tenant, runId, { ...end, error: storable(end.error) }));
      await saving;
    },
  };
}

function howItEnded(
  stoppedBy: string | undefined,
  finishReason: string,
  error: unknown,
): { status: Exclude<AgentRunStatus, "running">; error: string } {
  if (stoppedBy === "approval") return { status: "waiting", error: "" };
  if (stoppedBy === "stop-condition") {
    return { status: "step_limit", error: "" };
  }
  if (finishReason === "stop") return { status: "answered", error: "" };
  if (finishReason === "length") return { status: "token_limit", error: "" };
  return {
    status: "failed",
    error:
      error === undefined
        ? `The model stopped with "${finishReason}".`
        : describe(error),
  };
}

/** A rule that said no isn't a fault. Anything else that throws is. */
function blame(error: unknown): End {
  return error instanceof DomainError
    ? { status: "refused", error: error.message }
    : { status: "failed", error: describe(error) };
}

/**
 * The root cause on the first line, which is all that lists show. Then where it
 * came from, and the errors it was wrapped in, like Drizzle's "Failed query".
 */
export function describe(error: unknown): string {
  const chain: string[] = [];
  let next = error;
  for (let depth = 0; next != null && depth < 5; depth++) {
    if (!(next instanceof Error)) {
      chain.unshift(typeof next === "string" ? next : JSON.stringify(next));
      break;
    }
    const { name, message, stack = "" } = next;
    // The stack repeats the message first, and that can have lines of its own.
    const where = stack
      .slice(stack.indexOf(message) + message.length)
      .split("\n")
      .filter((line) => /^\s+at /.test(line));
    // Drizzle adds the values of a query, which can be what a customer wrote.
    const safe = message.replace(/\nparams: [\s\S]*$/, "");
    chain.unshift([`${name}: ${safe}`, ...where.slice(0, 8)].join("\n"));
    next = next.cause;
  }
  return chain.join("\nWhich caused ") || "Unknown error";
}

/** Makes a value safe to keep: without personal details, and not too long. */
function storableFor(mask: (text: string) => string) {
  return <T>(value: T): T => {
    if (value === undefined) return value;
    return JSON.parse(
      JSON.stringify(value, (key, inner) => {
        if (typeof inner !== "string") return inner;
        if (privateFields.has(key) && inner) {
          return `[${key}, ${inner.length} characters]`;
        }
        // Postgres refuses null characters and broken surrogate pairs. They go
        // first, or one inside an address would hide it from the mask.
        const text = mask(
          inner
            .toWellFormed()
            .replaceAll("\0", "")
            .replace(payLink, "[payLink]"),
        );
        return text.length > longestText
          ? `${text.slice(0, longestText).toWellFormed()}… (cut)`
          : text;
      }),
    );
  };
}

function joined(content: ReadonlyArray<{ type: string }>, type: string) {
  return content
    .flatMap((part) =>
      part.type === type && "text" in part ? [String(part.text)] : [],
    )
    .join("\n")
    .trim();
}

// The browser sends these, so nothing about their shape is certain.
const userMessage = z.object({
  role: z.literal("user"),
  parts: z.array(z.unknown()),
});
const textPart = z.object({ type: z.literal("text"), text: z.string() });
const assistantMessage = z.object({
  role: z.literal("assistant"),
  parts: z.array(z.unknown()),
});
const answerPart = z.object({
  type: z.string().startsWith("tool-"),
  toolCallId: z.string(),
  state: z.literal("approval-responded"),
  approval: z.object({
    approved: z.boolean(),
    reason: z.string().optional().catch(undefined),
  }),
});

function textIn(message: unknown): string {
  const parsed = userMessage.safeParse(message);
  if (!parsed.success) return "";
  return parsed.data.parts
    .flatMap((part) => textPart.safeParse(part).data?.text ?? [])
    .join("\n");
}

function answersIn(message: unknown) {
  const parsed = assistantMessage.safeParse(message);
  if (!parsed.success) return [];
  return parsed.data.parts.flatMap((part) => {
    const answer = answerPart.safeParse(part).data;
    if (!answer) return [];
    const { approved, reason } = answer.approval;
    return {
      tool: answer.type.slice("tool-".length),
      toolCallId: answer.toolCallId,
      approved,
      // What they typed instead of pressing a button.
      change: approved || !reason ? undefined : changeIn(reason),
    };
  });
}
