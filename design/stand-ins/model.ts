/**
 * Replaces src/agent/model.ts. Follows a few rules instead of thinking, so every
 * card in the chat can be reached without a model. The tools are the real ones.
 *
 *   "book", "move", "cancel", "refund", "my bookings"   what it sounds like
 *   "error"                                             the answer fails
 *   "slow"                                              thinks for a minute
 *   bookSeats {"sessionId": "…", "seats": 2}            calls exactly that tool
 *
 * Anything else searches for events.
 */
import { simulateStreamingMiddleware, wrapLanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { resultOf } from "../../evals/scripted";
import type { Step } from "../../evals/types";

type Prompt = Parameters<MockLanguageModelV4["doGenerate"]>[0]["prompt"];
type Session = { sessionId: string; seatsLeft: number };
type Events = { events: { slug: string; sessions: Session[] }[] };
type Bookings = {
  bookings: {
    reference: string;
    eventSlug: string;
    sessionId: string;
    status: string;
    payment: string;
  }[];
};

function next(prompt: Prompt): Step {
  const asked = prompt.findLastIndex((message) => message.role === "user");
  const question = prompt[asked];
  const text =
    question?.role === "user"
      ? question.content.map((p) => (p.type === "text" ? p.text : "")).join(" ")
      : "";

  const results = new Map<string, unknown>();
  let refusal = "";
  for (const { role, content } of prompt.slice(asked + 1)) {
    if (role !== "tool") continue;
    for (const part of content) {
      if (part.type !== "tool-result") continue;
      const { output } = part;
      if (output.type === "json") results.set(part.toolName, output.value);
      const { error } = (output.type === "json" ? output.value : {}) as {
        error?: string;
      };
      if (output.type === "execution-denied") {
        refusal = output.reason ?? "Alright, nothing was changed.";
      }
      if (error) refusal = error;
    }
  }
  if (refusal) return { say: refusal };

  const [, tool, input] = text.match(/^\s*(\w+)\s*(\{[\s\S]*\})\s*$/) ?? [];
  if (tool) {
    return results.has(tool)
      ? { say: "Done." }
      : { tool, input: JSON.parse(input) };
  }

  const wants = (pattern: RegExp) => pattern.test(text.toLowerCase());
  const events = (results.get("searchEvents") as Events)?.events;
  const bookings = (results.get("listMyBookings") as Bookings)?.bookings;
  const open = bookings?.find(
    ({ status }) => status === "pending" || status === "confirmed",
  );

  if (wants(/error/)) throw new Error("You asked the design model to fail.");

  if (wants(/move|change|cancel|refund|my booking/)) {
    if (!bookings) return { tool: "listMyBookings", input: {} };
    if (wants(/cancel|refund/)) {
      if (results.has("cancelBooking") || results.has("requestRefund")) {
        return { say: "It’s cancelled. The store will be in touch." };
      }
      const paid = bookings.find(
        ({ status, payment }) => status === "cancelled" && payment === "paid",
      );
      if (wants(/refund/) && !open && paid) {
        const { reference } = paid;
        return { tool: "requestRefund", input: { reference } };
      }
      if (!open) return { say: "You have no open bookings to cancel." };
      const { reference, payment } = open;
      return {
        tool: "cancelBooking",
        input: { reference, requestRefund: payment === "paid" },
      };
    }
    if (wants(/move|change/)) {
      if (results.has("changeBooking")) {
        return { say: "It’s moved. The store will confirm it again." };
      }
      if (!open) return { say: "You have no open bookings to move." };
      if (!events) return { tool: "searchEvents", input: {} };
      const other = events
        .find(({ slug }) => slug === open.eventSlug)
        ?.sessions.find(
          ({ sessionId, seatsLeft }) =>
            sessionId !== open.sessionId && seatsLeft > 0,
        );
      if (!other) return { say: "That event has no other dates." };
      return {
        tool: "changeBooking",
        input: { reference: open.reference, sessionId: other.sessionId },
      };
    }
    return { say: "These are your bookings." };
  }

  if (!events) return { tool: "searchEvents", input: {} };
  if (wants(/book/)) {
    if (results.has("bookSeats")) {
      return { say: "Your seats are held. The store will confirm them." };
    }
    const free = events
      .flatMap(({ sessions }) => sessions)
      .find(({ seatsLeft }) => seatsLeft > 0);
    if (!free) return { say: "Everything is sold out." };
    return {
      tool: "bookSeats",
      input: { sessionId: free.sessionId, seats: 1 },
    };
  }
  return { say: events.length ? "Here’s what’s on." : "Nothing is coming up." };
}

let calls = 0;

export const supportModel = wrapLanguageModel({
  model: new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      const slow = JSON.stringify(prompt.at(-1)).includes("slow");
      await new Promise((done) => setTimeout(done, slow ? 60_000 : 400));
      return resultOf(next(prompt), `design_${++calls}`);
    },
  }),
  middleware: simulateStreamingMiddleware(),
});
