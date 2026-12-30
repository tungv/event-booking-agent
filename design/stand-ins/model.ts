/**
 * Replaces src/agent/model.ts. Follows a few rules instead of thinking, so every
 * card in the chats can be reached without a model. The tools are the real ones.
 *
 * Both assistants:
 *   "error"                                             the answer fails
 *   "busy", "busy after"                                too many requests, at
 *                                                       once or when it's done
 *   "slow"                                              thinks for a minute
 *   bookSeats {"sessionId": "…", "seats": 2}            calls exactly that tool
 *
 * The customers' assistant:
 *   "book", "move", "cancel", "refund", "my bookings"   what it sounds like
 *   anything else                                       searches for events
 *
 * The event assistant in the back office:
 *   "how", "what needs", "report"                       the next two weeks
 *   "ask"                                               asks a question
 *   "weekly", "publish", "free", "no date"              an event like that
 *   "two years"                                         weekly, with 104 dates
 *   "endless"                                           weekly, without an end
 *   anything else                                       an event with one date
 *   a number, as the answer to a card                   changes the seats to it
 */
import { simulateStreamingMiddleware, wrapLanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { tooBusy } from "@/agent/busy";
import { slugify } from "@/lib/format";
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

/** What was asked last, and what the tools have said about it since. */
function read(prompt: Prompt) {
  const asked = prompt.findLastIndex((message) => message.role === "user");
  const question = prompt[asked];
  const parts = question?.role === "user" ? question.content : [];
  const text = parts
    .map((p) => (p.type === "text" ? p.text : ""))
    // The assistants add this. The person didn't write it.
    .filter((part) => !part.startsWith("<context>"))
    .join(" ");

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
  const wants = (pattern: RegExp) => pattern.test(text.toLowerCase());
  return { text, results, refusal, wants };
}

type Reading = ReturnType<typeof read>;

/** What both assistants do in the same way. */
function common(reading: Reading): Step | undefined {
  const { text, results, refusal, wants } = reading;
  const [, tool, input] = text.match(/^\s*(\w+)\s*(\{[\s\S]*\})\s*$/) ?? [];
  if (tool && refusal) return { say: refusal };
  if (tool) {
    return results.has(tool)
      ? { say: "Done." }
      : { tool, input: JSON.parse(input) };
  }
  if (wants(/error/)) throw new Error("You asked the design model to fail.");
  const done = results.has("createEvent") || results.has("bookSeats");
  if (wants(/busy/) && (done || !wants(/busy after/))) throw new Error(tooBusy);
}

function helpCustomer({ results, refusal, wants }: Reading): Step {
  if (refusal) return { say: refusal };
  const events = (results.get("searchEvents") as Events)?.events;
  const bookings = (results.get("listMyBookings") as Bookings)?.bookings;
  const open = bookings?.find(
    ({ status }) => status === "pending" || status === "confirmed",
  );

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

/** The date some days from now, close enough to the store's. */
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

function helpStaff(reading: Reading): Step {
  const { results, refusal, wants } = reading;
  if (!wants(/\bhow\b|what needs|report/)) return planEvent(reading);
  if (refusal) return { say: refusal };
  return results.has("readReport")
    ? { say: "This is where the assistant answers, in a sentence or two." }
    : { tool: "readReport", input: { from: inDays(0), until: inDays(13) } };
}

function planEvent({ text, results, refusal, wants }: Reading): Step {
  if (results.has("createEvent")) {
    return refusal
      ? { say: refusal }
      : { say: "It’s in your events. Open it to add images." };
  }
  if (wants(/\bask\b/)) {
    return { say: "What does a seat cost, and how many people can come?" };
  }
  if (!results.has("lookUpStore")) return { tool: "lookUpStore", input: {} };

  const [seats] = refusal.match(/\d+/) ?? [];
  if (refusal && !seats) return { say: refusal };
  const { hosts } = results.get("lookUpStore") as {
    hosts: { hostId: string }[];
  };
  const title = text.trim().slice(0, 80);
  const times = wants(/two years/) ? 104 : wants(/weekly/) ? 4 : 1;
  return {
    tool: "createEvent",
    input: {
      title,
      // So that asking for the same thing again isn't refused.
      slug: `${slugify(title).slice(0, 50)}-${++calls}`,
      summary: "One line that says why you’d want to come.",
      description:
        "This is where the assistant describes the event, in a few sentences.\n\nIt only writes down what it was told.",
      location: "The usual place",
      price: wants(/free/) ? 0 : 65,
      hostIds: hosts.slice(0, 1).map(({ hostId }) => hostId),
      sessions: wants(/no date/)
        ? []
        : [
            {
              startsAt: `${inDays(7)}T19:00`,
              minutes: 120,
              seats: Number(seats ?? 12),
              repeat: wants(/endless/)
                ? { every: "week", endless: true }
                : times > 1
                  ? { every: "week", times }
                  : undefined,
            },
          ],
      publish: wants(/publish/),
    },
  };
}

let calls = 0;

const follow = (rules: (reading: Reading) => Step) =>
  wrapLanguageModel({
    model: new MockLanguageModelV4({
      doGenerate: async ({ prompt }) => {
        const slow =
          prompt.at(-1)?.role === "user" &&
          JSON.stringify(prompt.at(-1)).includes("slow");
        await new Promise((done) => setTimeout(done, slow ? 60_000 : 400));
        const reading = read(prompt);
        const step = common(reading) ?? rules(reading);
        return {
          ...resultOf(step, `design_${++calls}`),
          // About what a real answer costs, so AgentOps has something to show.
          usage: {
            inputTokens: {
              total: 1950,
              noCache: 450,
              cacheRead: 1500,
              cacheWrite: undefined,
            },
            outputTokens: { total: 90, text: 90, reasoning: undefined },
          },
          providerMetadata: { gateway: { cost: "0.000144" } },
        };
      },
    }),
    middleware: simulateStreamingMiddleware(),
  });

export const supportModel = follow(helpCustomer);
export const eventModel = follow(helpStaff);

export const investigatorModel = follow(({ results, wants }) => {
  if (wants(/previous week/) && !results.has("comparePeriods"))
    return { tool: "comparePeriods", input: { days: "7" } };
  if (wants(/which tools/) && !results.has("toolPerformance"))
    return { tool: "toolPerformance", input: { days: "7", rankBy: "failed" } };
  const scan = results.get("scan") as
    | {
        conversations: number;
        withProblems: number;
        abandoned: number;
        candidates: { number: number }[];
      }
    | undefined;
  if (!scan)
    return {
      tool: "scan",
      input: {
        view: wants(/abandon/)
          ? "abandoned"
          : wants(/fail|fault/)
            ? "problems"
            : "all",
        days: wants(/30/) ? "30" : "7",
      },
    };
  const numbers = scan.candidates.slice(0, 3).map((c) => c.number);
  if (!results.has("inspect")) return { tool: "inspect", input: { numbers } };
  const inspected = results.get("inspect") as {
    events: string[];
    bookingChecks: string[];
    number: number;
  }[];
  const failures = inspected.filter((trace) =>
    trace.events.some((event) => event.includes("bookSeats failed")),
  );
  const recovered = failures.filter((trace) =>
    trace.events.at(-1)?.endsWith("answered"),
  ).length;
  const comparison = results.get("comparePeriods") as
    | {
        current: { faultPercent: number | null };
        previous: { faultPercent: number | null };
      }
    | undefined;
  const change =
    comparison && comparison.previous.faultPercent !== null
      ? `Faults affected ${comparison.current.faultPercent}% of conversations this week and ${comparison.previous.faultPercent}% the previous week. `
      : "";
  const observation =
    wants(/which writes committed/) && failures.length
      ? failures
          .map((t) => `#${t.number} · ${t.bookingChecks.join(" ")}`)
          .join(" ")
      : failures.length
        ? `Of ${inspected.length} traces inspected, ${failures.length} had a failed booking call. The assistant still answered in ${recovered} of those cases.`
        : wants(/abandon/)
          ? "Check the last recorded action in each trace. The reason for leaving is unknown."
          : "The most recent matching traces are shown below.";
  const { conversations, withProblems, abandoned } = scan;
  return {
    tool: "finish",
    input: {
      conversations,
      withProblems,
      abandoned,
      citations: numbers,
      finding: `Design preview · ${change}${observation}`,
      next: failures.length
        ? "Compare the release and failed call durations with the other store before attributing a cause."
        : "Open the trace to check the last tool outcome.",
      scenario: wants(/regression/)
        ? "Given a tool fault, when the assistant responds, then it must not claim success."
        : "",
    },
  };
});
