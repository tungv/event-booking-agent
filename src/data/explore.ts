import "server-only";
import type { StoreEvents } from "@/lib/explore";
import { listPublishedEvents } from "./events";
import { listStores } from "./stores";

/**
 * What every store has published. Row-level security shows one store at a time,
 * so this asks for each of them. The answers are the ones the stores' own pages
 * use, from the same cache, so this has no tag to update.
 */
export async function listEventsOfAllStores(): Promise<StoreEvents[]> {
  const stores = await listStores();
  return Promise.all(
    stores.map(async (store) => ({
      store,
      events: await listPublishedEvents(store.id),
    })),
  );
}
