// Next.js's own cache for "use cache", emptied whenever the data of design mode
// is replaced. Tags work as usual, so a missing updateTag() still shows.
import { createDefaultCacheHandler } from "next/dist/server/lib/cache-handlers/default.js";

const create = () => createDefaultCacheHandler(50 * 1024 * 1024);

let cache = create();
let version = "";
let changedAt = 0;

export default {
  get: (...args) => cache.get(...args),
  set: (...args) => cache.set(...args),
  updateTags: (...args) => cache.updateTags(...args),
  // Next.js drops what's older than this. `next dev` keeps copies of its own, and
  // without this it would show each of them once more.
  getExpiration: async (tags) =>
    Math.max(changedAt, await cache.getExpiration(tags)),
  // Runs once per request, before the first read.
  async refreshTags() {
    const response = await fetch(`${process.env.DESIGN_SERVER}/version`);
    const current = await response.text();
    if (current !== version) {
      version = current;
      changedAt = performance.timeOrigin + performance.now();
      cache = create();
    }
  },
};
