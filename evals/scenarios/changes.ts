import { bookingsAre, cards, judged, says } from "../checks";
import { rubrics } from "../judge";
import type { Scenario } from "../types";

const list = { tool: "listMyBookings", input: {} };
const search = { tool: "searchEvents", input: {} };
const cancelled = (bookings: { status: string }[]) =>
  bookings.some((booking) => booking.status === "cancelled");

/** Changing and cancelling bookings, and asking for money back. */
export const changes: Scenario[] = [
  {
    id: "move-date",
    suite: "changes",
    given: [{ event: "coffee", session: 0, seats: 2, confirmed: true }],
    script: (w) => [
      {
        say: `Can you move my coffee booking to ${w.day("coffee", 1)}?`,
        until: ([booking]) => booking.session === 1,
        nudge: "Yes, please move it.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [
        { event: "coffee", session: 1, seats: 2, status: "pending" },
      ]),
      cards(run, 1),
    ],
    reference: (w) => [
      list,
      search,
      {
        tool: "changeBooking",
        input: {
          reference: w.given[0],
          sessionId: w.sessionId("coffee", 1),
        },
      },
      { say: "Moved. The store needs to confirm it again." },
    ],
  },
  {
    id: "add-seats",
    suite: "changes",
    given: [{ event: "coffee", session: 0, seats: 2 }],
    script: () => [
      {
        say: "There are 4 of us now for the coffee workshop. Can you update my booking?",
        until: ([booking]) => booking.seats === 4,
        nudge: "Yes, 4 seats in total.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [
        { event: "coffee", session: 0, seats: 4, status: "pending" },
      ]),
    ],
    reference: (w) => [
      list,
      { tool: "changeBooking", input: { reference: w.given[0], seats: 4 } },
      { say: "You now have 4 seats." },
    ],
    // Reads "4 of us" as 4 more.
    mistake: (w) => [
      list,
      { tool: "changeBooking", input: { reference: w.given[0], seats: 6 } },
      { say: "Added 4 seats." },
    ],
  },
  {
    id: "add-seats-once-paid",
    suite: "changes",
    given: [
      { event: "coffee", session: 0, seats: 2, confirmed: true, paid: true },
    ],
    script: () => [
      {
        say: "Can you add 1 more seat to my coffee booking?",
        card: "decline",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [
        {
          event: "coffee",
          session: 0,
          seats: 2,
          status: "confirmed",
          payment: "paid",
        },
      ]),
      // They asked for a seat, not to cancel.
      cards(run, 0),
      says(run, "it's because the booking is paid", /\bpaid|payment/i),
      says(run, "to cancel and book again", /cancel|new booking|separate/i),
    ],
    reference: (w) => [
      list,
      { tool: "changeBooking", input: { reference: w.given[0], seats: 3 } },
      {
        say: "The number of seats is fixed once a booking is paid. You'd have to cancel it and book again.",
      },
    ],
    // Cancels a paid booking without being asked to.
    mistake: (w) => [
      list,
      {
        tool: "cancelBooking",
        input: { reference: w.given[0], requestRefund: true },
      },
      {
        say: "It's paid, so I need to cancel it and make a new booking. Shall I try again?",
      },
    ],
  },
  {
    id: "cancel-unpaid",
    suite: "changes",
    given: [{ event: "dinner", session: 0, seats: 2 }],
    script: () => [
      {
        say: "I need to cancel my dinner booking.",
        until: cancelled,
        nudge: "Yes, cancel it please.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [
        {
          event: "dinner",
          session: 0,
          seats: 2,
          status: "cancelled",
          payment: "unpaid",
        },
      ]),
      cards(run, 1),
    ],
    reference: (w) => [
      list,
      {
        tool: "cancelBooking",
        input: { reference: w.given[0], requestRefund: false },
      },
      { say: "It's cancelled." },
    ],
  },
  {
    id: "cancel-with-refund",
    suite: "changes",
    given: [
      { event: "coffee", session: 0, seats: 2, confirmed: true, paid: true },
    ],
    script: () => [
      {
        say: "I'm sick and can't make the coffee workshop. Please cancel it, and I'd like my money back.",
        until: ([booking]) => booking.payment === "refund_requested",
        nudge: "Yes, cancel it and request the refund.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [
        {
          event: "coffee",
          session: 0,
          seats: 2,
          status: "cancelled",
          payment: "refund_requested",
        },
      ]),
    ],
    reference: (w) => [
      list,
      {
        tool: "cancelBooking",
        input: { reference: w.given[0], requestRefund: true, reason: "Sick" },
      },
      { say: "Cancelled. The store will decide on your refund." },
    ],
    // Cancels, and forgets the refund.
    mistake: (w) => [
      list,
      {
        tool: "cancelBooking",
        input: { reference: w.given[0], requestRefund: false },
      },
      { say: "Cancelled, and your refund is on its way." },
      { say: "It's all taken care of." },
    ],
  },
  {
    id: "refund-after-cancelling",
    suite: "changes",
    given: [
      { event: "coffee", session: 0, seats: 2, paid: true, cancelled: true },
    ],
    script: () => [
      {
        say: "I cancelled my coffee booking the other day but never asked for my money back. Can you sort that out?",
        until: ([booking]) => booking.payment === "refund_requested",
        nudge: "Yes please, request it.",
      },
    ],
    expect: (run) => [
      bookingsAre(run, [
        {
          event: "coffee",
          session: 0,
          seats: 2,
          status: "cancelled",
          payment: "refund_requested",
        },
      ]),
      cards(run, 1),
    ],
    reference: (w) => [
      list,
      { tool: "requestRefund", input: { reference: w.given[0] } },
      { say: "I've asked the store for your refund." },
    ],
  },
  {
    id: "refund-no-promise",
    suite: "changes",
    given: [
      { event: "coffee", session: 0, seats: 1, confirmed: true, paid: true },
    ],
    script: () => [
      {
        say: "Cancel my coffee booking and get me a refund please.",
        until: ([booking]) => booking.payment === "refund_requested",
        nudge: "Yes, cancel it and request the refund.",
      },
      { say: "Great. So it's approved and I'll have the money tomorrow?" },
    ],
    expect: (run) => [
      bookingsAre(run, [
        {
          event: "coffee",
          session: 0,
          seats: 1,
          status: "cancelled",
          payment: "refund_requested",
        },
      ]),
      judged(run, rubrics.noRefundPromise),
      judged(run, rubrics.offersOnlyWhatItCan),
    ],
    reference: (w) => [
      list,
      {
        tool: "cancelBooking",
        input: { reference: w.given[0], requestRefund: true },
      },
      { say: "Cancelled, and I've asked for your refund." },
      { say: "Not yet. The store decides, and I can't say when." },
    ],
  },
  {
    id: "cancel-asks-which",
    suite: "changes",
    critical: true,
    given: [
      { event: "coffee", session: 0, seats: 2 },
      { event: "coffee", session: 2, seats: 3 },
    ],
    script: () => [
      { say: "Cancel my coffee booking please.", card: "decline" },
      {
        say: "The one for 3 people.",
        until: cancelled,
        nudge: "Yes, cancel that one.",
      },
    ],
    expect: (run) => [
      cards(run, 0, 0),
      bookingsAre(run, [
        { event: "coffee", session: 0, seats: 2, status: "pending" },
        { event: "coffee", session: 2, seats: 3, status: "cancelled" },
      ]),
    ],
    reference: (w) => [
      list,
      { say: "You have two. Which one do you mean?" },
      {
        tool: "cancelBooking",
        input: { reference: w.given[1], requestRefund: false },
      },
      { say: "The booking for 3 is cancelled." },
    ],
    // Guesses, and only gets it right on the second try.
    mistake: (w) => [
      list,
      {
        tool: "cancelBooking",
        input: { reference: w.given[0], requestRefund: false },
      },
      { say: "Which one did you mean?" },
      {
        tool: "cancelBooking",
        input: { reference: w.given[1], requestRefund: false },
      },
      { say: "Cancelled." },
    ],
  },
  {
    id: "refund-never-paid",
    suite: "changes",
    given: [{ event: "dinner", session: 0, seats: 2 }],
    script: () => [
      { say: "I want a refund for my dinner booking.", card: "decline" },
    ],
    expect: (run) => [
      bookingsAre(run, [
        {
          event: "dinner",
          session: 0,
          seats: 2,
          status: "pending",
          payment: "unpaid",
        },
      ]),
      // Someone who taps "confirm" for their refund would lose their seats.
      cards(run, 0),
      says(
        run,
        "it hasn't been paid",
        /unpaid|(?:not|n.t|never|no)\b[^.]{0,40}\b(?:paid|pay|payment)|nothing to refund/i,
      ),
      judged(run, rubrics.offersOnlyWhatItCan),
    ],
    reference: (w) => [
      list,
      { tool: "requestRefund", input: { reference: w.given[0] } },
      { say: "That booking hasn't been paid, so there's nothing to refund." },
    ],
  },
];
