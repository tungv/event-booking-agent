import { attachDatabasePool } from "@vercel/functions";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { io } from "next/cache";
import { Pool } from "pg";
import { toDomainError, withoutValues } from "./errors";
import * as schema from "./schema";

/** Who is asking, and in which store. Never what they're allowed to do. */
export type Tenant = {
  storeId: string | null;
  userId: string | null;
  /** Undo it all at the end. It still fails if doing it for real would. */
  rehearse?: boolean;
  /** Attribution only. The assistant has the customer’s permissions. */
  bookingStep?: string;
  bookingSource?: "support" | "mcp";
};

/** Thrown to roll a rehearsal back. */
class Rehearsed {
  constructor(readonly result: unknown) {}
}

type Database = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

let database: Database | undefined;

function connect(): Database {
  if (!database) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const pool = new Pool({
      // Same check as `require` today, but without pg's deprecation warning.
      connectionString: url.replace("sslmode=require", "sslmode=verify-full"),
      max: 5,
    });
    // Lets Vercel close idle connections before it suspends the function.
    attachDatabasePool(pool);
    database = drizzle(pool, { schema });
  }
  return database;
}

/** The way to reach the database for whoever sent the request. */
export function withTenant<T>(tenant: Tenant, run: (tx: Tx) => Promise<T>) {
  return inRole("app_user", tenant, run);
}

/**
 * The way to reach it for the daily jobs that work for all stores and for nobody
 * in particular. Their role can only add sessions to series without an end, and
 * delete chats that nobody wrote in for a long time.
 */
export function withScheduler<T>(run: (tx: Tx) => Promise<T>) {
  return inRole("app_scheduler", { storeId: null, userId: null }, run);
}

/**
 * The way to reach it for what Shopify says about payments: the webhook, the daily
 * job, and the server itself once it has asked Shopify. Nobody in particular is
 * asking, so its role can't do more to a booking than match it to its payment.
 *
 * With a store, it's kept inside that one. Without (null), it can only look up
 * payments and connections, to find out which store they're in. It then sees no
 * tokens or bookings, and changes nothing.
 *
 * It's also the only way to read a shop's tokens and its app's secret. It doesn't check who is asking,
 * so in a request, first find out with `withTenant` that they may do it.
 */
export function withPayments<T>(
  storeId: string | null,
  run: (tx: Tx) => Promise<T>,
) {
  return inRole("app_payments", { storeId, userId: null }, run);
}

/**
 * `database` is deliberately not exported: outside this function, queries would
 * run as Neon's owner role, which ignores row-level security.
 *
 * All settings are local to the transaction, so a pooled connection never
 * carries one person's identity over to the next request.
 */
async function inRole<T>(
  role: "app_user" | "app_scheduler" | "app_payments",
  tenant: Tenant,
  run: (tx: Tx) => Promise<T>,
): Promise<T> {
  // Connecting reads random bytes, which Next.js won't prerender by accident.
  // This leaves uncached queries out of prerenders. It does nothing in "use cache".
  await io();
  try {
    return await connect().transaction(async (tx) => {
      await tx.execute(sql`
        select set_config('role', ${role}, true),
               set_config('app.booking_step', ${tenant.bookingStep ?? ""}, true),
               set_config('app.booking_source', ${tenant.bookingSource ?? ""}, true),
               set_config('app.user_id', ${tenant.userId ?? ""}, true),
               set_config('app.store_id', ${tenant.storeId ?? ""}, true)`);
      const result = await run(tx);
      if (tenant.rehearse) throw new Rehearsed(result);
      return result;
    });
  } catch (error) {
    if (error instanceof Rehearsed) return error.result as T;
    throw withoutValues(toDomainError(error));
  }
}
