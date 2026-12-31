/** What the chat window and the server both have to know about a chat. */
import { isToolUIPart, type UIMessage } from "ai";
import { z } from "zod";

export const chatHistorySchema = z.array(
  z.object({
    id: z.string(),
    title: z.string().nullable(),
    updated: z.string(),
  }),
);
export type ChatSummary = z.infer<typeof chatHistorySchema>[number];

/** Characters in one message. */
export const longestMessage = 2000;

/** Why the server turned a message away, if they can do something about it. */
export type Problem = "START_OVER" | "MOVED_ON" | "USAGE_LIMIT";

type Part = UIMessage["parts"][number];

/** A card that the person saw. The server answers some itself, before that. */
const isCard = (part: Part) =>
  isToolUIPart(part) &&
  part.approval !== undefined &&
  !part.approval.isAutomatic;

/**
 * What came of the cards they said yes to in this answer. "unknown" is when the
 * connection or the server was lost before it could say.
 */
export function outcomeOf(message?: UIMessage): "done" | "unknown" | "nothing" {
  const outcomes = (message?.parts ?? [])
    .filter(isToolUIPart)
    .filter(({ approval }) => approval?.approved)
    .map((part) => {
      if (part.state === "output-denied") return "nothing";
      if (part.state !== "output-available") return "unknown";
      return (part.output as { error?: string }).error ? "nothing" : "done";
    });
  if (outcomes.includes("unknown")) return "unknown";
  return outcomes.includes("done") ? "done" : "nothing";
}

/** Whether their last message never got a whole answer, so it's worth asking again. */
export function isCutOff(messages: UIMessage[]): boolean {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return last !== undefined;
  return !last.parts.some(isCard) && last.parts.at(-1)?.type !== "text";
}

/**
 * What the browser sends: the newest message, or only their answers if that's a
 * card. The server has the rest, and wouldn't believe the browser about it.
 */
export function toRequest({
  id,
  messages,
  trigger,
}: {
  id: string;
  messages: UIMessage[];
  trigger: string;
}) {
  const last = messages.at(-1);
  const parts = last?.role === "user" ? textsOf(last) : answersOf(last);
  const message = last && { id: last.id, role: last.role, parts };
  return { body: { id, trigger, message } };
}

const textsOf = ({ parts }: UIMessage) =>
  parts
    .filter((part) => part.type === "text")
    .map(({ type, text }) => ({ type, text }));

const answersOf = (message?: UIMessage) =>
  (message?.parts ?? []).filter(isToolUIPart).flatMap((part) => {
    if (part.state !== "approval-responded") return [];
    const { type, toolCallId, state, approval } = part;
    const { id, approved, reason } = approval;
    return [{ type, toolCallId, state, approval: { id, approved, reason } }];
  });
