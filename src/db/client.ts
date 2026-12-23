import { attachDatabasePool } from "@vercel/functions";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { io } from "next/cache";
import { Pool } from "pg";
import { toDomainError } from "./errors";
import * as schema from "./schema";

/** Who is asking, and in which store. Never what they're allowed to do. */
export type Tenant = { storeId: string | null; userId: string | null };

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

/**
 * The only way to reach the database. `database` is deliberately not exported:
 * outside this function, queries would run as Neon's owner role, which ignores
 * row-level security.
 *
 * All three settings are local to the transaction, so a pooled connection never
 * carries one person's identity over to the next request.
 */
export async function withTenant<T>(
  tenant: Tenant,
  run: (tx: Tx) => Promise<T>,
): Promise<T> {
  // Connecting reads random bytes, which Next.js won't prerender by accident.
  // This leaves uncached queries out of prerenders. It does nothing in "use cache".
  await io();
  try {
    return await connect().transaction(async (tx) => {
      await tx.execute(sql`
        select set_config('role', 'app_user', true),
               set_config('app.user_id', ${tenant.userId ?? ""}, true),
               set_config('app.store_id', ${tenant.storeId ?? ""}, true)`);
      return run(tx);
    });
  } catch (error) {
    throw toDomainError(error);
  }
}
