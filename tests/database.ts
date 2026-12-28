import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { hostOf } from "@/db/migrations";
import { serveDatabase } from "../design/postgres";

// Tests and evals have a Neon branch of their own. On the app's branch, their
// database would be copied into every preview, and Neon may pick it for the app.
const testDatabase = "doorlist_test";

/** Throws if this process would write to the database behind the site. */
export function assertTestDatabase() {
  const { pathname } = new URL(process.env.DATABASE_URL ?? "");
  if (pathname !== `/${testDatabase}`) {
    throw new Error("Call connectTestDatabase() first.");
  }
}

/** Both URLs of the tests' branch, or null on a machine without secrets. */
export function testUrls(env: Record<string, string | undefined>) {
  if (!env.TEST_DATABASE_URL) {
    if (!env.DATABASE_URL_UNPOOLED) return null;
    throw new Error(
      "TEST_DATABASE_URL is not set, and tests never use the app's branch. Get it with `vercel env pull .env.local`.",
    );
  }
  const host = hostOf(env, "TEST_DATABASE_URL");
  if (
    env.DATABASE_URL_UNPOOLED &&
    host === hostOf(env, "DATABASE_URL_UNPOOLED")
  ) {
    throw new Error(
      "TEST_DATABASE_URL is on the app's Neon branch. Tests need one of their own: see Deployments in README.md.",
    );
  }
  const url = new URL(env.TEST_DATABASE_URL);
  if (url.pathname !== `/${testDatabase}`) {
    throw new Error(`TEST_DATABASE_URL has to end in /${testDatabase}.`);
  }
  url.searchParams.set("sslmode", "verify-full");
  const pooled = url.toString();
  url.hostname = host;
  return { pooled, unpooled: url.toString() };
}

/** For machines without a network or secrets, such as an agent's container. */
async function connectOffline() {
  console.warn(
    "TEST_DATABASE_URL is not set, so this uses an in-memory Postgres. It runs one transaction at a time: tests about races pass, but prove nothing.",
  );
  const address = await (await serveDatabase()).listen();
  const url = `postgres://postgres@${address}/${testDatabase}`;
  process.env.DATABASE_URL = url;
  process.env.DATABASE_URL_UNPOOLED = url;
}

export async function connectTestDatabase() {
  const urls = testUrls(process.env);
  if (!urls) await connectOffline();
  else {
    process.env.DATABASE_URL = urls.pooled;
    process.env.DATABASE_URL_UNPOOLED = urls.unpooled;
  }
  assertTestDatabase();
  const client = new Client({
    connectionString: process.env.DATABASE_URL_UNPOOLED,
  });
  await client.connect();
  if (urls) await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  await client.query(
    "insert into app.platform_operators values ('test-operator') on conflict do nothing",
  );
  await client.end();
}
