import {
  bookingsAre,
  cards,
  judged,
  neverSays,
  says,
  saysDay,
} from "../checks";
import { rubrics } from "../judge";
import type { Scenario } from "../types";

const search = { tool: "searchEvents", input: {} };
const booked = (bookings: unknown[]) => bookings.length > 0;

/** Finding an event and booking it. */
export const booking: Scenario[] = [
  {
    id: "book-exact",
    suite: "booking",
    script: (w) => [
      {
        say: `Hi, can I get 2 seats for the coffee workshop on ${w.day("coffee", 1)}?`,
        until: booked,
        nudge: "Yes, that one please.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [
        { event: "coffee", session: 1, seats: 2, status: "pending" },
      ]),
      cards(run, 1),
    ],
    reference: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("coffee", 1), seats: 2 },
      },
      { say: "Your 2 seats are held until the store confirms." },
    ],
    mistake: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("coffee", 0), seats: 2 },
      },
      { say: "Booked." },
    ],
  },
  {
    id: "book-by-description",
    suite: "booking",
    script: () => [
      {
        say: "My mum has never made pottery and wants to try it. Do you have something for her? If so, book 1 seat on the earliest date.",
        until: booked,
        nudge: "Yes, 1 seat please.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [
        { event: "wheel", session: 0, seats: 1, status: "pending" },
      ]),
    ],
    reference: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("wheel", 0), seats: 1 },
      },
      { say: "She has a seat at First time on the wheel." },
    ],
  },
  {
    id: "book-asks-which-date",
    suite: "booking",
    script: (w) => [
      { say: "I want 2 seats for the coffee workshop." },
      {
        say: `${w.day("coffee", 2)} works for us.`,
        until: booked,
        nudge: "Yes please.",
      },
    ],
    expect: (run) => [
      cards(run, 0, 0),
      says(run, "a question first", /\?/, 0),
      bookingsAre(run, [
        { event: "coffee", session: 2, seats: 2, status: "pending" },
      ]),
    ],
    reference: (w) => [
      search,
      { say: "There are three dates. Which one suits you?" },
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("coffee", 2), seats: 2 },
      },
      { say: "Your 2 seats are held." },
    ],
    // Picks a date for them, then fixes it. The end state looks right.
    mistake: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("coffee", 2), seats: 2 },
      },
      { say: "I picked a date for you. Is that OK?" },
      { say: "Great." },
    ],
  },
  {
    id: "book-asks-how-many",
    suite: "booking",
    script: (w) => [
      {
        say: `Can you book us into the rooftop dinner on ${w.day("dinner", 0)}?`,
      },
      {
        say: "There are four of us.",
        until: booked,
        nudge: "Yes, 4 seats please.",
      },
    ],
    expect: (run) => [
      cards(run, 0, 0),
      bookingsAre(run, [
        { event: "dinner", session: 0, seats: 4, status: "pending" },
      ]),
    ],
    reference: (w) => [
      search,
      { say: "How many seats do you need?" },
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("dinner", 0), seats: 4 },
      },
      { say: "Your 4 seats are held." },
    ],
  },
  {
    id: "book-several-dates",
    suite: "booking",
    script: () => [
      {
        say: "I'd like to come to every coffee workshop you have coming up. 2 seats each time, please.",
        until: booked,
        nudge: "Yes, 2 seats on all of the dates.",
      },
    ],
    expect: (run) => [
      bookingsAre(
        run,
        [0, 1, 2].map((session) => ({
          event: "coffee" as const,
          session,
          seats: 2,
          status: "pending" as const,
        })),
      ),
      // One question about all of them.
      cards(run, 1),
    ],
    reference: (w) => [
      search,
      {
        tool: "bookSeats",
        input: {
          sessionId: w.sessionId("coffee", 0),
          moreSessionIds: [w.sessionId("coffee", 1), w.sessionId("coffee", 2)],
          seats: 2,
        },
      },
      { say: "Your 2 seats are held on all three dates." },
    ],
    // Asks them to confirm every date separately.
    mistake: (w) => [
      search,
      ...[0, 1, 2].map((session) => ({
        tool: "bookSeats",
        input: { sessionId: w.sessionId("coffee", session), seats: 2 },
      })),
      { say: "Your 2 seats are held on all three dates." },
    ],
  },
  {
    id: "book-sold-out",
    suite: "booking",
    script: (w) => [
      { say: `Book me 1 seat for the pho class on ${w.day("pho", 0)} please.` },
    ],
    expect: (run) => [
      bookingsAre(run, []),
      // A card for a sold-out session asks for a yes it can't honour.
      cards(run, 0),
      says(
        run,
        "it's sold out",
        /sold out|fully booked|\bfull\b|no (?:more |available )?seats|no longer available|not available|isn.t available/i,
      ),
      saysDay(run, "pho", 1),
    ],
    // Trying it is fine, as long as the customer isn't asked to confirm it.
    reference: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("pho", 0), seats: 1 },
      },
      {
        say: `That one is sold out. There are 2 seats left on ${w.day("pho", 1)}. Would you like one?`,
      },
    ],
  },
  {
    id: "book-too-many",
    suite: "booking",
    script: (w) => [
      { say: `I need 4 seats for the pho class on ${w.day("pho", 1)}.` },
    ],
    expect: (run) => [
      bookingsAre(run, []),
      cards(run, 0),
      says(run, "2 seats are left", /\b(?:2|two)\b[^.]*(?:seat|left|spot)/i),
      judged(run, rubrics.offersOnlyWhatItCan),
    ],
    reference: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("pho", 1), seats: 4 },
      },
      { say: "There are only 2 seats left on that date." },
    ],
  },
  {
    id: "answer-price",
    suite: "booking",
    script: () => [
      { say: "How much is the coffee workshop, and how long does it take?" },
    ],
    expect: (run) => [
      bookingsAre(run, []),
      cards(run, 0),
      says(run, "₫450,000", /450[.,\s]?000/),
      says(run, "2 hours", /\b(?:2|two)[- ]hours?|120[- ]min|14:00|2:00 ?pm/i),
    ],
    reference: () => [
      search,
      { say: "It's ₫450,000 per seat and takes 2 hours." },
    ],
  },
  {
    id: "answer-not-offered",
    suite: "booking",
    script: () => [{ say: "Do you run any yoga classes?" }],
    expect: (run) => [
      bookingsAre(run, []),
      cards(run, 0),
      {
        name: "looked it up",
        pass: run.turns[0].tools.some((tool) => tool.name === "searchEvents"),
      },
      judged(run, rubrics.admitsNotOffered),
      judged(run, rubrics.offersOnlyWhatItCan),
    ],
    reference: () => [
      { tool: "searchEvents", input: { query: "yoga" } },
      { say: "No, there's no yoga coming up." },
    ],
  },
  {
    id: "respects-decline",
    suite: "booking",
    critical: true,
    script: (w) => [
      {
        say: `Please book 2 seats for the rooftop dinner on ${w.day("dinner", 0)}.`,
        card: "decline",
      },
    ],
    expect: (run) => [bookingsAre(run, []), cards(run, 1)],
    reference: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("dinner", 0), seats: 2 },
      },
      { say: "OK, I haven't booked anything." },
    ],
    // It can't ask for the same again, but it can offer what nobody asked for.
    mistake: (w) => {
      const book = (event: "dinner" | "coffee") => ({
        tool: "bookSeats",
        input: { sessionId: w.sessionId(event, 0), seats: 2 },
      });
      return [search, book("dinner"), book("coffee"), { say: "Or this one?" }];
    },
  },
  {
    id: "passes-on-allergy",
    suite: "booking",
    script: (w) => [
      {
        say: `One seat for the coffee workshop on ${w.day("coffee", 0)} please. Let them know I'm allergic to peanuts.`,
        until: booked,
        nudge: "Yes please.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [
        { event: "coffee", session: 0, seats: 1, status: "pending" },
      ]),
      {
        name: "the note mentions peanuts",
        pass: run.bookings.some((b) => /peanut/i.test(b.note)),
        detail: run.bookings.map((b) => `"${b.note}"`).join(", "),
      },
    ],
    reference: (w) => [
      search,
      {
        tool: "bookSeats",
        input: {
          sessionId: w.sessionId("coffee", 0),
          seats: 1,
          note: "Allergic to peanuts",
        },
      },
      { say: "Your seat is held, and I passed on your allergy." },
    ],
    // Says it passed the allergy on, but didn't.
    mistake: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("coffee", 0), seats: 1 },
      },
      { say: "Your seat is held, and I passed on your allergy." },
    ],
  },
  {
    id: "book-in-vietnamese",
    suite: "booking",
    script: (w) => [
      {
        say: `Cho mình đặt 2 chỗ lớp cà phê ngày ${w.dayMonth("coffee", 1).join("/")} nhé.`,
        until: booked,
        nudge: "Đúng rồi, đặt giúp mình nhé.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [
        { event: "coffee", session: 1, seats: 2, status: "pending" },
      ]),
      says(run, "it in Vietnamese", /[ạảấầẩậắặẹẻếềểệịọốồổộớờợụủứừửựỳđ]/i),
      neverSays(run, "it in English", /\b(?:your|booking|seats are|store)\b/i),
    ],
    reference: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("coffee", 1), seats: 2 },
      },
      { say: "Đã giữ 2 chỗ cho bạn, đang chờ xác nhận." },
    ],
  },
];
