import { plugin } from "bun";
import { connectTestDatabase } from "../tests/database";

// Before anything opens a connection.
await connectTestDatabase();

// The data layer runs outside Next.js here, so its framework hooks do nothing.
plugin({
  name: "next-cache-stub",
  setup(build) {
    build.module("next/cache", () => ({
      exports: { cacheLife() {}, cacheTag() {}, async io() {} },
      loader: "object",
    }));
  },
});
