import { mock } from "bun:test";
import { connectTestDatabase } from "./database";

await connectTestDatabase();

// The data layer runs outside Next.js here, so its framework hooks do nothing.
mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({
  cacheLife() {},
  cacheTag() {},
  async io() {},
  revalidateTag() {},
}));
