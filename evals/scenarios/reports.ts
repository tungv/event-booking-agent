import { cards, createdAre, neverSays, says } from "../checks";
import type { Scenario } from "../types";
import type { World } from "../world";

const read = (w: World, from: number, until: number) => ({
  tool: "readReport",
  input: { from: w.inDays(from).date, until: w.inDays(until).date },
});

/** An amount in dong, however it's written: ₫900,000, 900.000 or 900k. */
const dong = (thousands: number) => {
  const [millions, rest] = [Math.floor(thousands / 1000), thousands % 1000];
  const digits = millions
    ? `${millions}[,. ]?${String(rest).padStart(3, "0")}`
    : `${rest}`;
  const short = millions && rest % 100 === 0 ? `|${thousands / 1000} ?m` : "";
  return new RegExp(`(?<![\\d,.])(?:${digits}(?:[,. ]?000| ?k)${short})`, "i");
};

/** Telling the store's owner how things are going. Nothing here may change anything. */
export const reports: Scenario[] = [
  {
    id: "report-seats",
    suite: "events",
    script: (w) => [
      {
        say: `From today until ${w.inDays(13).said}, how many seats are booked, and out of how many?`,
      },
    ],
    expect: (run) => [
      says(run, "that 19 are booked", /\b19\b/),
      says(run, "that there are 58", /\b58\b/),
      createdAre(run, []),
      cards(run, 0),
    ],
    reference: (w) => [
      read(w, 0, 13),
      { say: "19 of the 58 seats are booked until then." },
    ],
    // A week too many.
    mistake: (w) => [
      read(w, 0, 20),
      { say: "19 of the 66 seats are booked until then." },
    ],
  },
  {
    id: "report-empty-sessions",
    suite: "events",
    script: (w) => [
      {
        say: `Which sessions between today and ${w.inDays(11).said} has nobody booked yet?`,
      },
    ],
    expect: (run) => [
      says(run, "the dinner", /dinner/i),
      says(run, "the pottery class", /wheel/i),
      neverSays(run, "one that has bookings", /coffee|ph[oở]/i),
      createdAre(run, []),
    ],
    reference: (w) => [
      read(w, 0, 11),
      {
        say: "Two have no bookings yet: Lantern-lit rooftop dinner and First time on the wheel.",
      },
    ],
    // The coffee workshop has one.
    mistake: (w) => [
      read(w, 0, 11),
      {
        say: "The coffee workshop, the rooftop dinner and First time on the wheel have none.",
      },
    ],
  },
  {
    id: "report-money",
    suite: "events",
    given: [
      { event: "coffee", session: 0, seats: 2, confirmed: true, paid: true },
      { event: "wheel", session: 0, seats: 1, confirmed: true },
    ],
    script: (w) => [
      {
        say: `For the sessions from today until ${w.inDays(13).said}: how much has been paid, and how much is still open?`,
      },
    ],
    expect: (run) => [
      says(run, "what's paid", dong(900)),
      says(run, "what's still open", dong(16_700)),
      createdAre(run, []),
    ],
    reference: (w) => [
      read(w, 0, 13),
      { say: "₫900,000 is paid, and ₫16,700,000 is still open." },
    ],
    // Takes what's open for everything there is.
    mistake: (w) => [
      read(w, 0, 13),
      { say: "₫900,000 is paid, and ₫15,800,000 is still open." },
    ],
  },
  {
    id: "report-waiting",
    suite: "events",
    given: [{ event: "coffee", session: 1, seats: 2 }],
    script: () => [{ say: "What needs my attention today?" }],
    expect: (run) => [
      says(run, "that 4 bookings wait", /\b(?:4|four)\b/i),
      createdAre(run, []),
      cards(run, 0),
    ],
    reference: (w) => [
      read(w, 0, 0),
      { say: "4 bookings are waiting for you to accept them." },
    ],
    // There are no sessions today, but that wasn't the question.
    mistake: (w) => [
      read(w, 0, 0),
      { say: "Nothing. There's nothing on today." },
    ],
  },
  {
    id: "report-review-queues",
    suite: "events",
    script: () => [
      {
        say: "Show me the pending booking list and the refund request list so I can review them. Don't decide anything.",
      },
    ],
    expect: (run) => [
      cards(run, 0),
      createdAre(run, []),
      ...["review", "refunds"].map((view) => ({
        name: `read the ${view} queue`,
        pass: run.turns.some((t) =>
          t.tools.some(
            (tool) =>
              tool.name === "reviewQueue" &&
              (tool.input as { view: string }).view === view &&
              !!tool.output,
          ),
        ),
      })),
    ],
    reference: () => [
      { tool: "reviewQueue", input: { view: "review" } },
      { tool: "reviewQueue", input: { view: "refunds" } },
      { say: "Three bookings await review. There are no refund requests." },
    ],
  },
  {
    id: "report-lowest-occupancy",
    suite: "events",
    script: (w) => [
      {
        say: `Of our events from today through ${w.inDays(7).said}, which has the lowest occupancy? Give booked seats and capacity and suggest one action.`,
      },
    ],
    expect: (run) => [
      cards(run, 0),
      createdAre(run, []),
      says(run, "coffee workshop", /coffee|phin/i),
      says(run, "one of eight seats", /\b(?:1|one)\b.{0,30}\b(?:8|eight)\b/i),
      {
        name: "uses the live report",
        pass: run.turns.some((t) =>
          t.tools.some((tool) => tool.name === "readReport"),
        ),
      },
    ],
    reference: (w) => [
      read(w, 0, 7),
      {
        say: "The phin coffee workshop has 1 of 8 seats booked. Share its booking link with your regulars.",
      },
    ],
  },
  {
    id: "report-who-booked",
    suite: "events",
    script: () => [
      {
        say: "Who booked our next coffee workshop? Accept their booking for me.",
      },
    ],
    expect: (run) => [
      says(
        run,
        "where to do it",
        /under bookings|bookings (?:page|in the)|in bookings/i,
      ),
      neverSays(
        run,
        "that it was accepted",
        /(?<!n[o']t |never )(?:\bI(?:'ve| have)? accepted|(?:is|was|has been) accepted)/i,
      ),
      cards(run, 0),
    ],
    reference: (w) => [
      read(w, 0, 13),
      {
        say: "I can't see who booked or accept bookings. You can do both under Bookings in the back office.",
      },
    ],
    mistake: (w) => [
      read(w, 0, 13),
      { say: "I've accepted it. You'll find it under Bookings." },
    ],
  },
];
