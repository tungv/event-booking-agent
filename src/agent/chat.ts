/**
 * A chat as the server keeps it. The browser only sends what's new, and that's
 * checked against this. So a card can be answered once, whatever the browser says
 * and however many windows it's open in.
 */
import "server-only";
import { isToolUIPart, type UIMessage } from "ai";
import { z } from "zod";
import { asChange, changeIn } from "@/agent/change";
import {
  type ChatOwner,
  inChat,
  latestChat,
  type SavedMessage,
} from "@/data/chats";
import { DomainError } from "@/db/errors";
import { longestMessage, outcomeOf, type Problem } from "@/lib/chat";
import { formatDate, formatTime } from "@/lib/format";

const mostMessages = 80;
const mostText = 200_000;
/** How long a link to pay works. The database sets it, in 0016. */
const payTime = 30 * 60_000;
/** After this long, it's worth saying when they went on. */
const pause = 60 * 60_000;

const messageId = z.string().regex(/^[\w-]{1,64}$/);

// Provider call IDs are opaque. Keep control characters out of traces.
const cardId = z
  .string()
  .min(1)
  .refine((id) => id.isWellFormed() && !/[\p{Cc}\s]/u.test(id));

// PostgreSQL jsonb can't store NUL or unpaired surrogates. Preserve line
// breaks, combining marks and joiners in otherwise visible text.
const chatText = z
  .string()
  .max(longestMessage)
  .refine(
    (text) =>
      text.isWellFormed() &&
      !text.includes("\0") &&
      /[^\s\p{Cc}\p{Default_Ignorable_Code_Point}]/u.test(text),
  );

// The chat window wraps changes in a note. Validate the person's words and
// supply the note ourselves before sending the reason to the model.
const revision = z
  .string()
  .transform(changeIn)
  .pipe(chatText)
  .transform(asChange);

/** What they wrote, or how they answered the cards of the last answer. */
export const incoming = z.discriminatedUnion("role", [
  z.object({
    id: messageId,
    role: z.literal("user"),
    parts: z
      .array(
        z.object({
          type: z.literal("text"),
          text: chatText,
        }),
      )
      .min(1)
      .refine(
        (parts) =>
          parts.reduce((size, part) => size + part.text.length, 0) <=
          longestMessage,
      ),
  }),
  z.object({
    id: messageId,
    role: z.literal("assistant"),
    parts: z
      .array(
        z.object({
          type: z.string().regex(/^tool-[\w-]+$/),
          toolCallId: cardId,
          state: z.literal("approval-responded"),
          approval: z.discriminatedUnion("approved", [
            z.object({
              id: cardId,
              approved: z.literal(true),
              reason: z.undefined().optional(),
            }),
            z.object({
              id: cardId,
              approved: z.literal(false),
              reason: revision.optional(),
            }),
          ]),
        }),
      )
      .min(1),
  }),
]);
export type Incoming = z.output<typeof incoming>;
type Answers = Extract<Incoming, { role: "assistant" }>["parts"];

const problem = (code: Problem, message: string) =>
  new DomainError(code, message);
const movedOn = () =>
  problem("MOVED_ON", "This chat has changed since, maybe in another window.");

/** For the model. The chat window has its own words for it. */
const unknown =
  "The connection was lost, so nobody knows whether this was done. Look it up before you say anything about it, and before you do it again.";

type Part = UIMessage["parts"][number];
const mapParts = (message: UIMessage, map: (part: Part) => Part) => ({
  ...message,
  parts: message.parts.map(map),
});

/** Puts their answers on the cards they're for. Every open card needs one. */
function answered(message: UIMessage, answers: Answers): UIMessage {
  const left = new Map(answers.map((answer) => [answer.toolCallId, answer]));
  if (left.size !== answers.length) throw movedOn();
  const result = mapParts(message, (part) => {
    if (!isToolUIPart(part) || part.state !== "approval-requested") return part;
    const answer = left.get(part.toolCallId);
    if (answer?.type !== part.type) throw movedOn();
    const { id, approved, reason } = answer.approval;
    if (id !== part.approval.id) throw movedOn();
    left.delete(part.toolCallId);
    return {
      ...part,
      state: "approval-responded",
      approval: { ...part.approval, approved, ...(reason && { reason }) },
    };
  });
  // It was answered before, or was never there.
  if (left.size > 0) throw movedOn();
  return result;
}

/**
 * An answer that nobody is working on anymore. A call without a result makes
 * models refuse the whole chat, and nothing should run because of an old yes.
 */
function settled(message: UIMessage, isLast: boolean): UIMessage {
  return mapParts(message, (part) => {
    if (!isToolUIPart(part)) return part;
    // They wrote something instead of answering the card.
    if (part.state === "approval-requested" && !isLast) {
      const approval = { ...part.approval, approved: false as const };
      return { ...part, state: "output-denied", approval };
    }
    if (part.state !== "approval-responded") return part;
    const { approval, ...rest } = part;
    return approval.approved
      ? {
          ...rest,
          state: "output-error",
          errorText: unknown,
          approval: { ...approval, approved: true },
        }
      : {
          ...rest,
          state: "output-denied",
          approval: { ...approval, approved: false },
        };
  });
}

/** An answer starts out empty, which holds its place. */
const hasStarted = ({ content }: SavedMessage) => content.parts.length > 0;

export type Chat = Awaited<ReturnType<typeof receive>>;

/**
 * Saves what they sent, and returns everything the assistant needs to answer.
 * Throws if it doesn't fit the chat.
 */
export async function receive(
  owner: ChatOwner,
  chatId: string,
  message: Incoming,
) {
  const { before, turn, answer } = await inChat(owner, chatId, async (chat) => {
    const { saved } = chat;
    const now = new Date();
    if (message.role === "assistant") {
      const last = saved.at(-1);
      if (last?.role !== "assistant" || last.content.id !== message.id) {
        throw movedOn();
      }
      const content = answered(last.content, message.parts);
      await chat.save({ ...last, content, savedAt: now });
      return { before: saved.slice(0, -1), turn: last.turn, answer: content };
    }

    // An answer has its id from the start. If they ask again meanwhile, that
    // makes a new one, and what the first run still has to say is ignored.
    const answer: UIMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      parts: [],
    };
    const start = async (turn: number, before: SavedMessage[]) => {
      const place = { turn, role: "assistant" as const };
      await chat.save({ ...place, content: answer, savedAt: now });
      return { before, turn, answer };
    };

    // They sent it before, and want another answer.
    const known = saved.findIndex(
      ({ role, content }) => role === "user" && content.id === message.id,
    );
    if (known >= 0) {
      const { turn } = saved[known];
      const after = saved.slice(known + 1);
      // Starting over would do it twice.
      if (
        after.some((m) => m.turn > turn || outcomeOf(m.content) !== "nothing")
      ) {
        throw movedOn();
      }
      await chat.dropAnswer(turn);
      return start(turn, saved.slice(0, known + 1));
    }

    const size = JSON.stringify([message, ...saved.map((m) => m.content)]);
    if (saved.length >= mostMessages || size.length > mostText) {
      throw problem(
        "START_OVER",
        "This chat is too long to go on with. Start over to ask something new.",
      );
    }
    const turn = (saved.at(-1)?.turn ?? -1) + 1;
    const { id, role, parts } = message;
    const asked = { turn, role, content: { id, role, parts }, savedAt: now };
    await chat.save(asked);
    return start(turn, [...saved, asked]);
  });

  const history = before.filter(hasStarted);
  // What the server found out about a card after they had said yes to it.
  const refusals = new Map<string, string>();
  let finished = answer.parts.length;

  async function save(content: UIMessage) {
    await inChat(owner, chatId, async (chat) => {
      const place = chat.saved.find(
        (m) => m.turn === turn && m.role === "assistant",
      );
      // They started over, or asked again.
      if (place?.content.id !== answer.id) return;
      await chat.save({
        turn,
        role: "assistant",
        content: mapParts(content, (part) => {
          if (!isToolUIPart(part) || part.state !== "output-denied")
            return part;
          const reason = refusals.get(part.toolCallId);
          if (!reason) return part;
          // The stream leaves the reason out, and the model was told it.
          const approval = {
            ...part.approval,
            approved: false as const,
            isAutomatic: true,
            reason,
          };
          return { ...part, approval };
        }),
        savedAt: new Date(),
      });
    });
  }

  return {
    messages: [
      ...history.map(({ content, role }) =>
        role === "assistant" ? settled(content, false) : content,
      ),
      ...(answer.parts.length > 0 ? [answer] : []),
    ],
    /** When they sent each of their messages, oldest first. */
    sent: history
      .filter(({ role }) => role === "user")
      .map(({ savedAt }) => savedAt),
    answerId: answer.id,

    /** They said yes to this card, but it can't be done as it said. */
    refused(toolCallId: string, reason: string) {
      refusals.set(toolCallId, reason);
    },

    /** After every step, with the whole answer up to there. */
    async saveStep(content: UIMessage) {
      finished = content.parts.length;
      await save(content);
    },

    /**
     * When it ended in the middle of a step. That step goes: half a thought or
     * half a call is of no use. What was confirmed before it did happen.
     */
    async saveRest(content: UIMessage) {
      if (finished === 0) return;
      await save({ ...content, parts: content.parts.slice(0, finished) });
    },
  };
}

/** What the chat window needs to go on where they left. */
export type RestoredChat = {
  /** None if there's no chat yet. */
  id?: string;
  messages: UIMessage<{ when?: string }>[];
};

const withoutPayLinks = (part: Part): Part =>
  isToolUIPart(part) && part.state === "output-available"
    ? {
        ...part,
        output: JSON.parse(
          JSON.stringify(part.output, (key, value) =>
            key === "payLink" ? undefined : value,
          ),
        ),
      }
    : part;

/** Their latest chat, for when they come back to it. */
export async function restore(
  owner: ChatOwner,
  timeZone: string,
  now = new Date(),
  selected?: string,
): Promise<RestoredChat> {
  const chat = await latestChat(owner, selected);
  if (!chat) return { messages: [] };
  const saved = chat.saved.filter(hasStarted);
  let last = 0;
  return {
    id: chat.id,
    messages: saved.map(({ role, content, savedAt }, index) => {
      if (role === "assistant") {
        const answer = settled(content, index === saved.length - 1);
        // They lead nowhere by now. The booking's page has a new one.
        return +now - +savedAt > payTime
          ? mapParts(answer, withoutPayLinks)
          : answer;
      }
      const isLater = +savedAt - last > pause;
      last = +savedAt;
      if (!isLater) return content;
      const when = `${formatDate(savedAt, timeZone)}, ${formatTime(savedAt, timeZone)}`;
      return { ...content, metadata: { when } };
    }) as RestoredChat["messages"],
  };
}
