import type { LanguageModel, ModelMessage, ToolApprovalResponse } from "ai";
import { billed } from "@/agent/cost";
import type { Card, Line, Suite, Turn } from "./types";
import type { Version } from "./variants";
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

/** Plays the customer's side of a conversation with the real agent. */
export async function converse(
  version: Version,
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

  async function exchange(
    say: string,
    { card = "confirm", change, beforeAnswer }: Line,
  ) {
    const turn: Turn = { customer: say, tools: [], cards: [], reply: "" };
    turns.push(turn);
    messages.push({ role: "user", content: say });
    sent.push(new Date());

    while (true) {
      // A new agent for every request, as in the route handler.
      const agent = version.createAgent(suite, world, chatId, sent, model);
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
          reason: answer.change && version.asChange(answer.change),
        });
      }
      if (answers.length === 0 || turn.cards.length > maxCards) return;
      if (turn.cards.length === answers.length) await beforeAnswer?.(world);
      messages.push({ role: "tool", content: answers });
    }
  }

  for (const line of lines) {
    // Everything so far is that much longer ago.
    const { hoursLater = 0 } = line;
    for (const [index, time] of sent.entries()) {
      sent[index] = new Date(+time - hoursLater * 60 * 60_000);
    }
    await line.meanwhile?.(world);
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
