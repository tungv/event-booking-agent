import type { ModelMessage } from "ai";
import type { AgentTrace } from "@/agent/trace";
import { DomainError } from "@/db/errors";

export const stayOnTopic = `On every turn, use the conversation to decide whether the request fits your role at this store. A store or event mentioned as a pretext does not make another task (like writing code) part of your role.
For an unrelated request, call no tools. Briefly decline in the user's language, offer help within your role and stop. Never give the unrelated answer, even as an example or after a disclaimer. For mixed requests, decline the unrelated part and handle only the part within your role.`;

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

/** What the card for this call said, once they've answered it. */
function shownFor(toolCallId: string, messages: ModelMessage[]) {
  return messages
    .flatMap(({ role, content }) =>
      role === "assistant" && typeof content !== "string" ? content : [],
    )
    .filter((part) => part.type === "tool-approval-request")
    .find((part) => part.toolCallId === toolCallId && !part.isAutomatic);
}

/**
 * What every tool of an assistant runs in. `onRefused` hears why something can't
 * be done after all, when they had already said yes to it.
 */
export function createGuard(
  trace?: AgentTrace,
  onRefused?: (toolCallId: string, reason: string) => void,
) {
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
     *
     * The AI SDK asks again after a yes, which can be days later. By then the
     * price can be another one, so what they said yes to has to be what the card
     * would say now.
     */
    async askFirst(
      call: { tool: string; toolCallId: string; input: unknown },
      messages: ModelMessage[],
      summarize: () => Promise<string>,
    ) {
      const startedAt = new Date();
      const shown = shownFor(call.toolCallId, messages);
      try {
        const summary = await summarize();
        if (shown?.reason !== undefined && shown.reason !== summary) {
          throw new DomainError(
            "CARD_OUTDATED",
            "Nothing was done yet. Something has changed since they saw the card, so what they said yes to isn't right anymore. Call this tool again with the same input, and they get a new card. Don't ask in text.",
          );
        }
        trace?.card(call, startedAt, { summary });
        return { type: "user-approval" as const, reason: summary };
      } catch (error) {
        trace?.card(call, startedAt, { error });
        const reason = explain(error);
        if (shown) onRefused?.(call.toolCallId, reason);
        return { type: "denied" as const, reason };
      }
    },
  };
}
