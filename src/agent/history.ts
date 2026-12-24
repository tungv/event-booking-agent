/**
 * Keeps the start of every prompt the same, because each step sends the whole
 * conversation again. Providers charge a tenth for what they've seen before, up
 * to the first difference. Claude can also refuse a request when something
 * changed before a thought of its own.
 *
 * So the instructions are the same for everyone at a store, and who is asking
 * and when is in their messages. Once sent, a message never changes.
 */
import type { ModelMessage } from "ai";
import { z } from "zod";

/** Asks AI Gateway to make the most of the providers' caches. */
export const cached = (chatId: string) => ({
  gateway: {
    // Each provider has a cache of its own, so use few of them. Models that
    // these two don't have ignore this.
    order: ["togetherai", "parasail"],
    // When those are busy, any other may answer, and some train on prompts.
    disallowPromptTraining: true,
    sessionId: chatId,
    // Claude only caches what's marked. Other models do it by themselves.
    caching: "auto" as const,
  },
});

/** What an answer carries, so that the browser sends it back with the history. */
export type Stamp = { sent: string };

const stamped = z.object({
  role: z.literal("assistant"),
  metadata: z.object({ sent: z.iso.datetime() }),
});
const theirs = z.object({ role: z.literal("user") });

/**
 * When each of the person's messages was sent, oldest first. Every answer says
 * it about the message before it. The newest one doesn't have an answer yet, or
 * only a card that they've just answered. The browser could have changed these,
 * so nothing but the prompt may rely on them.
 */
export function sentTimes(messages: unknown[], now = new Date()): Date[] {
  const times: Date[] = [];
  let sent = now;
  for (const message of messages.toReversed()) {
    const answer = stamped.safeParse(message);
    if (answer.success) sent = new Date(answer.data.metadata.sent);
    else if (theirs.safeParse(message).success) times.unshift(sent);
  }
  return times;
}

/**
 * Puts a declined card back to how the model saw it at first. When it's sent
 * again, the AI SDK turns it into an error.
 */
function restoreDeclined(messages: ModelMessage[]): ModelMessage[] {
  const calls = new Map<string, string>();
  const reasons = new Map<string, string | undefined>();
  for (const { content } of messages) {
    if (typeof content === "string") continue;
    for (const part of content) {
      if (part.type === "tool-approval-request") {
        calls.set(part.approvalId, part.toolCallId);
      } else if (part.type === "tool-approval-response" && !part.approved) {
        reasons.set(calls.get(part.approvalId) ?? "", part.reason);
      }
    }
  }
  return messages.map((message): ModelMessage => {
    if (message.role !== "tool") return message;
    const content = message.content.map((part) => {
      if (part.type !== "tool-result" || !reasons.has(part.toolCallId))
        return part;
      const reason = reasons.get(part.toolCallId);
      return { ...part, output: { type: "execution-denied" as const, reason } };
    });
    return { ...message, content };
  });
}

/** Adds to each of the person's messages what the model has to know about it. */
export function withContext(
  messages: ModelMessage[],
  sent: Date[],
  describe: (sent: Date) => string[],
): ModelMessage[] {
  let index = -messages.filter(({ role }) => role === "user").length;
  return restoreDeclined(messages).map((message): ModelMessage => {
    if (message.role !== "user") return message;
    const lines = describe(sent.at(index++) ?? sent[0]).filter(Boolean);
    const text = `<context>\n${lines.join("\n")}\n</context>`;
    const { content } = message;
    const said =
      typeof content === "string"
        ? [{ type: "text" as const, text: content }]
        : content;
    return { ...message, content: [{ type: "text", text }, ...said] };
  });
}
