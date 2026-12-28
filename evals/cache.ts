import { plugin } from "bun";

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
