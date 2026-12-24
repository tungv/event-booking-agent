type Env = Record<string, string | undefined>;

/** The app's database. A Neon branch can have others next to it. */
const appDatabase = "neondb";

/**
 * The database that migrations run against.
 *
 * Vercel migrates during each build. A preview has a Neon branch of its own, but
 * if that's switched off or couldn't be made, Vercel hands it production's URLs
 * instead. So a build has to be sure where it is before it changes anything.
 */
export function migrationUrl(env: Env): string {
  // Without a URL, pg would use PGHOST, and that's production too.
  const url = required(env, "DATABASE_URL_UNPOOLED");
  const environment = env.VERCEL_ENV;
  if (environment !== "preview" && environment !== "production") return url;

  const production = required(env, "PRODUCTION_DATABASE_HOST");
  const host = hostOf(env, "DATABASE_URL_UNPOOLED");

  if (environment === "preview" && host === production) {
    throw new Error(
      "This preview is connected to the production database, so nothing was migrated. Create a Neon branch for each preview: see Deployments in README.md.",
    );
  }
  // Otherwise the comparison above would let previews migrate production.
  if (environment === "production" && host !== production) {
    throw new Error(
      "PRODUCTION_DATABASE_HOST isn't the host in production's DATABASE_URL_UNPOOLED, so nothing was migrated. Update it for Production and Preview.",
    );
  }
  if (hostOf(env, "DATABASE_URL") !== host) {
    throw new Error(
      "DATABASE_URL and DATABASE_URL_UNPOOLED are different databases, so nothing was migrated.",
    );
  }
  // When main has several databases, Neon may give a preview the wrong one.
  for (const name of ["DATABASE_URL_UNPOOLED", "DATABASE_URL"]) {
    const database = parse(env, name).pathname.slice(1);
    if (database !== appDatabase) {
      throw new Error(
        `${name} is for the database "${database}" instead of "${appDatabase}", so nothing was migrated. See Deployments in README.md.`,
      );
    }
  }
  return url;
}

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set, so nothing was migrated.`);
  return value;
}

function parse(env: Env, name: string): URL {
  const url = required(env, name);
  // Not only `new URL`: its error repeats the text, and that has the password in it.
  if (!URL.canParse(url)) throw new Error(`${name} is not a valid URL.`);
  return new URL(url);
}

/** Neon's pooled host is the direct one with "-pooler" after its first part. */
export function hostOf(env: Env, name: string): string {
  return parse(env, name).hostname.replace(/^([^.]+)-pooler\./, "$1.");
}

type Migration = { hash: string; folderMillis: number };

/**
 * The migrations this database doesn't have yet.
 *
 * Drizzle only runs what's newer than the last one it applied, and skips the
 * rest without a word. That happens when two branches each add a migration and
 * the newer one is merged first, or when a file is edited after it ran.
 */
export function pendingMigrations<T extends Migration>(
  files: T[],
  applied: { hash: string; createdAt: number }[],
): T[] {
  const done = new Set(applied.map(({ hash }) => hash));
  const last = Math.max(0, ...applied.map(({ createdAt }) => createdAt));
  const pending = files.filter(({ hash }) => !done.has(hash));
  const skipped = pending.find(({ folderMillis }) => folderMillis <= last);
  if (skipped) {
    throw new Error(
      `Drizzle would skip migration ${files.indexOf(skipped)}, so nothing was migrated. Either it was edited after it ran, or this database already has a newer one. See Deployments in README.md.`,
    );
  }
  return pending;
}
