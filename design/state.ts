/**
 * Everything the pages can show, described as data. This is the reference for
 * design/current.json and the files in design/states. Leave out what you don't
 * care about and something plausible is filled in. Write [] to have none of
 * something.
 *
 *   {}                                        one store, event and session
 *   { "stores": [] }                          nobody has opened a store yet
 *   { "stores": [{ "events": [{ "sessions": [{ "left": 0 }] }] }] }     sold out
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  accountRole,
  bookingStatus,
  bookings,
  eventHosts,
  eventMedia,
  eventSeries,
  eventSessions,
  eventStatus,
  events,
  hosts,
  paymentStatus,
  seriesRepeat,
  sessionStatus,
  storeAccounts,
  stores,
} from "@/db/schema";
import { slugify, toMinor } from "@/lib/format";
import { dateAt, toRule } from "@/lib/repeat";
import { fromLocalInput, isTimeZone, toLocalInput } from "@/lib/time";
import { currencies } from "@/lib/validation";
import { demo } from "../scripts/demo-stores";

const personId = z
  .string()
  .regex(/^[\w-]+$/, "Use letters, numbers, dashes and underscores.")
  .refine((id) => id !== "nobody", '"nobody" means signed out.');

const booking = z.strictObject({
  /** Who booked. Someone who isn't in `people` joins as a customer. */
  by: personId.default("customer"),
  seats: z.int().default(2),
  status: z.enum(bookingStatus.enumValues).default("pending"),
  /** Goes with any status. Usually "unpaid", or "not_required" if it's free. */
  payment: z.enum(paymentStatus.enumValues).optional(),
  /** In whole currency units, like 95.50. Usually the price times the seats. */
  total: z.number().optional(),
  note: z.string().default(""),
  cancelReason: z.string().default(""),
  refundReason: z.string().default(""),
  /** Any name. One person's bookings with the same one were made together. */
  group: z.string().optional(),
});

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

const schema = z.strictObject({ stores: z.array(store).prefault([{}]) });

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

/** Works out the rows for a state. `imageUrl` says where named images are. */
export function expand(
  input: State,
  { now = Date.now(), imageUrl = (name: string) => name } = {},
) {
  const result = schema.safeParse(input);
  if (!result.success) throw new Error(z.prettifyError(result.error));

  const rows = {
    stores: [] as (typeof stores.$inferInsert)[],
    accounts: [] as (typeof storeAccounts.$inferInsert)[],
    hosts: [] as (typeof hosts.$inferInsert)[],
    events: [] as (typeof events.$inferInsert)[],
    media: [] as (typeof eventMedia.$inferInsert)[],
    eventHosts: [] as (typeof eventHosts.$inferInsert)[],
    series: [] as (typeof eventSeries.$inferInsert)[],
    sessions: [] as (typeof eventSessions.$inferInsert)[],
    bookings: [] as (typeof bookings.$inferInsert)[],
  };
  const pages: Page[] = [
    { path: "/", as: "owner", shows: "all stores" },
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
        path: `${base}/admin/agent`,
        as: owner,
        shows: "back office, AgentOps; chat with the assistant to fill it",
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
      rows.events.push({
        id: eventId,
        storeId,
        slug: eventSlug,
        title,
        summary: details.summary ?? like.summary,
        description: details.description ?? like.description,
        location: details.location ?? like.location,
        priceMinor,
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
          shows: `${details.status} event`,
        });
      }
      if (staff) {
        pages.push({
          path: `${base}/admin/events/${eventId}`,
          as: staff,
          shows: `back office, ${details.status} event`,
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
          const totalMinor =
            made.total === undefined
              ? priceMinor * made.seats
              : toMinor(made.total, currency);
          const payment =
            made.payment ?? (totalMinor === 0 ? "not_required" : "unpaid");
          rows.bookings.push({
            id,
            storeId,
            sessionId,
            accountId:
              accounts.get(made.by) ?? join(made.by, { role: "customer" }),
            reference: id.replace("-", "").slice(0, 8).toUpperCase(),
            seats: made.seats,
            totalMinor,
            status: made.status,
            paymentStatus: payment,
            note: made.note,
            cancelReason: made.cancelReason,
            refundReason: made.refundReason,
            groupId: made.group && idFor(eventId, "group", made.by, made.group),
            // Lists show the newest first. Keep them in this order.
            createdAt: new Date(now - rows.bookings.length * 1000),
          });
          pages.push({
            path: `${base}/bookings/${id}`,
            as: made.by,
            shows: `booking, ${made.status}, ${payment}, ${when}`,
          });
        }
      }
    }
  }
  return { rows, pages };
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
    await tx.execute(sql`truncate ${stores} cascade`);
    const tables = [
      [stores, rows.stores],
      [storeAccounts, rows.accounts],
      [hosts, rows.hosts],
      [events, rows.events],
      [eventMedia, rows.media],
      [eventHosts, rows.eventHosts],
      [eventSeries, rows.series],
      [eventSessions, rows.sessions],
      [bookings, rows.bookings],
    ] as const;
    for (const [table, values] of tables) {
      if (values.length === 0) continue;
      await tx.insert(table).values(values as never);
    }
  });
}
