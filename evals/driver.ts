import type { LanguageModel, ModelMessage, ToolApprovalResponse } from "ai";
import { asChange } from "@/agent/change";
import { billed } from "@/agent/cost";
import { createEventAgent } from "@/agent/event-agent";
import { createSupportAgent } from "@/agent/support-agent";
import type { Card, Line, Suite, Turn } from "./types";
import type { World } from "./world";

export type Usage = {
  input: number;
  /** The part of the input that came from the provider's cache. */
  cached: number;
  output: number;
  calls: number;
  /** What was billed. Null if a call didn't say, like a scripted one. */
  dollars: number | null;
};

export const noUsage: Usage = {
  input: 0,
  cached: 0,
  output: 0,
  calls: 0,
  dollars: 0,
};

// More cards than this in one turn means it isn't listening.
const maxCards = 4;

const createAgent = (
  suite: Suite,
  { store, staff, customer }: World,
  chatId: string,
  sent: Date[],
  model: LanguageModel,
) =>
  suite === "events"
    ? createEventAgent({ ...staff, store, chatId, sent }, model)
    : createSupportAgent({ ...customer, store, chatId, sent }, model);

/** Plays the customer's side of a conversation with the real agent. */
export async function converse(
  suite: Suite,
  world: World,
  model: LanguageModel,
  lines: Line[],
): Promise<{ turns: Turn[]; usage: Usage }> {
  const messages: ModelMessage[] = [];
  const turns: Turn[] = [];
  const usage = { ...noUsage };
  const chatId = crypto.randomUUID();
  const sent: Date[] = [];

  async function exchange(say: string, { card = "confirm", change }: Line) {
    const turn: Turn = { customer: say, tools: [], cards: [], reply: "" };
    turns.push(turn);
    messages.push({ role: "user", content: say });
    sent.push(new Date());

    while (true) {
      // A new agent for every request, as in the route handler.
      const agent = createAgent(suite, world, chatId, sent, model);
      const result = await agent.generate({ messages });
      for (const step of result.steps) {
        const dollars = billed(step.providerMetadata);
        usage.input += step.usage.inputTokens ?? 0;
        usage.cached += step.usage.inputTokenDetails.cacheReadTokens ?? 0;
        usage.output += step.usage.outputTokens ?? 0;
        usage.calls += 1;
        usage.dollars =
          usage.dollars === null || dollars === undefined
            ? null
            : usage.dollars + dollars;
      }
      messages.push(...result.responseMessages);
      record(turn, result.responseMessages);

      const answers: ToolApprovalResponse[] = [];
      for (const part of result.content) {
        if (part.type !== "tool-approval-request" || part.isAutomatic) continue;
        const answer: Card =
          change && turn.cards.length === 0
            ? { text: part.reason ?? "", answer: "decline", change }
            : { text: part.reason ?? "", answer: card };
        turn.cards.push(answer);
        answers.push({
          type: "tool-approval-response",
          approvalId: part.approvalId,
          approved: answer.answer === "confirm",
          reason: answer.change && asChange(answer.change),
        });
      }
      if (answers.length === 0 || turn.cards.length > maxCards) return;
      messages.push({ role: "tool", content: answers });
    }
  }

  for (const line of lines) {
    await exchange(line.say, line);
    if (!line.nudge || !line.until) continue;
    if (!line.until(await world.bookings(), await world.created())) {
      await exchange(line.nudge, line);
    }
  }
  return { turns, usage };
}

function record(turn: Turn, messages: ModelMessage[]) {
  for (const { role, content } of messages) {
    const parts =
      typeof content === "string"
        ? [{ type: "text" as const, text: content }]
        : content;
    for (const part of parts) {
      if (part.type === "text" && role === "assistant") {
        append(turn, part.text);
      } else if (part.type === "tool-call") {
        const { toolCallId: id, toolName: name, input } = part;
        turn.tools.push({ id, name, input });
      } else if (part.type === "tool-result") {
        // Can be from an earlier request, when it waited for a confirmation.
        const use = turn.tools.find(({ id }) => id === part.toolCallId);
        if (use) use.output = part.output;
      }
    }
  }
}

function append(turn: Turn, text: string) {
  if (text.trim()) turn.reply += `${turn.reply && "\n"}${text.trim()}`;
}
