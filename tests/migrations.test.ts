import { describe, expect, test } from "bun:test";
import { migrationUrl, pendingMigrations } from "@/db/migrations";

const production = "ep-calm-sea-123.ap-southeast-1.aws.neon.tech";
const branch = "ep-new-leaf-456.ap-southeast-1.aws.neon.tech";

/** What a build gets when it's connected to this host. */
function build(environment: string, host: string, database = "neondb") {
  return {
    VERCEL_ENV: environment,
    PRODUCTION_DATABASE_HOST: production,
    DATABASE_URL: `postgresql://owner:secret@${host.replace(".", "-pooler.")}/${database}?sslmode=require`,
    DATABASE_URL_UNPOOLED: `postgresql://owner:secret@${host}/${database}?sslmode=require`,
  };
}

describe("where a build may migrate", () => {
  test("a preview migrates its own branch", () => {
    const env = build("preview", branch);
    expect(migrationUrl(env)).toBe(env.DATABASE_URL_UNPOOLED);
  });

  test("production migrates production", () => {
    const env = build("production", production);
    expect(migrationUrl(env)).toBe(env.DATABASE_URL_UNPOOLED);
  });

  test("a preview never migrates production", () => {
    expect(() => migrationUrl(build("preview", production))).toThrow(
      "production database",
    );
  });

  test("a preview stops when only one of its two URLs is the branch's", () => {
    const own = build("preview", branch);
    const { DATABASE_URL, DATABASE_URL_UNPOOLED } = build(
      "preview",
      production,
    );
    expect(() => migrationUrl({ ...own, DATABASE_URL })).toThrow("different");
    expect(() => migrationUrl({ ...own, DATABASE_URL_UNPOOLED })).toThrow(
      "production database",
    );
  });

  test("a build stops when Neon gives it another database of the branch", () => {
    for (const env of [
      build("preview", branch, "doorlist_test"),
      build("production", production, "doorlist_test"),
      {
        ...build("preview", branch),
        DATABASE_URL: build("preview", branch, "doorlist_test").DATABASE_URL,
      },
    ]) {
      expect(() => migrationUrl(env)).toThrow('"doorlist_test"');
    }
  });

  test("production stops when the host it's compared with is out of date", () => {
    expect(() => migrationUrl(build("production", branch))).toThrow(
      "PRODUCTION_DATABASE_HOST",
    );
  });

  test.each([
    "PRODUCTION_DATABASE_HOST",
    "DATABASE_URL",
    "DATABASE_URL_UNPOOLED",
  ])("a build stops without %s", (name) => {
    for (const environment of ["preview", "production"]) {
      for (const value of [undefined, ""]) {
        const env = { ...build(environment, branch), [name]: value };
        expect(() => migrationUrl(env)).toThrow(name);
      }
    }
  });

  test("an error never shows a password", () => {
    const env = { ...build("preview", branch), DATABASE_URL: "owner:secret@" };
    try {
      migrationUrl(env);
      throw new Error("It should have stopped.");
    } catch (error) {
      expect(String(error)).toContain("DATABASE_URL");
      expect(Bun.inspect(error)).not.toContain("secret");
    }
  });

  test("your own computer isn't checked", () => {
    const { DATABASE_URL_UNPOOLED } = build("", production);
    expect(migrationUrl({ DATABASE_URL_UNPOOLED })).toBe(DATABASE_URL_UNPOOLED);
    expect(() => migrationUrl({ DATABASE_URL_UNPOOLED: "" })).toThrow(
      "DATABASE_URL_UNPOOLED",
    );
  });
});

describe("what's left to migrate", () => {
  const files = [
    { hash: "a", folderMillis: 100 },
    { hash: "b", folderMillis: 200 },
    { hash: "c", folderMillis: 300 },
  ];
  const [a, b, c] = files.map(({ hash, folderMillis }) => ({
    hash,
    createdAt: folderMillis,
  }));

  test("only what the database doesn't have", () => {
    expect(pendingMigrations(files, [])).toEqual(files);
    expect(pendingMigrations(files, [a, b])).toEqual([files[2]]);
    expect(pendingMigrations(files, [a, b, c])).toEqual([]);
  });

  test("stops when a newer one was merged first", () => {
    expect(() => pendingMigrations(files, [a, c])).toThrow("migration 1");
  });

  test("stops when a file was edited after it ran", () => {
    const edited = files.with(1, { hash: "b2", folderMillis: 200 });
    expect(() => pendingMigrations(edited, [a, b])).toThrow("migration 1");
  });

  test("an older version of the app can still be deployed", () => {
    expect(pendingMigrations(files.slice(0, 2), [a, b, c])).toEqual([]);
  });
});
