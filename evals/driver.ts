import type { LanguageModel, ModelMessage, ToolApprovalResponse } from "ai";
import { createSupportAgent } from "@/agent/support-agent";
import type { Line, Turn } from "./types";
import type { World } from "./world";

export type Usage = { input: number; output: number; calls: number };

// More cards than this in one turn means it isn't listening.
const maxCards = 4;

/** Plays the customer's side of a conversation with the real agent. */
export async function converse(
  world: World,
  model: LanguageModel,
  lines: Line[],
): Promise<{ turns: Turn[]; usage: Usage }> {
  const messages: ModelMessage[] = [];
  const turns: Turn[] = [];
  const usage: Usage = { input: 0, output: 0, calls: 0 };

  async function exchange(say: string, card: Line["card"] = "confirm") {
    const turn: Turn = { customer: say, tools: [], cards: [], reply: "" };
    turns.push(turn);
    messages.push({ role: "user", content: say });

    while (true) {
      // A new agent for every request, as in the route handler.
      const agent = createSupportAgent(
        { ...world.customer, store: world.store },
        model,
      );
      const result = await agent.generate({ messages });
      usage.input += result.usage.inputTokens ?? 0;
      usage.output += result.usage.outputTokens ?? 0;
      usage.calls += result.steps.length;
      messages.push(...result.responseMessages);
      record(turn, result.responseMessages);

      const answers: ToolApprovalResponse[] = [];
      for (const part of result.content) {
        if (part.type !== "tool-approval-request" || part.isAutomatic) continue;
        turn.cards.push({ text: part.reason ?? "", answer: card });
        answers.push({
          type: "tool-approval-response",
          approvalId: part.approvalId,
          approved: card === "confirm",
        });
      }
      if (answers.length === 0 || turn.cards.length > maxCards) return;
      messages.push({ role: "tool", content: answers });
    }
  }

  for (const line of lines) {
    await exchange(line.say, line.card);
    if (line.nudge && line.until && !line.until(await world.bookings())) {
      await exchange(line.nudge, line.card);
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
