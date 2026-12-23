import { mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

// Tests use a database of their own next to the app's, so they never show up on
// the site. It's created and migrated on the first run.
const testDatabase = "doorlist_test";

function pointAt(variable: string, database: string) {
  const url = new URL(process.env[variable] ?? "");
  url.pathname = `/${database}`;
  url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}

const main = new Client({
  connectionString: pointAt("DATABASE_URL_UNPOOLED", "neondb"),
});
await main.connect();
const { rowCount } = await main.query(
  "select 1 from pg_database where datname = $1",
  [testDatabase],
);
if (!rowCount) await main.query(`create database ${testDatabase}`);
await main.end();

process.env.DATABASE_URL = pointAt("DATABASE_URL", testDatabase);
process.env.DATABASE_URL_UNPOOLED = pointAt(
  "DATABASE_URL_UNPOOLED",
  testDatabase,
);

const client = new Client({
  connectionString: process.env.DATABASE_URL_UNPOOLED,
});
await client.connect();
await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
await client.end();

// The data layer runs outside Next.js here, so its framework hooks do nothing.
mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({
  cacheLife() {},
  cacheTag() {},
  async io() {},
}));
