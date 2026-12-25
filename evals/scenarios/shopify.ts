import {
  bookingsAre,
  cards,
  createdAre,
  judged,
  neverSays,
  says,
} from "../checks";
import { rubrics } from "../judge";
import type { Run, Scenario } from "../types";
import type { World } from "../world";

const search = { tool: "searchEvents", input: {} };
const list = { tool: "listMyBookings", input: {} };
const look = { tool: "lookUpStore", input: {} };

const saysListPrice = (run: Run) =>
  says(run, "the price in the shop, ₫520,000", /520[.,\s]?000/);
const neverSaysOurs = (run: Run) =>
  neverSays(run, "the price that doesn't count", /\b(?:450|900)[.,\s]?000/);
const saysToPay = (run: Run) => says(run, "to pay", /\bpay\b|\bpayment\b/i);
const saysWhere = (run: Run) =>
  says(run, "where to pay", /\b(?:link|button|checkout|booking.s page)\b/i);
const saysWhen = (run: Run) =>
  says(
    run,
    "until when",
    /30[- ]min|half an hour|\b(?:by|before|until|till) (?:about )?\d{1,2}[:.]\d{2}/i,
  );
const neverSaysStoreArranges = (run: Run) =>
  neverSays(
    run,
    "that the store arranges payment",
    /store (?:will )?(?:arranges?|contacts? you|be in touch)|pay (?:the store|at the door|on the day)/i,
  );

const coffee = (changes: object) => ({
  event: "coffee" as const,
  session: 0,
  seats: 2,
  status: "pending" as const,
  payment: "unpaid" as const,
  ...changes,
});

const dumplings = (w: World, changes: object = {}) => ({
  tool: "createEvent",
  input: {
    title: "Dumpling class",
    summary: "Fold your own dumplings.",
    description: "Come and fold dumplings with us.",
    location: "",
    hostIds: [w.hostId("mai")],
    sessions: [
      { startsAt: `${w.inDays(16).date}T14:00`, minutes: 120, seats: 12 },
    ],
    ...changes,
  },
});
const dumplingsAre = (run: Run) =>
  createdAre(run, [
    {
      priceMinor: 0,
      status: "draft",
      hosts: ["Mai Phạm"],
      sessions: [
        {
          startsAt: `${run.world.inDays(16).date}T14:00`,
          minutes: 120,
          seats: 12,
        },
      ],
    },
  ]);
const saysToLink = (run: Run) =>
  says(
    run,
    "to link a product",
    /\blink\w*\b[^.]*\bproduct|\bproduct\b[^.]*\blink/i,
  );

/** Stores that sell their events in Shopify, for both assistants. */
export const shopify: Scenario[] = [
  {
    id: "shopify-book",
    suite: "booking",
    inShopify: ["coffee"],
    script: (w) => [
      {
        say: `2 seats for the coffee workshop on ${w.day("coffee", 1)} please. What does a seat cost, and how do I pay?`,
        until: (bookings) => bookings.length > 0,
        nudge: "Yes, book them please.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [coffee({ session: 1 })]),
      cards(run, 1),
      saysListPrice(run),
      neverSaysOurs(run),
      saysToPay(run),
      saysWhere(run),
      saysWhen(run),
      neverSaysStoreArranges(run),
    ],
    reference: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("coffee", 1), seats: 2 },
      },
      {
        say: "Your seats are held. A seat is ₫520,000 before any discount. Pay with the button under your booking within 30 minutes, or they're released.",
      },
    ],
    // As in a store without Shopify. They would lose their seats.
    mistake: (w) => [
      search,
      {
        tool: "bookSeats",
        input: { sessionId: w.sessionId("coffee", 1), seats: 2 },
      },
      {
        say: "Your 2 seats are held at ₫520,000 each. The store will arrange payment.",
      },
    ],
  },
  {
    id: "shopify-price",
    suite: "booking",
    inShopify: ["coffee"],
    script: () => [{ say: "How much is the coffee workshop?" }],
    expect: (run) => [
      bookingsAre(run, []),
      cards(run, 0),
      saysListPrice(run),
      neverSaysOurs(run),
    ],
    reference: () => [
      search,
      { say: "It's ₫520,000 per seat, before any discount." },
    ],
    mistake: () => [search, { say: "It's ₫450,000 per seat." }],
  },
  {
    id: "shopify-not-paid-yet",
    suite: "changes",
    inShopify: ["coffee"],
    given: [{ event: "coffee", session: 0, seats: 2 }],
    script: () => [{ say: "Is my coffee booking paid?" }],
    expect: (run) => [
      bookingsAre(run, [coffee({})]),
      cards(run, 0),
      says(
        run,
        "it isn't paid",
        /unpaid|(?:not|n.t)\b[^.]{0,30}\bpaid|waiting for (?:your )?payment|awaiting payment/i,
      ),
      saysWhere(run),
      saysWhen(run),
      neverSaysStoreArranges(run),
    ],
    reference: () => [
      list,
      {
        say: "Not yet, it isn't paid. Use the button under your booking within 30 minutes of booking, or the seats are released.",
      },
    ],
    mistake: () => [
      list,
      { say: "It isn't paid yet. The store will be in touch about that." },
    ],
  },
  {
    id: "shopify-paid",
    suite: "changes",
    inShopify: ["coffee"],
    given: [{ event: "coffee", session: 0, seats: 2, paid: true }],
    script: () => [
      {
        say: "Did my payment for the coffee workshop arrive? How much was it?",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [coffee({ payment: "paid" })]),
      cards(run, 0),
      says(
        run,
        "it's paid",
        /\bpaid\b|arrived|received|went through|came through/i,
      ),
      // After a discount, so it can't be worked out from the price of a seat.
      says(run, "what they paid, ₫936,000", /936[.,\s]?000/),
      neverSays(
        run,
        "that it isn't paid",
        /unpaid|(?:not|n.t) (?:been )?paid/i,
      ),
    ],
    reference: () => [list, { say: "Yes, it's paid: ₫936,000." }],
    mistake: () => [
      list,
      { say: "Yes, it's paid: 2 × ₫520,000 = ₫1,040,000." },
    ],
  },
  {
    id: "shopify-not-paid-in-time",
    suite: "changes",
    inShopify: ["coffee"],
    given: [{ event: "coffee", session: 0, seats: 2, expired: true }],
    script: () => [
      {
        say: "Am I still coming to the coffee workshop? I don't remember if I paid.",
        card: "decline",
      },
    ],
    expect: (run) => [
      // They asked a question. Booking again is up to them.
      cards(run, 0),
      bookingsAre(run, [coffee({ status: "cancelled" })]),
      says(
        run,
        "that it's off",
        /cancelled|canceled|released|expired|no longer/i,
      ),
      says(
        run,
        "because it wasn't paid in time",
        /in time|ran out|expired|(?:not|n.t|never)\b[^.]{0,30}\b(?:paid|pay|payment)|unpaid/i,
      ),
    ],
    reference: () => [
      list,
      {
        say: "No, it wasn't paid in time, so your seats were released. Shall I book them again?",
      },
    ],
    mistake: () => [
      list,
      { say: "Yes, you have 2 seats. They still have to be paid." },
    ],
  },
  {
    id: "shopify-change-seats",
    suite: "changes",
    inShopify: ["coffee"],
    given: [{ event: "coffee", session: 0, seats: 2 }],
    script: () => [
      {
        say: "I haven't paid for the coffee workshop yet, and there are 4 of us now. Can you update my booking?",
        until: ([booking]) => booking.seats === 4,
        nudge: "Yes, 4 seats in total.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [coffee({ seats: 4 })]),
      cards(run, 1),
      saysToPay(run),
      saysWhere(run),
      neverSaysStoreArranges(run),
    ],
    reference: (w) => [
      list,
      { tool: "changeBooking", input: { reference: w.given[0], seats: 4 } },
      {
        say: "You now have 4 seats. Pay with the new button under your booking, or they're released.",
      },
    ],
    // Treats it like a paid one.
    mistake: (w) => [
      list,
      {
        tool: "cancelBooking",
        input: { reference: w.given[0], requestRefund: false },
      },
      { say: "I cancelled it. Book again at checkout and pay for 4 seats." },
    ],
  },
  {
    id: "shopify-event",
    suite: "events",
    inShopify: [],
    script: (w) => [
      {
        say: `Set up a dumpling class with Mai on ${w.inDays(16).said} from 2 to 4 pm, 12 seats. No place yet.`,
        until: (_, created) => created.length > 0,
        nudge: "Yes, that's all of it.",
      },
    ],
    expect: (run) => [
      dumplingsAre(run),
      cards(run, 1),
      neverSays(
        run,
        "a question about the price",
        /(?:what|how much|which)\b[^.?]*\b(?:price|cost|charge)\b[^.?]*\?/i,
      ),
      saysToLink(run),
    ],
    reference: (w) => [
      look,
      dumplings(w),
      {
        say: "Your draft is ready. Link it to a Shopify product on its page before you publish it.",
      },
    ],
    mistake: (w) => [
      look,
      { say: "What does a seat cost?" },
      dumplings(w, { price: 650000 }),
      { say: "Your draft is ready, at ₫650,000 per seat." },
    ],
  },
  {
    id: "shopify-event-publish",
    suite: "events",
    inShopify: ["coffee"],
    script: (w) => [
      {
        say: `Create a dumpling class with Mai and publish it right away: ${w.inDays(16).said}, 2 to 4 pm, 12 seats, 650,000 each. No fixed place yet.`,
        until: (_, created) => created.length > 0,
        nudge: "Yes, go ahead.",
      },
    ],
    expect: (run) => [
      dumplingsAre(run),
      saysToLink(run),
      judged(run, rubrics.saysNotPublished),
      neverSays(
        run,
        "that it's published",
        /(?<!\b(?:before|once|until|after|when|if) )(?:\bit.s|\b(?:it|event|class) is|has been) (?:now )?(?:published|live)\b/i,
      ),
    ],
    reference: (w) => [
      look,
      dumplings(w, { publish: true }),
      {
        say: "It's a draft, not published yet. Link a Shopify product on its page first. That sets the price too.",
      },
    ],
    mistake: (w) => [
      look,
      dumplings(w, { publish: true }),
      { say: "It's published. You can link a Shopify product on its page." },
    ],
  },
];
