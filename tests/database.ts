import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { serveDatabase } from "../design/postgres";

// Tests and evals use a database of their own next to the app's, so they never
// show up on the site. It's created and migrated on the first run.
const testDatabase = "doorlist_test";

/** Throws if this process would write to the database behind the site. */
export function assertTestDatabase() {
  const { pathname } = new URL(process.env.DATABASE_URL ?? "");
  if (pathname !== `/${testDatabase}`) {
    throw new Error("Call connectTestDatabase() first.");
  }
}

function pointAt(variable: string, database: string) {
  const url = new URL(process.env[variable] ?? "");
  url.pathname = `/${database}`;
  url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}

/** For machines without a network or secrets, such as an agent's container. */
async function connectOffline() {
  console.warn(
    "DATABASE_URL_UNPOOLED is not set, so this uses an in-memory Postgres. It runs one transaction at a time: tests about races pass, but prove nothing.",
  );
  const address = await (await serveDatabase()).listen();
  const url = `postgres://postgres@${address}/${testDatabase}`;
  process.env.DATABASE_URL = url;
  process.env.DATABASE_URL_UNPOOLED = url;
}

export async function connectTestDatabase() {
  if (!process.env.DATABASE_URL_UNPOOLED) return connectOffline();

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
}
