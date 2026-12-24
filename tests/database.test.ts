import { describe, expect, test } from "bun:test";
import { testUrls } from "./database";

const app = "postgresql://owner:secret@ep-calm-sea-123.neon.tech/neondb";
const own =
  "postgresql://owner:secret@ep-new-leaf-456-pooler.neon.tech/doorlist_test";

describe("where tests may run", () => {
  test("on a branch of their own, pooled and direct", () => {
    const urls = testUrls({
      DATABASE_URL_UNPOOLED: app,
      TEST_DATABASE_URL: own,
    });
    expect(urls?.pooled).toContain("@ep-new-leaf-456-pooler.neon.tech/");
    expect(urls?.unpooled).toContain("@ep-new-leaf-456.neon.tech/");
  });

  test("in memory without any secrets", () => {
    expect(testUrls({})).toBeNull();
  });

  test("never on the app's branch", () => {
    for (const host of ["ep-calm-sea-123", "ep-calm-sea-123-pooler"]) {
      const url = `postgresql://owner:secret@${host}.neon.tech/doorlist_test`;
      expect(() =>
        testUrls({ DATABASE_URL_UNPOOLED: app, TEST_DATABASE_URL: url }),
      ).toThrow("app's Neon branch");
    }
  });

  test("not without knowing which branch is theirs", () => {
    expect(() => testUrls({ DATABASE_URL_UNPOOLED: app })).toThrow(
      "vercel env pull",
    );
  });

  test("not in a database of another name", () => {
    expect(() =>
      testUrls({ TEST_DATABASE_URL: own.replace("doorlist_test", "neondb") }),
    ).toThrow("/doorlist_test");
  });
});
