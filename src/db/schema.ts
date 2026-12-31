import type { UIMessage } from "ai";
import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  json,
  jsonb,
  numeric,
  pgEnum,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Every tenant table carries `store_id`, and every foreign key between tenant
 * tables includes it. A booking in store A therefore cannot point at a session
 * in store B, whatever the application does.
 *
 * The policies call functions from `drizzle/0000_authorization.sql`. Wrapping
 * them in `(select …)` makes Postgres evaluate them once per query, not per row.
 */

// Created in 0000_authorization.sql. It cannot log in and cannot bypass RLS.
export const appUser = pgRole("app_user").existing();
// Created in 0010_scheduler_role.sql, for the daily jobs that work for all stores.
// It can add sessions to series without an end and delete old chats, and nothing
// else.
export const appScheduler = pgRole("app_scheduler").existing();
// Created in 0015_payments_role.sql, for what Shopify tells about payments. What
// it may do to a booking is in 0020_refunds_after_cancelling.sql.
export const appPayments = pgRole("app_payments").existing();

const inStore = sql`store_id = (select app.current_store_id())`;
// For app_payments, which first has to find out which store something is about.
const inStoreOrAny = sql`((select app.current_store_id()) is null or ${inStore})`;
const operatorScope = sql`(${inStoreOrAny} and (select app.is_operator()))`;
const isStaff = sql`(select app.is_staff())`;
const isOwner = sql`(select app.is_owner())`;
const currentUser = sql`(select app.current_user_id())`;
const currentAccount = sql`(select app.current_account_id())`;

export const accountRole = pgEnum("account_role", [
  "owner",
  "staff",
  "customer",
]);
export const eventStatus = pgEnum("event_status", [
  "draft",
  "published",
  "cancelled",
]);
export const sessionStatus = pgEnum("session_status", [
  "scheduled",
  "cancelled",
]);
/** What each of these means is in src/lib/repeat.ts. */
export const seriesRepeat = pgEnum("series_repeat", [
  "day",
  "week",
  "fortnight",
  "date",
  "weekday",
]);
export const bookingStatus = pgEnum("booking_status", [
  "pending",
  "confirmed",
  "rejected",
  "cancelled",
]);
export const paymentStatus = pgEnum("payment_status", [
  "not_required",
  "unpaid",
  "paid",
  "refund_requested",
  "refunded",
  "refund_declined",
]);
/** Of a row in `payments`. A booking's own is `paymentStatus`. */
export const checkoutStatus = pgEnum("checkout_status", [
  "open",
  "paid",
  "expired",
  "refunded",
]);
/** "disconnected" is when Shopify no longer lets us in, until an owner connects it again. */
export const shopifyConnectionStatus = pgEnum("shopify_connection_status", [
  "active",
  "disconnected",
]);

/** Which assistant: "support" is the customers' one, "event" the staff's. */
export const agentName = pgEnum("agent_name", ["support", "event"]);
/** How a run of an assistant ended, for the person who asked. */
export const agentRunStatus = pgEnum("agent_run_status", [
  "running",
  "answered",
  "waiting",
  "step_limit",
  "token_limit",
  "failed",
  "left",
  "usage_limit",
]);
/** "customer" is whoever is asking, which is someone from staff for "event". */
export const agentStepKind = pgEnum("agent_step_kind", [
  "customer",
  "model",
  "card",
  "tool",
]);
export const agentStepStatus = pgEnum("agent_step_status", [
  "ok",
  "refused",
  "failed",
  "unfinished",
]);
/** Who a saved message is from. In the order of a turn: Postgres sorts by it. */
export const chatRole = pgEnum("chat_role", ["user", "assistant"]);

const createdAt = timestamp("created_at", { withTimezone: true })
  .notNull()
  .defaultNow();

const staffManages = (table: string) =>
  pgPolicy(`${table}_staff_all`, {
    for: "all",
    to: appUser,
    using: sql`${inStore} and ${isStaff}`,
    withCheck: sql`${inStore} and ${isStaff}`,
  });

// Child rows are visible when their event is. The subquery runs under the
// caller's own policies, so a draft event hides everything attached to it, except
// from people who booked it.
const visibleWithEvent = (table: string) =>
  pgPolicy(`${table}_public_read`, {
    for: "select",
    to: appUser,
    using: sql`${inStore} and exists (select 1 from events e where e.id = event_id)`,
  });

export const stores = pgTable(
  "stores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    tagline: text("tagline").notNull().default(""),
    timezone: text("timezone").notNull(),
    currency: text("currency").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt,
  },
  () => [
    pgPolicy("stores_public_read", {
      for: "select",
      to: appUser,
      using: sql`true`,
    }),
    pgPolicy("stores_scheduler_read", {
      for: "select",
      to: appScheduler,
      using: sql`true`,
    }),
    pgPolicy("stores_payments_read", {
      for: "select",
      to: appPayments,
      using: sql`true`,
    }),
    pgPolicy("stores_insert_own", {
      for: "insert",
      to: appUser,
      withCheck: sql`created_by = ${currentUser}`,
    }),
    pgPolicy("stores_owner_update", {
      for: "update",
      to: appUser,
      using: sql`id = (select app.current_store_id()) and ${isOwner}`,
      withCheck: sql`id = (select app.current_store_id()) and ${isOwner}`,
    }),
  ],
);

/** One person (a Clerk user) has a separate account, and role, in each store. */
export const storeAccounts = pgTable(
  "store_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    role: accountRole("role").notNull().default("customer"),
    name: text("name").notNull().default(""),
    email: text("email").notNull().default(""),
    createdAt,
  },
  (t) => [
    unique("store_accounts_store_user").on(t.storeId, t.userId),
    unique("store_accounts_store_id_id").on(t.storeId, t.id),
    index("store_accounts_user").on(t.userId),
    pgPolicy("store_accounts_read", {
      for: "select",
      to: appUser,
      using: sql`user_id = ${currentUser} or (${inStore} and ${isStaff})`,
    }),
    pgPolicy("store_accounts_join", {
      for: "insert",
      to: appUser,
      withCheck: sql`${inStore} and user_id = ${currentUser} and role = 'customer'`,
    }),
    pgPolicy("store_accounts_update", {
      for: "update",
      to: appUser,
      using: sql`${inStore} and (user_id = ${currentUser} or ${isOwner})`,
      withCheck: sql`${inStore} and (user_id = ${currentUser} or ${isOwner})`,
    }),
  ],
);

/**
 * The Shopify shop that sells a store's tickets. Everyone may know that there is
 * one. Its tokens are in a table of their own, so that no query for a page can
 * return them by accident.
 */
export const shopifyConnections = pgTable(
  "shopify_connections",
  {
    storeId: uuid("store_id")
      .primaryKey()
      .references(() => stores.id, { onDelete: "cascade" }),
    shopDomain: text("shop_domain").notNull(),
    scopes: text("scopes").notNull().default(""),
    status: shopifyConnectionStatus("status").notNull().default("active"),
    createdAt,
  },
  (t) => [
    index("shopify_connections_shop").on(t.shopDomain),
    // Tokens are sent to this address.
    check(
      "shopify_connections_domain",
      sql`${t.shopDomain} ~ '^[a-z0-9][a-z0-9-]*[.]myshopify[.]com$'`,
    ),
    pgPolicy("shopify_connections_public_read", {
      for: "select",
      to: appUser,
      using: inStore,
    }),
    pgPolicy("shopify_connections_owner_all", {
      for: "all",
      to: appUser,
      using: sql`${inStore} and ${isOwner}`,
      withCheck: sql`${inStore} and ${isOwner}`,
    }),
    pgPolicy("shopify_connections_payments_read", {
      for: "select",
      to: appPayments,
      using: inStoreOrAny,
    }),
    // When the app was removed in Shopify. Only an owner can connect it again.
    pgPolicy("shopify_connections_payments_end", {
      for: "update",
      to: appPayments,
      using: inStore,
      withCheck: sql`${inStore} and status = 'disconnected'`,
    }),
  ],
);

/**
 * The app that an owner made for their shop, as they entered it last. It's here from
 * before the shop is connected, because connecting it takes the secret. Nothing else
 * goes by it: a connected shop works with the app in `shopify_tokens`.
 *
 * Owners write the secret and can't read it back. Only `withPayments` can.
 */
export const shopifyApps = pgTable(
  "shopify_apps",
  {
    storeId: uuid("store_id")
      .primaryKey()
      .references(() => stores.id, { onDelete: "cascade" }),
    shopDomain: text("shop_domain").notNull(),
    clientId: text("client_id").notNull(),
    clientSecret: text("client_secret").notNull(),
  },
  (t) => [
    // The secret is sent to this address.
    check(
      "shopify_apps_domain",
      sql`${t.shopDomain} ~ '^[a-z0-9][a-z0-9-]*[.]myshopify[.]com$'`,
    ),
    // It signs things, so it can't be something to guess.
    check("shopify_apps_secret", sql`char_length(${t.clientSecret}) >= 16`),
    // Which columns is up to the privileges in 0023_shopify_app_rules.sql.
    pgPolicy("shopify_apps_owner_all", {
      for: "all",
      to: appUser,
      using: sql`${inStore} and ${isOwner}`,
      withCheck: sql`${inStore} and ${isOwner}`,
    }),
    pgPolicy("shopify_apps_payments_read", {
      for: "select",
      to: appPayments,
      using: inStore,
    }),
  ],
);

/** Owners write these and can't read them back. Only `withPayments` can. */
export const shopifyTokens = pgTable(
  "shopify_tokens",
  {
    storeId: uuid("store_id")
      .primaryKey()
      .references(() => shopifyConnections.storeId, { onDelete: "cascade" }),
    // The app they were issued to. No other can renew them, and it signs the
    // shop's webhooks.
    clientId: text("client_id").notNull(),
    clientSecret: text("client_secret").notNull(),
    accessToken: text("access_token").notNull(),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }).notNull(),
    refreshToken: text("refresh_token").notNull(),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }).notNull(),
  },
  () => [
    // Which columns is up to the privileges in 0017 and 0023.
    pgPolicy("shopify_tokens_owner_all", {
      for: "all",
      to: appUser,
      using: sql`${inStore} and ${isOwner}`,
      withCheck: sql`${inStore} and ${isOwner}`,
    }),
    pgPolicy("shopify_tokens_payments_read", {
      for: "select",
      to: appPayments,
      using: inStore,
    }),
    pgPolicy("shopify_tokens_payments_refresh", {
      for: "update",
      to: appPayments,
      using: inStore,
      withCheck: inStore,
    }),
  ],
);

export const hosts = pgTable(
  "hosts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    title: text("title").notNull().default(""),
    bio: text("bio").notNull().default(""),
    createdAt,
  },
  (t) => [
    unique("hosts_store_id_id").on(t.storeId, t.id),
    pgPolicy("hosts_public_read", {
      for: "select",
      to: appUser,
      using: inStore,
    }),
    staffManages("hosts"),
  ],
);

export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    description: text("description").notNull().default(""),
    location: text("location").notNull().default(""),
    /** Ignored when it's sold in Shopify: the price is the variant's. */
    priceMinor: integer("price_minor").notNull().default(0),
    /** What it's sold as in Shopify. Null if Doorlist sets the price. */
    shopifyProductId: text("shopify_product_id"),
    shopifyVariantId: text("shopify_variant_id"),
    status: eventStatus("status").notNull().default("draft"),
    createdAt,
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("events_store_slug").on(t.storeId, t.slug),
    unique("events_store_id_id").on(t.storeId, t.id),
    check("events_price_not_negative", sql`${t.priceMinor} >= 0`),
    check(
      "events_shopify_both",
      sql`(${t.shopifyProductId} is null) = (${t.shopifyVariantId} is null)`,
    ),
    // An event that goes back to being a draft stays there for whoever booked it.
    pgPolicy("events_public_read", {
      for: "select",
      to: appUser,
      using: sql`${inStore} and (status <> 'draft' or id in (select app.booked_event_ids()))`,
    }),
    staffManages("events"),
    pgPolicy("events_scheduler_read", {
      for: "select",
      to: appScheduler,
      using: sql`status <> 'cancelled'`,
    }),
    pgPolicy("events_payments_read", {
      for: "select",
      to: appPayments,
      using: inStore,
    }),
    // Postgres only locks a row for someone who may update it. This one may
    // lock it, but no change passes the check.
    pgPolicy("events_scheduler_lock", {
      for: "update",
      to: appScheduler,
      using: sql`status <> 'cancelled'`,
      withCheck: sql`false`,
    }),
  ],
);

export const eventMedia = pgTable(
  "event_media",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    eventId: uuid("event_id").notNull(),
    url: text("url").notNull(),
    alt: text("alt").notNull().default(""),
    createdAt,
  },
  (t) => [
    foreignKey({
      name: "event_media_event_fk",
      columns: [t.storeId, t.eventId],
      foreignColumns: [events.storeId, events.id],
    }).onDelete("cascade"),
    index("event_media_event").on(t.storeId, t.eventId),
    visibleWithEvent("event_media"),
    staffManages("event_media"),
  ],
);

export const eventHosts = pgTable(
  "event_hosts",
  {
    storeId: uuid("store_id").notNull(),
    eventId: uuid("event_id").notNull(),
    hostId: uuid("host_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.hostId] }),
    foreignKey({
      name: "event_hosts_event_fk",
      columns: [t.storeId, t.eventId],
      foreignColumns: [events.storeId, events.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "event_hosts_host_fk",
      columns: [t.storeId, t.hostId],
      foreignColumns: [hosts.storeId, hosts.id],
    }).onDelete("cascade"),
    visibleWithEvent("event_hosts"),
    staffManages("event_hosts"),
  ],
);

/**
 * How a session repeats, and what the sessions it makes have in common. Each of
 * them is still a row in `event_sessions`, with its own seats and bookings. Those
 * that are upcoming, and not cancelled or detached, are always as it says here.
 */
export const eventSeries = pgTable(
  "event_series",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    eventId: uuid("event_id").notNull(),
    repeat: seriesRepeat("repeat").notNull(),
    /** For weekly ones, every day it's on. Sunday is 0. */
    weekdays: integer("weekdays").array().notNull(),
    // In the store's time zone, so that it's at the same time all year.
    firstDate: date("first_date").notNull(),
    startTime: time("start_time").notNull(),
    minutes: integer("minutes").notNull(),
    capacity: integer("capacity").notNull(),
    /** How many sessions it has, with the cancelled and detached ones. */
    times: integer("times").notNull(),
    /** Gets more of them every day. See src/data/endless-series.ts. */
    endless: boolean("endless").notNull().default(false),
  },
  (t) => [
    // Lets a session's foreign key include the event.
    unique("event_series_event_id").on(t.storeId, t.eventId, t.id),
    foreignKey({
      name: "event_series_event_fk",
      columns: [t.storeId, t.eventId],
      foreignColumns: [events.storeId, events.id],
    }).onDelete("cascade"),
    check("event_series_times", sql`${t.times} >= 1`),
    staffManages("event_series"),
    pgPolicy("event_series_scheduler_read", {
      for: "select",
      to: appScheduler,
      using: sql`endless`,
    }),
    pgPolicy("event_series_scheduler_count", {
      for: "update",
      to: appScheduler,
      using: sql`endless`,
      withCheck: sql`endless`,
    }),
  ],
);

/** A bookable time slot. `seats_taken` is maintained by a trigger on bookings. */
export const eventSessions = pgTable(
  "event_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    eventId: uuid("event_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    capacity: integer("capacity").notNull(),
    seatsTaken: integer("seats_taken").notNull().default(0),
    status: sessionStatus("status").notNull().default("scheduled"),
    seriesId: uuid("series_id"),
    /** Its place in the series, from 1. Cancelled ones keep theirs. */
    seriesIndex: integer("series_index"),
    /** Changed on its own, so changes to its series leave it alone. */
    detached: boolean("detached").notNull().default(false),
  },
  (t) => [
    unique("event_sessions_store_id_id").on(t.storeId, t.id),
    foreignKey({
      name: "event_sessions_event_fk",
      columns: [t.storeId, t.eventId],
      foreignColumns: [events.storeId, events.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "event_sessions_series_fk",
      columns: [t.storeId, t.eventId, t.seriesId],
      foreignColumns: [
        eventSeries.storeId,
        eventSeries.eventId,
        eventSeries.id,
      ],
    }).onDelete("cascade"),
    unique("event_sessions_series_index").on(t.seriesId, t.seriesIndex),
    check(
      "event_sessions_in_series",
      sql`case when ${t.seriesId} is null
        then ${t.seriesIndex} is null and not ${t.detached}
        else ${t.seriesIndex} is not null and ${t.seriesIndex} >= 1 end`,
    ),
    index("event_sessions_event").on(t.storeId, t.eventId, t.startsAt),
    // This constraint is what makes overselling impossible under concurrency.
    check(
      "event_sessions_not_oversold",
      sql`${t.seatsTaken} between 0 and ${t.capacity}`,
    ),
    check("event_sessions_ends_after_start", sql`${t.endsAt} > ${t.startsAt}`),
    visibleWithEvent("event_sessions"),
    staffManages("event_sessions"),
    pgPolicy("event_sessions_payments_read", {
      for: "select",
      to: appPayments,
      using: inStore,
    }),
    pgPolicy("event_sessions_scheduler_add", {
      for: "insert",
      to: appScheduler,
      withCheck: sql`status = 'scheduled' and seats_taken = 0 and not detached and starts_at > now() and exists (select 1 from event_series s where s.id = series_id and s.endless)`,
    }),
  ],
);

/**
 * One checkout in Shopify, for one booking or for several made together. The id is
 * the transaction ID that Shopify's order carries.
 *
 * A customer opens one, and `payments_guard` fills it in. From then on only
 * `withPayments` changes it, to what Shopify says.
 */
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    accountId: uuid("account_id").notNull(),
    status: checkoutStatus("status").notNull().default("open"),
    /** What Shopify charged. Null until it's paid. */
    amountMinor: integer("amount_minor"),
    currency: text("currency").notNull(),
    /** Null while there's no draft order, also when it's being replaced. */
    shopifyDraftOrderId: text("shopify_draft_order_id"),
    shopifyOrderId: text("shopify_order_id"),
    invoiceUrl: text("invoice_url"),
    /**
     * What its draft order sells. The event can be linked to something else before
     * it's paid, and then this is still what they paid for.
     */
    shopifyVariantId: text("shopify_variant_id"),
    /**
     * It was paid after its seats were given to others, so all of it goes back.
     * True until it has, so that a refund that failed is tried again.
     */
    refundDue: boolean("refund_due").notNull().default(false),
    /** Until when its bookings keep their seats without being paid. */
    expiresAt: timestamp("expires_at", { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '30 minutes'`),
    /** When Shopify was last asked about it. */
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    /** Someone is settling it until then, so others leave it alone. */
    claimedUntil: timestamp("claimed_until", { withTimezone: true }),
    createdAt,
  },
  (t) => [
    unique("payments_store_id_id").on(t.storeId, t.id),
    // One order can't pay for two of them.
    unique("payments_draft_order").on(t.storeId, t.shopifyDraftOrderId),
    unique("payments_order").on(t.storeId, t.shopifyOrderId),
    foreignKey({
      name: "payments_account_fk",
      columns: [t.storeId, t.accountId],
      foreignColumns: [storeAccounts.storeId, storeAccounts.id],
    }).onDelete("cascade"),
    index("payments_account").on(t.storeId, t.accountId),
    index("payments_due").on(t.status, t.expiresAt),
    check(
      "payments_paid_in_full",
      sql`case when ${t.status} in ('paid', 'refunded')
        then ${t.amountMinor} is not null and ${t.amountMinor} >= 0 and ${t.shopifyOrderId} is not null
        else ${t.amountMinor} is null and ${t.shopifyOrderId} is null end`,
    ),
    pgPolicy("payments_read", {
      for: "select",
      to: appUser,
      using: sql`${inStore} and (account_id = ${currentAccount} or ${isStaff})`,
    }),
    pgPolicy("payments_open_own", {
      for: "insert",
      to: appUser,
      withCheck: sql`${inStore} and account_id = ${currentAccount}`,
    }),
    pgPolicy("payments_payments_read", {
      for: "select",
      to: appPayments,
      using: inStoreOrAny,
    }),
    pgPolicy("payments_payments_update", {
      for: "update",
      to: appPayments,
      using: inStore,
      withCheck: inStore,
    }),
  ],
);

/** Status rules live in the `bookings_guard` trigger, not in the application. */
export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    accountId: uuid("account_id").notNull(),
    reference: text("reference")
      .notNull()
      .default(
        sql`upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))`,
      ),
    seats: integer("seats").notNull(),
    totalMinor: integer("total_minor").notNull().default(0),
    status: bookingStatus("status").notNull().default("pending"),
    paymentStatus: paymentStatus("payment_status").notNull().default("unpaid"),
    note: text("note").notNull().default(""),
    cancelReason: text("cancel_reason").notNull().default(""),
    refundReason: text("refund_reason").notNull().default(""),
    /**
     * Shared by bookings that one person made together, for several dates. Always
     * look it up along with the account: nothing else stops a request from using
     * the id of someone else's group.
     */
    groupId: uuid("group_id"),
    /** Its checkout in Shopify. Once it has one, it keeps it. */
    paymentId: uuid("payment_id"),
    /** Goes along with its refund in Shopify, so trying again can't refund twice. */
    refundKey: uuid("refund_key"),
    /** How much of the total Shopify gave back. The merchant can refund a part. */
    refundedMinor: integer("refunded_minor").notNull().default(0),
    createdAt,
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("bookings_store_id_id").on(t.storeId, t.id),
    unique("bookings_store_reference").on(t.storeId, t.reference),
    foreignKey({
      name: "bookings_session_fk",
      columns: [t.storeId, t.sessionId],
      foreignColumns: [eventSessions.storeId, eventSessions.id],
    }),
    foreignKey({
      name: "bookings_account_fk",
      columns: [t.storeId, t.accountId],
      foreignColumns: [storeAccounts.storeId, storeAccounts.id],
    }),
    foreignKey({
      name: "bookings_payment_fk",
      columns: [t.storeId, t.paymentId],
      foreignColumns: [payments.storeId, payments.id],
    }),
    index("bookings_payment").on(t.storeId, t.paymentId),
    index("bookings_account").on(t.storeId, t.accountId),
    index("bookings_session").on(t.storeId, t.sessionId),
    index("bookings_status").on(t.storeId, t.status, t.paymentStatus),
    check("bookings_seats_range", sql`${t.seats} between 1 and 20`),
    check(
      "bookings_refunded_at_most_total",
      sql`${t.refundedMinor} between 0 and ${t.totalMinor}`,
    ),
    pgPolicy("bookings_read", {
      for: "select",
      to: appUser,
      using: sql`${inStore} and (account_id = ${currentAccount} or ${isStaff})`,
    }),
    pgPolicy("bookings_create_own", {
      for: "insert",
      to: appUser,
      withCheck: sql`${inStore} and account_id = ${currentAccount}`,
    }),
    pgPolicy("bookings_update", {
      for: "update",
      to: appUser,
      using: sql`${inStore} and (account_id = ${currentAccount} or ${isStaff})`,
      withCheck: sql`${inStore} and (account_id = ${currentAccount} or ${isStaff})`,
    }),
    pgPolicy("bookings_payments_read", {
      for: "select",
      to: appPayments,
      using: sql`${inStore} and payment_id is not null`,
    }),
    pgPolicy("bookings_payments_update", {
      for: "update",
      to: appPayments,
      using: sql`${inStore} and payment_id is not null`,
      withCheck: sql`${inStore} and payment_id is not null`,
    }),
  ],
);

/** Only committed changes. No chat text, payment keys or free-form notes. */
export type BookingChange = {
  created?: true;
  status?: BookingStatus;
  payment?: PaymentStatus;
  seats?: number;
  previousSeats?: number;
  previousStart?: string;
  previousEnd?: string;
  end?: string;
  start?: string;
  refundedMinor?: number;
  refundStarted?: true;
  totalMinor?: number;
};

export const bookingActivity = pgTable(
  "booking_activity",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    storeId: uuid("store_id").notNull(),
    bookingId: uuid("booking_id").notNull(),
    actorId: uuid("actor_id"),
    source: text("source", {
      enum: ["customer", "staff", "support", "mcp", "shopify", "system"],
    }).notNull(),
    changes: jsonb("changes").$type<BookingChange>().notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .default(sql`clock_timestamp()`)
      .notNull(),
  },
  (t) => [
    foreignKey({
      name: "booking_activity_booking_fk",
      columns: [t.storeId, t.bookingId],
      foreignColumns: [bookings.storeId, bookings.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "booking_activity_actor_fk",
      columns: [t.storeId, t.actorId],
      foreignColumns: [storeAccounts.storeId, storeAccounts.id],
    }),
    index("booking_activity_history").on(t.storeId, t.bookingId, t.id),
    pgPolicy("booking_activity_staff_read", {
      for: "select",
      to: appUser,
      using: sql`${inStore} and ${isStaff}`,
    }),
  ],
);

/**
 * Traces of the assistants. The server writes them as the person it's working
 * for, so these policies let someone add to their own conversation and nothing
 * else. 0004_agent_trace_rules.sql takes away editing and deleting.
 */
export const agentConversations = pgTable(
  "agent_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    accountId: uuid("account_id").notNull(),
    agent: agentName("agent").notNull().default("support"),
    // Made up by the browser, so it only means something within one account and
    // one assistant.
    chatId: text("chat_id").notNull(),
    createdAt,
  },
  (t) => [
    unique("agent_conversations_store_id_id").on(t.storeId, t.id),
    unique("agent_conversations_chat").on(
      t.storeId,
      t.accountId,
      t.agent,
      t.chatId,
    ),
    foreignKey({
      name: "agent_conversations_account_fk",
      columns: [t.storeId, t.accountId],
      foreignColumns: [storeAccounts.storeId, storeAccounts.id],
    }).onDelete("cascade"),
    // Participants need their own conversation to continue a chat.
    pgPolicy("agent_conversations_read", {
      for: "select",
      to: appUser,
      using: sql`${operatorScope} or (${inStore} and account_id = ${currentAccount})`,
    }),
    pgPolicy("agent_conversations_start_own", {
      for: "insert",
      to: appUser,
      withCheck: sql`${inStore} and account_id = ${currentAccount} and (agent = 'support' or ${isStaff})`,
    }),
  ],
);

const inOwnConversation = sql`exists (
  select 1 from agent_conversations c
  where c.id = conversation_id and c.account_id = ${currentAccount}
)`;
const inOwnChat = sql`exists (
  select 1 from agent_conversations c
  where c.id = conversation_id and c.account_id = ${currentAccount}
    and (c.agent = 'support' or ${isStaff})
)`;

/** How long a chat is kept after its last message. Changing it takes a migration. */
export const daysChatsAreKept = 90;

/**
 * The chats themselves, so that they're still there after a reload. The traces
 * can't stand in for them: what's private was taken out of those. It wasn't here,
 * so nobody but the person in the chat can read this, not even the owner. Someone
 * who is no longer staff can't read what they asked as staff either.
 *
 * A turn is what the person said, and the answer to it. The answer grows while
 * they confirm its cards.
 */
export const agentMessages = pgTable(
  "agent_messages",
  {
    storeId: uuid("store_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    turn: integer("turn").notNull(),
    role: chatRole("role").notNull(),
    // Not jsonb, which changes the order of keys. The next request has to start
    // with exactly what the last one sent: see src/agent/history.ts.
    content: json("content").$type<UIMessage>().notNull(),
    /** For what the person said, that's when they sent it. */
    savedAt: timestamp("saved_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.turn, t.role] }),
    foreignKey({
      name: "agent_messages_conversation_fk",
      columns: [t.storeId, t.conversationId],
      foreignColumns: [agentConversations.storeId, agentConversations.id],
    }).onDelete("cascade"),
    pgPolicy("agent_messages_own", {
      for: "all",
      to: appUser,
      using: sql`${inStore} and ${inOwnChat}`,
      withCheck: sql`${inStore} and ${inOwnChat}`,
    }),
    // For the job that deletes old chats. It sees when something was said and in
    // which chat, but has no right to the other columns.
    pgPolicy("agent_messages_scheduler_age", {
      for: "select",
      to: appScheduler,
      using: sql`true`,
    }),
    // By the last message, so a chat never loses only its beginning.
    pgPolicy("agent_messages_scheduler_forget", {
      for: "delete",
      to: appScheduler,
      using: sql`not exists (
  select 1 from agent_messages later
  where later.conversation_id = agent_messages.conversation_id
    and later.saved_at >= now() - interval '${sql.raw(String(daysChatsAreKept))} days'
)`,
    }),
  ],
);

/** One request to an assistant. Confirming a card starts another. */
export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    status: agentRunStatus("status").notNull().default("running"),
    model: text("model").notNull(),
    /** The commit that was deployed, so a change in behavior has a cause. */
    release: text("release").notNull().default(""),
    error: text("error").notNull().default(""),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    unique("agent_runs_store_id_id").on(t.storeId, t.id),
    foreignKey({
      name: "agent_runs_conversation_fk",
      columns: [t.storeId, t.conversationId],
      foreignColumns: [agentConversations.storeId, agentConversations.id],
    }).onDelete("cascade"),
    index("agent_runs_conversation").on(t.storeId, t.conversationId),
    index("agent_runs_started").on(t.storeId, t.startedAt),
    // The subquery runs under the caller's own policies.
    pgPolicy("agent_runs_read", {
      for: "select",
      to: appUser,
      using: sql`${operatorScope} or (${inStore} and exists (select 1 from agent_conversations c where c.id = conversation_id))`,
    }),
    pgPolicy("agent_runs_start_own", {
      for: "insert",
      to: appUser,
      withCheck: sql`${inStore} and ${inOwnConversation}`,
    }),
    // Once it has ended, nobody can change how.
    pgPolicy("agent_runs_end_own", {
      for: "update",
      to: appUser,
      using: sql`${inStore} and status = 'running' and ${inOwnConversation}`,
      withCheck: sql`${inStore} and ${inOwnConversation}`,
    }),
  ],
);

/** Something that happened during a run, in the order it started. */
export const agentSteps = pgTable(
  "agent_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    runId: uuid("run_id").notNull(),
    position: integer("position").notNull(),
    kind: agentStepKind("kind").notNull(),
    /** "refused" is a rule doing its job. "failed" is a fault to look into. */
    status: agentStepStatus("status").notNull().default("ok"),
    tool: text("tool").notNull().default(""),
    toolCallId: text("tool_call_id").notNull().default(""),
    input: jsonb("input"),
    output: jsonb("output"),
    error: text("error").notNull().default(""),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    durationMs: integer("duration_ms").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    /** The part of the input that was cheaper. Null if nobody said. */
    cachedInputTokens: integer("cached_input_tokens"),
    /** What the call was billed at. Null isn't free: it means nobody said. */
    costUsd: numeric("cost_usd", { precision: 14, scale: 10, mode: "number" }),
  },
  (t) => [
    unique("agent_steps_run_position").on(t.runId, t.position),
    foreignKey({
      name: "agent_steps_run_fk",
      columns: [t.storeId, t.runId],
      foreignColumns: [agentRuns.storeId, agentRuns.id],
    }).onDelete("cascade"),
    pgPolicy("agent_steps_read", {
      for: "select",
      to: appUser,
      using: sql`${operatorScope} or (${inStore} and exists (select 1 from agent_runs r where r.id = run_id))`,
    }),
    pgPolicy("agent_steps_add_own", {
      for: "insert",
      to: appUser,
      withCheck: sql`${inStore} and exists (
        select 1 from agent_runs r
        join agent_conversations c on c.id = r.conversation_id
        where r.id = run_id and r.status = 'running'
          and c.account_id = ${currentAccount}
      )`,
    }),
  ],
);

export const eventsRelations = relations(events, ({ many }) => ({
  media: many(eventMedia),
  hosts: many(eventHosts),
  sessions: many(eventSessions),
}));

export const eventMediaRelations = relations(eventMedia, ({ one }) => ({
  event: one(events, {
    fields: [eventMedia.eventId],
    references: [events.id],
  }),
}));

export const eventHostsRelations = relations(eventHosts, ({ one }) => ({
  event: one(events, {
    fields: [eventHosts.eventId],
    references: [events.id],
  }),
  host: one(hosts, { fields: [eventHosts.hostId], references: [hosts.id] }),
}));

export const eventSessionsRelations = relations(eventSessions, ({ one }) => ({
  event: one(events, {
    fields: [eventSessions.eventId],
    references: [events.id],
  }),
  series: one(eventSeries, {
    fields: [eventSessions.seriesId],
    references: [eventSeries.id],
  }),
}));

export const bookingsRelations = relations(bookings, ({ one }) => ({
  session: one(eventSessions, {
    fields: [bookings.sessionId],
    references: [eventSessions.id],
  }),
  account: one(storeAccounts, {
    fields: [bookings.accountId],
    references: [storeAccounts.id],
  }),
  payment: one(payments, {
    fields: [bookings.paymentId],
    references: [payments.id],
  }),
}));

export const paymentsRelations = relations(payments, ({ many }) => ({
  bookings: many(bookings),
}));

export type Store = typeof stores.$inferSelect;
export type StoreAccount = typeof storeAccounts.$inferSelect;
export type Role = (typeof accountRole.enumValues)[number];
export type BookingStatus = (typeof bookingStatus.enumValues)[number];
export type PaymentStatus = (typeof paymentStatus.enumValues)[number];
export type Payment = typeof payments.$inferSelect;
export type CheckoutStatus = (typeof checkoutStatus.enumValues)[number];
export type ShopifyConnection = typeof shopifyConnections.$inferSelect;
export type EventStatus = (typeof eventStatus.enumValues)[number];
export type AgentName = (typeof agentName.enumValues)[number];
export type AgentRunStatus = (typeof agentRunStatus.enumValues)[number];
export type AgentStepKind = (typeof agentStepKind.enumValues)[number];
export type AgentStepStatus = (typeof agentStepStatus.enumValues)[number];
export type ChatRole = (typeof chatRole.enumValues)[number];
