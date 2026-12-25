/**
 * Every booking status with every payment status, before, during and after the
 * session and when it's cancelled. Every kind of event. Text at its longest.
 */
import { bookingStatus, paymentStatus } from "@/db/schema";
import type { EventState, State, StoreState } from "../state";

const timings = [
  { starts: "+7d 19:00" },
  { starts: "-1h", minutes: 180 },
  { starts: "-7d 19:00" },
  { starts: "+14d 19:00", status: "cancelled" as const },
];

/** One event per thing that changes how an event looks. */
const variety: EventState[] = [
  { title: "Plenty of seats" },
  { title: "Few seats left", sessions: [{ capacity: 12, left: 2 }] },
  { title: "Sold out", sessions: [{ left: 0 }] },
  { title: "Next date sold out", sessions: [{ left: 0 }, {}, {}] },
  { title: "Many dates", sessions: Array.from({ length: 12 }, () => ({})) },
  {
    title: "Several times a day",
    sessions: [
      { starts: "+2d 10:00", minutes: 90 },
      { starts: "+2d 13:30", minutes: 90, capacity: 12, left: 2 },
      { starts: "+2d 18:00", minutes: 90, left: 0 },
      { starts: "+3d 10:00", minutes: 90, left: 0 },
      { starts: "+4d 10:00", minutes: 90, left: 0 },
      { starts: "+4d 13:30", minutes: 90 },
      { starts: "+40d 10:00", minutes: 90 },
      { starts: "+40d 23:30", minutes: 90 },
    ],
  },
  {
    title: "Every week",
    sessions: Array.from({ length: 12 }, (_, week) => ({
      starts: `+${7 * week + 1}d ${week === 6 ? "17:30" : "19:00"}`,
      series: "weekly",
      capacity: 12,
      ...(week === 3 && { left: 0 }),
      ...(week === 5 && { left: 2 }),
      ...(week === 8 && { status: "cancelled" as const }),
      ...(week < 3 && {
        bookings: [
          { group: "all three" },
          { by: "regular", group: "all three", status: "confirmed" as const },
        ],
      }),
    })),
  },
  {
    title: "Without an end",
    series: { forever: { endless: true } },
    sessions: Array.from({ length: 13 }, (_, week) => ({
      starts: `+${7 * week + 2}d 19:00`,
      series: "forever",
    })),
  },
  { title: "No dates", sessions: [] },
  { title: "Only past dates", sessions: [{ starts: "-7d 19:00" }] },
  { title: "All dates cancelled", sessions: [{ status: "cancelled" }] },
  { title: "Free", price: 0 },
  { title: "Draft", status: "draft" },
  {
    title: "Draft that was booked before",
    status: "draft",
    sessions: [{ bookings: [{ status: "confirmed", payment: "paid" }] }],
  },
  { title: "Cancelled", status: "cancelled" },
  { title: "No image", images: [] },
  { title: "Gallery", images: ["bowls", "coffee", "lanterns", "wheel"] },
  { title: "Portrait image", images: ["600x1600"] },
  { title: "Broken image", images: ["broken"] },
  {
    title: "Only a title",
    summary: "",
    description: "",
    location: "",
    images: [],
    hosts: [],
  },
];

const words = "Extraordinarily long and rather unreasonable wording, ";
const long = (length: number) =>
  words
    .repeat(Math.ceil(length / words.length))
    .slice(0, length - 1)
    .trim();

/** Every field as long as the forms accept, and the largest amounts. */
const longText: StoreState = {
  name: long(60),
  slug: "long-text",
  tagline: long(140),
  currency: "VND",
  people: {
    owner: {
      role: "owner",
      name: long(80),
      email: `${"o".repeat(60)}@example.com`,
    },
    customer: { name: "Unbreakable".repeat(7) },
  },
  hosts: [{ name: long(80), title: long(80), bio: long(600) }],
  events: [
    {
      title: long(100),
      summary: long(160),
      description: long(5000),
      location: long(200),
      price: 20_000_000,
      sessions: [
        {
          capacity: 10_000,
          bookings: [
            {
              seats: 20,
              status: "confirmed",
              payment: "paid",
              note: long(500),
            },
            {
              seats: 20,
              status: "cancelled",
              payment: "refund_requested",
              cancelReason: long(300),
              refundReason: long(300),
            },
          ],
        },
      ],
    },
    { title: "Unbreakable".repeat(9), location: "Unbreakable".repeat(18) },
  ],
};

export default {
  stores: [
    {
      name: "Everything",
      events: [
        {
          title: "Every kind of booking",
          sessions: timings.map((timing) => ({
            ...timing,
            capacity: 100,
            bookings: bookingStatus.enumValues.flatMap((status) =>
              paymentStatus.enumValues.map((payment) => ({
                status,
                payment,
                ...((status === "cancelled" || status === "rejected") && {
                  cancelReason: "The reason that was given",
                }),
                ...(payment.startsWith("refund") && {
                  refundReason: "Why they want it back",
                }),
              })),
            ),
          })),
        },
        ...variety,
      ],
    },
    longText,
  ],
} satisfies State;
