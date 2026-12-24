import type { ModelMessage } from "ai";
import type { AgentTrace } from "@/agent/trace";
import { DomainError } from "@/db/errors";

const failure = "That failed on our side. Nothing was changed.";

/** What the model may know about an error. Only expected ones explain themselves. */
function explain(error: unknown): string {
  if (error instanceof DomainError) return error.message;
  console.error(error);
  return failure;
}

/**
 * The calls they said no to, if they haven't said anything since. Some models
 * put up the same card again, however often they're told not to: a "no" without
 * a reason looks like a fault to them. A change that they typed is a reason.
 */
export function declined(messages: ModelMessage[]) {
  const asked = messages.findLastIndex(({ role }) => role === "user");
  const since = messages.slice(asked + 1);
  const refused = new Set(
    since
      .flatMap((message) => (message.role === "tool" ? message.content : []))
      .filter((part) => part.type === "tool-result")
      .filter(
        ({ output }) => output.type === "execution-denied" && !output.reason,
      )
      .map(({ toolCallId }) => toolCallId),
  );
  return since
    .flatMap(({ role, content }) =>
      role === "assistant" && typeof content !== "string" ? content : [],
    )
    .filter((part) => part.type === "tool-call")
    .filter(({ toolCallId }) => refused.has(toolCallId));
}

/** What every tool of an assistant runs in. */
export function createGuard(trace?: AgentTrace) {
  return {
    /**
     * Turns expected refusals into something the model can explain. To the AI
     * SDK that's a tool that worked, so the trace has to hear about it from here.
     */
    async attempt<T>(
      { toolCallId }: { toolCallId: string },
      run: () => Promise<T>,
    ) {
      try {
        return await run();
      } catch (error) {
        trace?.caught(toolCallId, error);
        return { error: explain(error) };
      }
    },

    /**
     * Asks the person to confirm, in words that `summarize` writes from what
     * will be saved. The model's own description of what it's about to do is
     * never what they approve.
     *
     * `summarize` also has the database rehearse it. What that would refuse,
     * like more seats than are left, goes back to the model instead of asking
     * for a yes it can't honor.
     */
    async askFirst(
      call: { tool: string; toolCallId: string; input: unknown },
      summarize: () => Promise<string>,
    ) {
      const startedAt = new Date();
      try {
        const summary = await summarize();
        trace?.card(call, startedAt, { summary });
        return { type: "user-approval" as const, reason: summary };
      } catch (error) {
        trace?.card(call, startedAt, { error });
        return { type: "denied" as const, reason: explain(error) };
      }
    },
  };
}
