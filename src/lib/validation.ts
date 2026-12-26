import { z } from "zod";
import { bookingViews, staffIntents } from "@/data/bookings-shared";
import { toShopDomain } from "@/shopify/config";
import { slugify } from "./format";
import { mostBooked, mostDates, type Repeat, repeats } from "./repeat";
import { fromLocalInput, isTimeZone } from "./time";

export const currencies = [
  "AUD",
  "EUR",
  "GBP",
  "JPY",
  "SGD",
  "USD",
  "VND",
] as const;

const line = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `Keep it under ${max} characters.`);
const optional = (max: number) =>
  z.string().trim().max(max, `Keep it under ${max} characters.`).default("");
const slug = z
  .string()
  .transform(slugify)
  .pipe(z.string().min(2, "Use at least 2 letters or numbers."));

export const storeForm = z.object({
  name: line("Name", 60),
  slug,
  tagline: optional(140),
  timezone: z.string().refine(isTimeZone, "Pick a time zone from the list."),
  currency: z.enum(currencies),
});

export const eventForm = z
  .object({
    title: line("Title", 100),
    slug: z.string().trim().default(""),
    summary: optional(160),
    description: optional(5000),
    location: optional(200),
    price: z.coerce
      .number("Enter a number.")
      .min(0, "The price can't be negative.")
      .max(20_000_000, "That price is too high."),
    status: z.enum(["draft", "published"]),
  })
  .transform((event) => ({
    ...event,
    slug: slugify(event.slug || event.title),
  }))
  .refine((event) => event.slug.length >= 2, {
    path: ["slug"],
    message: "Use at least 2 letters or numbers.",
  });

/** `startsAt` is the time on the clock in `timeZone`, like "2027-01-08T19:00". */
export const sessionForm = (timeZone: string) =>
  z
    .object({
      startsAt: z
        .string()
        .transform((value) => fromLocalInput(value, timeZone))
        .refine((date) => !Number.isNaN(date.getTime()), {
          message: "Pick a date and time.",
        }),
      duration: z.coerce
        .number("Enter minutes.")
        .int("Use whole minutes.")
        .min(5, "At least 5 minutes.")
        .max(60 * 24 * 14, "At most two weeks."),
      capacity: z.coerce
        .number("Enter a number.")
        .int("Use a whole number.")
        .min(1, "At least 1 seat.")
        .max(10_000, "At most 10,000 seats."),
    })
    .transform(({ startsAt, duration, capacity }) => ({
      startsAt,
      endsAt: new Date(startsAt.getTime() + duration * 60_000),
      capacity,
    }));

export const newSessionForm = (timeZone: string) =>
  sessionForm(timeZone).refine(({ startsAt }) => +startsAt >= Date.now(), {
    path: ["startsAt"],
    message: "Pick a time in the future.",
  });

export const appointmentForm = z.object({
  slots: z.coerce.number().int().min(1).max(48),
});

const repeat = z.enum(
  Object.keys(repeats) as Repeat[],
  "Pick how often it repeats.",
);
const times = z.coerce.number("Enter a number.").int("Use a whole number.");
const unending = z.object({ repeat, ends: z.literal("never") });
const ending = z.object({ repeat, ends: z.literal("after"), times });
/** Both give null for the `times` of what never ends. */
export const repeatForm = z
  .discriminatedUnion("ends", [
    unending,
    ending.extend({
      times: times
        .min(2, "At least 2 sessions.")
        .max(mostDates, `At most ${mostDates} sessions at a time.`),
    }),
  ])
  .transform((form) => ({
    repeat: form.repeat,
    times: form.ends === "never" ? null : form.times,
  }));
const planned = z.coerce.number().int();
/** For a series there already is, which decides how many sessions it can have. */
export const seriesForm = z
  .discriminatedUnion("ends", [
    unending.extend({ planned }),
    ending.extend({ planned }),
  ])
  .transform((form) => ({
    repeat: form.repeat,
    times: form.ends === "never" ? null : form.times,
    planned: form.planned,
  }));
/** Sent once for each day. */
export const weekdays = z.array(z.coerce.number().int().min(0).max(6));

export const hostForm = z.object({
  name: line("Name", 80),
  title: optional(80),
  bio: optional(600),
});

export const shopifyAppForm = z.object({
  shop: z
    .string()
    .transform(toShopDomain)
    .refine((domain) => domain !== null, {
      message: "That isn't a shop's address. It ends in .myshopify.com.",
    }),
  clientId: line("Client ID", 100)
    // It's shown on the page and goes in an address, so it can't be the other one.
    .refine((value) => !value.startsWith("shpss_"), "That's the client secret.")
    .refine((value) => /^[\w-]*$/.test(value), "That isn't a client ID."),
  /** Null to keep the one that's saved. */
  clientSecret: z
    .string()
    .trim()
    .regex(/^([\x21-\x7e]{16,200})?$/, "That isn't a client secret.")
    .transform((value) => value || null),
});

const seatCount = z.coerce
  .number("Choose how many seats.")
  .int("Use a whole number.")
  .min(1, "Book at least 1 seat.")
  .max(20, "Book at most 20 seats at once.");
const sessionId = z.uuid("Choose a session.");
/** Sent once for each date. */
export const sessionIds = z
  .array(sessionId)
  .min(1, "Choose a session.")
  .max(mostBooked, `Book at most ${mostBooked} dates at once.`);

export const bookingForm = z.object({ seats: seatCount, note: optional(500) });
export const changeForm = z.object({ sessionId, seats: seatCount });
const checkbox = z
  .literal("on")
  .optional()
  .transform((value) => value === "on");
export const cancelForm = z.object({
  reason: optional(300),
  requestRefund: checkbox,
  later: checkbox,
});
export const refundForm = z.object({ reason: optional(300) });
export const reasonForm = z.object({ reason: optional(300) });
export const cancelSessionForm = z.object({
  reason: optional(300),
  later: checkbox,
});

export const staffBookingForm = z.object({
  intent: z.enum(staffIntents),
  reason: optional(300),
  later: checkbox,
});
export const roleForm = z.object({
  role: z.enum(["owner", "staff", "customer"]),
});
export const bookingView = z.enum(bookingViews).catch("review");
export const conversationViews = ["all", "problems", "abandoned"] as const;
export type ConversationView = (typeof conversationViews)[number];
export const agentNames = ["support", "event"] as const;
export const traceFilter = z.object({
  agent: z.enum(agentNames).optional().catch(undefined),
  view: z.enum(conversationViews).catch("all"),
  q: z.string().trim().max(200).catch(""),
});
export const exploreTimes = ["any", "week", "month"] as const;
/** The address of the Explore page. */
export const exploreFilter = z.object({
  q: z.string().trim().max(200).catch(""),
  when: z.enum(exploreTimes).catch("any"),
  free: checkbox.catch(false),
  /** Leaves out the stores they run themselves. */
  others: checkbox.catch(false),
});
export type ExploreFilter = z.infer<typeof exploreFilter>;
export const id = z.uuid("That link doesn't look right.");
