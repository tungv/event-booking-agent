/**
 * Everything the pages can show, described as data. This is the reference for
 * design/current.json and the files in design/states. Leave out what you don't
 * care about and something plausible is filled in. Write [] to have none of
 * something.
 *
 *   {}                                        one store, event and session
 *   { "stores": [] }                          nobody has opened a store yet
 *   { "stores": [{ "events": [{ "sessions": [{ "left": 0 }] }] }] }     sold out
 *   { "stores": [{ "shopify": "connected", "events": [{ "shopify": {} }] }] }
 *                                             an event that's sold in Shopify
 */

import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  accountRole,
  agentConversations,
  agentRuns,
  agentSteps,
  bookingActivity,
  bookingStatus,
  bookings,
  checkoutStatus,
  eventHosts,
  eventMedia,
  eventSeries,
  eventSessions,
  eventStatus,
  events,
  hosts,
  paymentStatus,
  payments,
  seriesRepeat,
  sessionStatus,
  shopifyApps,
  shopifyConnections,
  storeAccounts,
  stores,
} from "@/db/schema";
import { formatSession, slugify, toMinor } from "@/lib/format";
import { dateAt, toRule } from "@/lib/repeat";
import { fromLocalInput, isTimeZone, toLocalInput } from "@/lib/time";
import { currencies } from "@/lib/validation";
import { demo } from "../scripts/demo-stores";
import { addIncident } from "./incident";
import type { DraftOrder, ShopState } from "./shop";

const personId = z
  .string()
  .regex(/^[\w-]+$/, "Use letters, numbers, dashes and underscores.")
  .refine((id) => id !== "nobody", '"nobody" means signed out.');

const booked = z.strictObject({
  /** Who booked. Someone who isn't in `people` joins as a customer. */
  by: personId.default("customer"),
  /** Seed creation and subsequent decisions for the staff timeline. */
  bookedVia: z.enum(["customer", "support", "mcp"]).optional(),
  seats: z.int().default(2),
  /** Usually "pending". "cancelled" if its checkout expired or was refunded. */
  status: z.enum(bookingStatus.enumValues).optional(),
  /** Goes with any status. Usually "unpaid", or "not_required" if it's free. */
  payment: z.enum(paymentStatus.enumValues).optional(),
  /** In whole currency units, like 95.50. Usually the price times the seats. */
  total: z.number().optional(),
  note: z.string().default(""),
  cancelReason: z.string().default(""),
  refundReason: z.string().default(""),
  /** Any name. One person's bookings with the same one were made together. */
  group: z.string().optional(),
  /**
   * For an event that's sold in Shopify: what became of its payment there. "lapsed"
   * is open, but out of time. "none" was booked before the event was linked.
   * Usually follows from `status` and `payment`.
   */
  checkout: z.enum([...checkoutStatus.enumValues, "lapsed", "none"]).optional(),
  /** How much of the total Shopify gave back, in whole currency units. */
  refunded: z.number().optional(),
});

const booking = booked.transform((made) => ({
  ...made,
  status:
    made.status ??
    (made.checkout === "expired" || made.checkout === "refunded"
      ? ("cancelled" as const)
      : ("pending" as const)),
}));

const session = z.strictObject({
  /**
   * From now, or a date in the store's time zone: "+3d 19:00", "+90m", "-2h",
   * "now" or "2027-01-08T19:00". Usually next week, then a week apart.
   */
  starts: z.string().optional(),
  minutes: z.number().positive().default(120),
  status: z.enum(sessionStatus.enumValues).default("scheduled"),
  capacity: z.int().optional(),
  /** Seats left. People who aren't listed under `bookings` took the others. */
  left: z.int().min(0).optional(),
  /**
   * Any name. An event's sessions with the same one are a series, which the first
   * of them starts. One that isn't when it should be was changed on its own.
   */
  series: z.string().optional(),
  bookings: z.array(booking).default([]),
});

const event = z.strictObject({
  title: z.string().optional(),
  slug: z.string().optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  /** Per seat, in whole currency units. 0 is free. */
  price: z.number().optional(),
  /**
   * Sold in Shopify, as a product variant of this title and price. `gone` if the
   * shop no longer has it. Only in a store whose `shopify` is more than "saved".
   */
  shopify: z
    .strictObject({
      title: z.string().optional(),
      price: z.number().optional(),
      gone: z.boolean().default(false),
    })
    .optional(),
  status: z.enum(eventStatus.enumValues).default("published"),
  /**
   * The first is the cover. A poster from scripts/posters.ts ("bowls"), a plain
   * image of some size ("400x1200"), "broken", or a URL.
   */
  images: z.array(z.string()).optional(),
  /** By name. Someone who isn't in the store's `hosts` is added to them. */
  hosts: z.array(z.string()).optional(),
  sessions: z.array(session).prefault([{}]),
  /** How each series repeats, by name. Usually every week, on one day. */
  series: z
    .record(
      z.string(),
      z.strictObject({
        repeat: z.enum(seriesRepeat.enumValues).default("week"),
        /** Besides the day of its first session. Sunday is 0. */
        weekdays: z.array(z.int().min(0).max(6)).default([]),
        /** Nothing adds more sessions here, so list the ones to see. */
        endless: z.boolean().default(false),
      }),
    )
    .default({}),
});

const store = z.strictObject({
  name: z.string().optional(),
  slug: z.string().optional(),
  tagline: z.string().optional(),
  timezone: z.string().refine(isTimeZone, "Not a time zone.").optional(),
  currency: z.enum(currencies).optional(),
  /**
   * Its Shopify shop. "saved" while its app was entered, but not approved in Shopify.
   * "disconnected" once Shopify no longer lets the app in.
   */
  shopify: z.enum(["saved", "connected", "disconnected"]).optional(),
  /** Who has an account. The key is what goes in `?as=`. */
  people: z
    .record(
      personId,
      z.strictObject({
        role: z.enum(accountRole.enumValues).default("customer"),
        name: z.string().optional(),
        email: z.string().optional(),
      }),
    )
    .prefault({
      owner: { role: "owner" },
      staff: { role: "staff" },
      customer: {},
    }),
  hosts: z
    .array(
      z.strictObject({
        name: z.string(),
        title: z.string().default(""),
        bio: z.string().default(""),
      }),
    )
    .optional(),
  events: z.array(event).prefault([{}]),
});

const schema = z.strictObject({
  sampleTraces: z.union([z.boolean(), z.literal("incident")]).optional(),
  stores: z.array(store).prefault([{}]),
});

export type State = z.input<typeof schema>;
export type StoreState = NonNullable<State["stores"]>[number];
export type EventState = NonNullable<StoreState["events"]>[number];

/** A page of the app, and who has to be signed in to see what's described. */
export type Page = { path: string; as: string; shows: string };

const names: Record<string, string> = {
  owner: "Olivia Hart",
  staff: "Sam Okafor",
  customer: "Casey Nguyen",
};

/** Anyone can sign in, whether or not a store knows them. */
export function profileOf(id: string) {
  const words = id.split(/[-_]/).filter(Boolean);
  const name = words.map((word) => word[0].toUpperCase() + word.slice(1));
  return { name: names[id] ?? name.join(" "), email: `${id}@example.com` };
}

/** The same place in the state always gets the same id, so URLs keep working. */
function idFor(...path: (string | number)[]): string {
  const hex = createHash("sha256").update(path.join("/")).digest("hex");
  return hex.replace(
    /^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/,
    "$1-$2-8$3-a$4-$5",
  );
}

type Slot = { minutes: number; capacity: number };

const usualPrice = (currency: string) =>
  ({ VND: 450_000, JPY: 4500 })[currency] ?? 45;

/** A number that's the same for the same place, like Shopify's ids. */
const numberFor = (...path: (string | number)[]) =>
  Number.parseInt(idFor(...path).slice(0, 8), 16);
const gid = (type: string, ...path: (string | number)[]) =>
  `gid://shopify/${type}/${numberFor(...path)}`;

/** A booking that goes into a payment, with what its draft order says of it. */
type Charged = {
  row: typeof bookings.$inferInsert;
  checkout: "open" | "lapsed" | "expired" | "paid" | "refunded";
  variantId: string;
  priceMinor: number;
  date: string;
};

const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 };

function parseTime(value: string, timeZone: string, now: number): Date {
  const [, amount, size, clock] =
    value.match(/^([+-]\d+)([mhd])(?: (\d\d:\d\d))?$/) ?? [];
  let time = new Date(Number.NaN);
  if (value === "now") {
    time = new Date(now);
  } else if (amount) {
    time = new Date(now + Number(amount) * unit[size as keyof typeof unit]);
    if (clock) {
      const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(time);
      time = fromLocalInput(`${day}T${clock}`, timeZone);
    }
  } else {
    time = fromLocalInput(value, timeZone);
  }
  if (Number.isNaN(time.getTime())) {
    throw new Error(`"${value}" isn't a time. Try "+3d 19:00" or "-2h".`);
  }
  return time;
}

function uniqueSlug(wanted: string, taken: Set<string>): string {
  let slug = wanted;
  for (let n = 2; taken.has(slug); n++) slug = `${wanted}-${n}`;
  taken.add(slug);
  return slug;
}

/** If not, its order was cancelled without refunding everything. */
const isAllBack = (row: Charged["row"]) => row.refundedMinor === row.totalMinor;

/** What a payment became, and its draft order, from the bookings in it. */
function payFor(
  members: Charged[],
  now: number,
  invoiceUrlFor: (draftOrderId: string) => string,
) {
  const [{ row, variantId }] = members;
  const id = idFor(row.id as string, "payment");
  const all = (checkout: Charged["checkout"]) =>
    members.every((member) => member.checkout === checkout);
  const any = (...checkouts: Charged["checkout"][]) =>
    members.some((member) => checkouts.includes(member.checkout));
  const status = all("refunded")
    ? "refunded"
    : any("paid", "refunded")
      ? "paid"
      : any("open", "lapsed")
        ? "open"
        : "expired";
  const paid = status === "paid" || status === "refunded";
  const draftOrderId = gid("DraftOrder", id);
  const orderId = paid ? gid("Order", id) : null;
  const invoiceUrl = status === "open" ? invoiceUrlFor(draftOrderId) : null;
  // Half an hour from when it was opened.
  const left = status === "open" && !any("lapsed") ? 25 : -5;
  const expiresAt = new Date(now + left * unit.m);

  const lines = members.filter(
    ({ row, checkout }) =>
      checkout === "paid" ||
      checkout === "refunded" ||
      ((checkout === "open" || checkout === "lapsed") &&
        row.paymentStatus === "unpaid" &&
        (row.status === "pending" || row.status === "confirmed")),
  );
  const draft: DraftOrder | null =
    status === "expired"
      ? null
      : {
          draftOrderId,
          transactionId: id,
          invoiceUrl: invoiceUrlFor(draftOrderId),
          orderId,
          cancelled: lines.some(
            ({ row }) => row.paymentStatus === "refunded" && !isAllBack(row),
          ),
          lines: lines.map(({ row, priceMinor, date }) => ({
            bookingReference: row.reference as string,
            variantId,
            quantity: row.seats,
            date,
            priceMinor,
            paidMinor: paid ? (row.totalMinor as number) : 0,
            refundedMinor: row.refundedMinor ?? 0,
            refundedQuantity:
              row.paymentStatus === "refunded" && isAllBack(row)
                ? row.seats
                : 0,
            lineItemId: paid ? gid("LineItem", row.id as string) : null,
          })),
        };
  return {
    id,
    row: {
      id,
      storeId: row.storeId,
      accountId: row.accountId,
      status,
      amountMinor: paid
        ? lines.reduce((sum, { row }) => sum + (row.totalMinor as number), 0)
        : null,
      shopifyDraftOrderId: draft ? draftOrderId : null,
      shopifyOrderId: orderId,
      shopifyVariantId: draft ? variantId : null,
      invoiceUrl,
      expiresAt,
      createdAt: new Date(expiresAt.getTime() - 30 * unit.m),
    } satisfies Omit<typeof payments.$inferInsert, "currency">,
    draft,
  };
}

/**
 * Works out the rows for a state, and what's in its Shopify shops. `imageUrl` says
 * where named images are, and `invoiceUrl` where draft orders are paid.
 */
export function expand(
  input: State,
  {
    now = Date.now(),
    imageUrl = (name: string) => name,
    invoiceUrl = (draftOrderId: string) => draftOrderId,
  } = {},
) {
  const result = schema.safeParse(input);
  if (!result.success) throw new Error(z.prettifyError(result.error));

  const rows = {
    conversations: [] as (typeof agentConversations.$inferInsert)[],
    runs: [] as (typeof agentRuns.$inferInsert)[],
    steps: [] as (typeof agentSteps.$inferInsert)[],
    stores: [] as (typeof stores.$inferInsert)[],
    accounts: [] as (typeof storeAccounts.$inferInsert)[],
    hosts: [] as (typeof hosts.$inferInsert)[],
    events: [] as (typeof events.$inferInsert)[],
    media: [] as (typeof eventMedia.$inferInsert)[],
    eventHosts: [] as (typeof eventHosts.$inferInsert)[],
    series: [] as (typeof eventSeries.$inferInsert)[],
    sessions: [] as (typeof eventSessions.$inferInsert)[],
    bookings: [] as (typeof bookings.$inferInsert)[],
    receipts: [] as { booking: string; step: string }[],
    activity: [] as (typeof bookingActivity.$inferInsert)[],
    apps: [] as (typeof shopifyApps.$inferInsert)[],
    connections: [] as (typeof shopifyConnections.$inferInsert)[],
    payments: [] as (typeof payments.$inferInsert)[],
  };
  /** By store id. */
  const shops: Record<string, ShopState> = {};
  const pages: Page[] = [
    { path: "/", as: "owner", shows: "all stores" },
    {
      path: "/agentops",
      as: "operator",
      shows: "Platform traces across all stores",
    },
    { path: "/", as: "nobody", shows: "all stores, signed out" },
    { path: "/explore", as: "nobody", shows: "events of all stores" },
    {
      path: "/explore?others=on",
      as: "owner",
      shows: "events of the stores they don't run, if there are any",
    },
    { path: "/new", as: "owner", shows: "form to open a store" },
  ];
  const storeSlugs = new Set<string>();

  for (const [s, spec] of result.data.stores.entries()) {
    // What's left out comes from the demo stores.
    const sample = demo[s % demo.length];
    const storeId = idFor("store", s);
    const slug = uniqueSlug(
      spec.slug ?? slugify(spec.name ?? sample.store.name),
      storeSlugs,
    );
    const timeZone = spec.timezone ?? sample.store.timezone;
    const currency = spec.currency ?? sample.store.currency;
    const base = `/s/${slug}`;

    const accounts = new Map<string, string>();
    const join = (id: string, person: (typeof spec.people)[string]) => {
      const accountId = idFor(storeId, "account", id);
      accounts.set(id, accountId);
      const { name, email } = profileOf(id);
      rows.accounts.push({
        id: accountId,
        storeId,
        userId: id,
        role: person.role,
        name: person.name ?? name,
        email: person.email ?? email,
      });
      return accountId;
    };
    for (const [id, person] of Object.entries(spec.people)) join(id, person);
    if (result.data.sampleTraces === "incident") {
      const customers = rows.accounts
        .filter((a) => a.storeId === storeId && a.role === "customer")
        .flatMap((a) => (a.id ? [a.id] : []));
      addIncident(
        rows,
        storeId,
        customers,
        slug === "saigon-supper-club",
        now,
        idFor,
      );
    } else if (result.data.sampleTraces) {
      for (const [index, status] of (
        ["failed", "waiting", "answered"] as const
      ).entries()) {
        const accountId = accounts.get("customer");
        if (!accountId) continue;
        const conversationId = idFor(storeId, "trace", index);
        const runId = idFor(conversationId, "run");
        const startedAt = new Date(now - (index + 1) * 3600000);
        rows.conversations.push({
          id: conversationId,
          storeId,
          accountId,
          chatId: conversationId,
          createdAt: startedAt,
        });
        rows.runs.push({
          id: runId,
          storeId,
          conversationId,
          status,
          model: "design",
          startedAt,
          endedAt: new Date(startedAt.getTime() + 1200),
        });
        const step = { runId, storeId, startedAt };
        rows.steps.push(
          {
            ...step,
            position: 0,
            kind: "customer",
            output: {
              text: [
                "Can you show my bookings?",
                "Book two seats, please.",
                "What’s on next week?",
              ][index],
            },
          },
          {
            ...step,
            position: 1,
            kind: status === "waiting" ? "card" : "tool",
            tool: ["listMyBookings", "bookSeats", "searchEvents"][index],
            status: status === "failed" ? "failed" : "ok",
            error:
              status === "failed"
                ? "Example timeout while listing bookings"
                : "",
            durationMs: 900,
          },
        );
      }
    }
    const people = Object.entries(spec.people);
    const staff =
      people.find(([, { role }]) => role === "owner")?.[0] ??
      people.find(([, { role }]) => role === "staff")?.[0];

    rows.stores.push({
      id: storeId,
      slug,
      name: spec.name ?? sample.store.name,
      tagline: spec.tagline ?? sample.store.tagline,
      timezone: timeZone,
      currency,
      createdBy: staff ?? "owner",
    });
    const shop: ShopState = { currency, variants: [], drafts: [] };
    const charged = new Map<string, Charged[]>();
    const addVariant = (key: string, title: string, priceMinor: number) => {
      const variant = {
        variantId: gid("ProductVariant", storeId, key),
        productId: gid("Product", storeId, key),
        title,
        priceMinor,
        currency,
      };
      shop.variants.push(variant);
      return variant;
    };
    const shopDomain = `${slug.slice(0, 50)}.myshopify.com`;
    if (spec.shopify) {
      rows.apps.push({
        storeId,
        shopDomain,
        clientId: "client-id-in-design-mode",
        clientSecret: "client-secret-in-design-mode",
      });
    }
    // Only a shop that was connected once has events linked to it.
    const hadShop = !!spec.shopify && spec.shopify !== "saved";
    if (hadShop) {
      shops[storeId] = shop;
      rows.connections.push({
        storeId,
        shopDomain,
        status: spec.shopify === "connected" ? "active" : "disconnected",
      });
    }
    pages.push(
      { path: base, as: "customer", shows: "events" },
      { path: `${base}/bookings`, as: "customer", shows: "my bookings" },
    );
    if (staff) {
      for (const [path, shows] of [
        ["", "overview"],
        ["/bookings?view=all", "all bookings"],
        ["/events", "events"],
        ["/events/new", "form to add an event"],
        ["/hosts", "hosts"],
        ["/accounts", "accounts"],
      ]) {
        pages.push({
          path: `${base}/admin${path}`,
          as: staff,
          shows: `back office, ${shows}`,
        });
      }
    }

    const owner = people.find(([, { role }]) => role === "owner")?.[0];
    if (owner) {
      pages.push({
        path: `${base}/admin/shopify`,
        as: owner,
        shows: spec.shopify
          ? `back office, Shopify, ${spec.shopify === "saved" ? "app saved but not approved" : spec.shopify}`
          : "back office, Shopify, not connected",
      });
    }

    const hostIds = new Map<string, string>();
    const addHost = (host: { name: string; title: string; bio: string }) => {
      const id = idFor(storeId, "host", host.name);
      hostIds.set(host.name, id);
      rows.hosts.push({ id, storeId, ...host });
      return id;
    };
    for (const host of spec.hosts ?? sample.hosts) addHost(host);

    const eventSlugs = new Set<string>();
    for (const [e, details] of spec.events.entries()) {
      const like = sample.events[e % sample.events.length];
      const eventId = idFor(storeId, "event", e);
      const title = details.title ?? like.title;
      const eventSlug = uniqueSlug(
        details.slug ?? (slugify(title) || "event"),
        eventSlugs,
      );
      const priceMinor =
        details.price === undefined && currency === sample.store.currency
          ? like.priceMinor
          : toMinor(details.price ?? usualPrice(currency), currency);
      if (details.shopify && !hadShop) {
        throw new Error(
          `"${title}" is sold in Shopify, but its store has no "shopify" that's connected or disconnected.`,
        );
      }
      const sold =
        details.shopify &&
        (() => {
          const { title: named, price, gone } = details.shopify;
          const variant = addVariant(
            eventId,
            named ?? title,
            toMinor(price ?? usualPrice(currency), currency),
          );
          if (gone) shop.variants.pop();
          return variant;
        })();
      rows.events.push({
        id: eventId,
        storeId,
        slug: eventSlug,
        title,
        summary: details.summary ?? like.summary,
        description: details.description ?? like.description,
        location: details.location ?? like.location,
        priceMinor,
        shopifyProductId: sold?.productId,
        shopifyVariantId: sold?.variantId,
        status: details.status,
        // The back office lists the newest first. Keep them in this order.
        createdAt: new Date(now - (e + 1) * unit.m),
      });
      for (const [m, image] of (details.images ?? [like.poster]).entries()) {
        rows.media.push({
          id: idFor(eventId, "media", m),
          storeId,
          eventId,
          url: /^\w+:/.test(image) ? image : imageUrl(image),
          alt: title,
          createdAt: new Date(now + m * 1000),
        });
      }
      const assigned =
        details.hosts ??
        (spec.hosts ?? like.hosts.map((name) => ({ name })))
          .slice(0, 2)
          .map(({ name }) => name);
      for (const name of new Set(assigned)) {
        const hostId =
          hostIds.get(name) ?? addHost({ name, title: "", bio: "" });
        rows.eventHosts.push({ storeId, eventId, hostId });
      }
      if (details.status !== "draft") {
        pages.push({
          path: `${base}/events/${eventSlug}`,
          as: "customer",
          shows: `${details.status} event${sold ? ", sold in Shopify" : ""}`,
        });
      }
      if (staff) {
        pages.push({
          path: `${base}/admin/events/${eventId}`,
          as: staff,
          shows: `back office, ${details.status} event${sold ? ", sold in Shopify" : ""}`,
        });
      }

      const series = new Map<string, typeof eventSeries.$inferInsert>();
      /** The next place in a series, and whether a session is where it should be. */
      const joinSeries = (name: string, startsAt: Date, slot: Slot) => {
        const [date, startTime] = toLocalInput(startsAt, timeZone).split("T");
        let row = series.get(name);
        if (!row) {
          const {
            repeat = "week",
            weekdays,
            endless,
          } = details.series[name] ?? {};
          const id = idFor(eventId, "series", name);
          const rule = toRule(date, repeat, weekdays);
          const when = { ...rule, startTime, ...slot, endless };
          row = { id, storeId, eventId, ...when, times: 0 };
          series.set(name, row);
          rows.series.push(row);
        }
        row.times++;
        return {
          seriesId: row.id,
          seriesIndex: row.times,
          detached:
            date !== dateAt(row, row.times) ||
            startTime !== row.startTime ||
            slot.minutes !== row.minutes ||
            slot.capacity !== row.capacity,
        };
      };
      for (const [n, slot] of details.sessions.entries()) {
        const sessionId = idFor(eventId, "session", n);
        const startsAt = parseTime(
          slot.starts ?? `+${7 * (n + 1)}d 19:00`,
          timeZone,
          now,
        );
        const endsAt = new Date(startsAt.getTime() + slot.minutes * unit.m);
        // Only these hold seats, as in drizzle/0002_booking_rules.sql.
        const booked = slot.bookings
          .filter(
            ({ status }) => status === "pending" || status === "confirmed",
          )
          .reduce((sum, { seats }) => sum + seats, 0);
        const capacity =
          slot.capacity ?? Math.max(like.capacity, booked + (slot.left ?? 0));
        const seatsTaken =
          slot.left === undefined ? booked : capacity - slot.left;
        if (seatsTaken < booked || seatsTaken > capacity) {
          throw new Error(
            `Session ${n + 1} of "${title}" has ${booked} booked seats. That doesn't fit a capacity of ${capacity}${slot.left === undefined ? "" : ` with ${slot.left} left`}.`,
          );
        }
        rows.sessions.push({
          id: sessionId,
          storeId,
          eventId,
          startsAt,
          endsAt,
          capacity,
          seatsTaken,
          status: slot.status,
          ...(slot.series &&
            joinSeries(slot.series, startsAt, {
              minutes: slot.minutes,
              capacity,
            })),
        });
        const when =
          slot.status === "cancelled"
            ? "cancelled session"
            : +startsAt > now
              ? "upcoming session"
              : +endsAt > now
                ? "session has started"
                : "session is over";

        for (const [b, made] of slot.bookings.entries()) {
          const id = idFor(sessionId, "booking", b);
          const open = made.status === "pending" || made.status === "confirmed";
          // What became of its payment in Shopify, if it has one there.
          let checkout: Charged["checkout"] | undefined;
          if (sold && made.checkout !== "none") {
            checkout =
              made.checkout ??
              (made.payment === "refunded"
                ? "refunded"
                : made.payment === "not_required"
                  ? undefined
                  : made.payment && made.payment !== "unpaid"
                    ? "paid"
                    : open
                      ? "open"
                      : "expired");
          }
          const wasCharged = checkout === "paid" || checkout === "refunded";
          const listed = (sold?.priceMinor ?? 0) * made.seats;
          // Until Shopify says what it charged, the total is 0.
          const totalMinor =
            made.total !== undefined
              ? toMinor(made.total, currency)
              : checkout
                ? wasCharged
                  ? listed
                  : 0
                : priceMinor * made.seats;
          const payment =
            made.payment ??
            (checkout === "paid"
              ? "paid"
              : checkout === "refunded"
                ? "refunded"
                : checkout || totalMinor > 0
                  ? "unpaid"
                  : "not_required");
          rows.bookings.push({
            id,
            storeId,
            sessionId,
            accountId:
              accounts.get(made.by) ?? join(made.by, { role: "customer" }),
            reference: id.replace("-", "").slice(0, 8).toUpperCase(),
            seats: made.seats,
            totalMinor,
            refundedMinor:
              made.refunded !== undefined
                ? toMinor(made.refunded, currency)
                : payment === "refunded"
                  ? totalMinor
                  : 0,
            status: made.status,
            paymentStatus: payment,
            note: made.note,
            cancelReason:
              made.cancelReason ||
              (checkout === "expired" && made.status === "cancelled"
                ? "It wasn't paid for in time."
                : ""),
            refundReason: made.refundReason,
            groupId: made.group && idFor(eventId, "group", made.by, made.group),
            // Lists show the newest first. Keep them in this order.
            createdAt: new Date(now - rows.bookings.length * 1000),
          });
          if (made.bookedVia) {
            const row = rows.bookings[rows.bookings.length - 1];
            const created = now - unit.h - rows.bookings.length * 1000;
            row.createdAt = new Date(created);
            const base = { storeId, bookingId: id };
            rows.activity.push({
              ...base,
              source: made.bookedVia,
              actorId: row.accountId,
              occurredAt: row.createdAt,
              changes: { created: true, seats: row.seats },
            });
            if (staff && made.status !== "pending") {
              rows.activity.push({
                ...base,
                source: "staff",
                actorId: accounts.get(staff),
                occurredAt: new Date(created + 10 * unit.m),
                changes: { status: made.status },
              });
            }
            if (payment === "paid") {
              rows.activity.push({
                ...base,
                source: checkout ? "shopify" : "staff",
                actorId: !checkout && staff ? accounts.get(staff) : null,
                occurredAt: new Date(created + 25 * unit.m),
                changes: { payment },
              });
            }
          }
          if (sold && checkout) {
            const row = rows.bookings[rows.bookings.length - 1];
            // Booked together, so paid together.
            const together = row.groupId
              ? `${row.accountId}/${row.groupId}`
              : id;
            const members = charged.get(together) ?? [];
            members.push({
              row,
              checkout,
              variantId: sold.variantId,
              priceMinor: listed,
              date: formatSession({ startsAt, endsAt }, timeZone),
            });
            charged.set(together, members);
          }
          pages.push({
            path: `${base}/bookings/${id}`,
            as: made.by,
            shows: `booking, ${made.status}, ${payment}, ${when}${checkout ? `, checkout ${checkout}` : ""}`,
          });
        }
      }
    }
    // A committed reservation whose confirmation timed out. Leave the
    // answered timeout unlinked so the demo also exercises uncertainty.
    if (
      result.data.sampleTraces === "incident" &&
      slug === "saigon-supper-club"
    ) {
      const conversation = rows.conversations.find(
        (c) => c.id === idFor(storeId, "incident", 0),
      );
      const booking = rows.bookings.find(
        (b) =>
          b.storeId === storeId &&
          b.accountId === conversation?.accountId &&
          b.seats === 2 &&
          b.status === "confirmed",
      );
      if (booking?.id && conversation?.id) {
        booking.createdAt = new Date(now - 3600000 + 16000);
        rows.receipts.push({
          booking: booking.id,
          step: idFor(conversation.id, "execution"),
        });
      }
    }
    for (const members of charged.values()) {
      const made = payFor(members, now, invoiceUrl);
      rows.payments.push({ ...made.row, currency });
      for (const { row } of members) row.paymentId = made.id;
      if (made.draft) shop.drafts.push(made.draft);
    }
    // Something else to link an event to.
    if (hadShop) {
      addVariant("gift", "Gift card", toMinor(usualPrice(currency), currency));
      addVariant(
        "early",
        "Early bird ticket",
        toMinor(usualPrice(currency), currency),
      );
    }
  }
  return { rows, pages, shops };
}

/**
 * Replaces everything in the database with a state.
 *
 * `session_replication_role` turns the triggers off, only in here. They decide
 * which changes are allowed, so they would refuse a booking that's already in
 * the past or refunded. Requests from the app still go through all of them.
 *
 * CHECK constraints do apply. What they refuse can't exist in production.
 */
export async function apply<T extends PgQueryResultHKT>(
  db: PgDatabase<T, Record<string, unknown>>,
  { rows }: Pick<ReturnType<typeof expand>, "rows">,
) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.execute(
      sql`insert into app.platform_operators values ('operator') on conflict do nothing`,
    );
    await tx.execute(
      sql`insert into app.operator_invitations(email) values ('invitee@example.com') on conflict do nothing`,
    );
    await tx.execute(sql`truncate ${stores} cascade`);
    const tables = [
      [stores, rows.stores],
      [storeAccounts, rows.accounts],
      [agentConversations, rows.conversations],
      [agentRuns, rows.runs],
      [agentSteps, rows.steps],
      [shopifyApps, rows.apps],
      [shopifyConnections, rows.connections],
      [hosts, rows.hosts],
      [events, rows.events],
      [eventMedia, rows.media],
      [eventHosts, rows.eventHosts],
      [eventSeries, rows.series],
      [eventSessions, rows.sessions],
      [payments, rows.payments],
      [bookings, rows.bookings],
      [bookingActivity, rows.activity],
    ] as const;
    for (const [table, values] of tables) {
      if (values.length === 0) continue;
      await tx.insert(table).values(values as never);
    }
    for (const receipt of rows.receipts) {
      await tx.execute(
        sql`insert into app.booking_receipts values (${receipt.booking}, ${receipt.step})`,
      );
    }
  });
}
