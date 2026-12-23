/** An error whose message is safe to show to the person who caused it. */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

// Raised by the triggers in drizzle/0002_booking_rules.sql.
const raised: Record<string, string> = {
  SESSION_NOT_FOUND: "That session doesn't exist in this store.",
  SESSION_UNAVAILABLE: "That session is no longer open for booking.",
  SESSION_STARTED: "That session has already started.",
  BOOKING_CLOSED: "This booking is closed and can't be changed.",
  DIFFERENT_EVENT: "A booking can only move to another session of its event.",
  SEATS_LOCKED:
    "The number of seats can't change once a booking is paid. Cancel it and book again.",
  STATUS_NOT_ALLOWED: "That change isn't allowed for this booking.",
  PAYMENT_NOT_ALLOWED: "That payment change isn't allowed for this booking.",
  BOOKING_IMMUTABLE: "That change isn't allowed for this booking.",
  ACCOUNT_IMMUTABLE: "That account can't be changed.",
  OWNER_ONLY: "Only the store's owner can do that.",
  LAST_OWNER: "A store needs at least one owner.",
};

const constraints: Record<string, string> = {
  event_sessions_not_oversold: "There aren't enough seats left.",
  event_sessions_ends_after_start: "A session has to end after it starts.",
  events_store_slug: "Another event in this store already uses that address.",
  stores_slug_unique: "Another store already uses that address.",
  bookings_session_fk:
    "It has bookings, so it can't be deleted. Cancel it instead.",
  bookings_seats_range: "A booking can have between 1 and 20 seats.",
};

type PostgresError = { code?: string; constraint?: string; message: string };

function findPostgresError(error: unknown): PostgresError | null {
  // Drizzle wraps the driver's error, so walk down the causes.
  for (let e = error; e instanceof Error; e = e.cause) {
    if ("code" in e && typeof e.code === "string" && /^\w{5}$/.test(e.code)) {
      return e as PostgresError;
    }
  }
  return null;
}

export function toDomainError(error: unknown): unknown {
  const pg = findPostgresError(error);
  if (!pg) return error;
  if (pg.code === "P0001" && raised[pg.message]) {
    return new DomainError(pg.message, raised[pg.message]);
  }
  if (pg.constraint && constraints[pg.constraint]) {
    return new DomainError(pg.constraint, constraints[pg.constraint]);
  }
  // A row-level security or privilege refusal.
  if (pg.code === "42501") {
    return new DomainError("FORBIDDEN", "You don't have access to do that.");
  }
  return error;
}
