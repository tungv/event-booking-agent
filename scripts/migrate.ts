/**
 * Brings the database up to date. Vercel runs this before every build.
 *
 * It does the same as `drizzle-kit migrate`, but that one doesn't say why a
 * migration failed.
 *
 *   bun run db:migrate
 */

import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { migrationUrl, pendingMigrations } from "../src/db/migrations";

const migrationsFolder = "./drizzle";

const client = new Client({
  // Migrations need a direct connection; the app uses the pooled one.
  connectionString: migrationUrl(process.env).replace(
    "sslmode=require",
    "sslmode=verify-full",
  ),
});
await client.connect();
try {
  const { rows: tables } = await client.query(
    "select to_regclass('drizzle.__drizzle_migrations') is not null as found",
  );
  const { rows: applied } = tables[0].found
    ? await client.query(
        `select hash, created_at::float8 as "createdAt" from drizzle.__drizzle_migrations`,
      )
    : { rows: [] };
  const pending = pendingMigrations(
    readMigrationFiles({ migrationsFolder }),
    applied,
  );
  // One transaction for all of them, so a failure leaves nothing half done.
  await migrate(drizzle(client), { migrationsFolder });
  console.log(
    pending.length > 0
      ? `Migrations applied: ${pending.length}.`
      : "The database is up to date.",
  );
} finally {
  await client.end();
}
