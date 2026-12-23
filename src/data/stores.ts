import "server-only";
import { asc, eq } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { withTenant } from "@/db/client";
import { storeAccounts, stores } from "@/db/schema";
import { tags } from "@/lib/cache-tags";

const publicColumns = {
  id: stores.id,
  slug: stores.slug,
  name: stores.name,
  tagline: stores.tagline,
  timezone: stores.timezone,
  currency: stores.currency,
};

export type PublicStore = {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  timezone: string;
  currency: string;
};

const nobody = { storeId: null, userId: null };

export async function listStores(): Promise<PublicStore[]> {
  "use cache";
  cacheLife("days");
  cacheTag(tags.stores);
  return withTenant(nobody, (tx) =>
    tx.select(publicColumns).from(stores).orderBy(asc(stores.name)),
  );
}

export async function getStoreBySlug(
  slug: string,
): Promise<PublicStore | null> {
  "use cache";
  cacheLife("days");
  cacheTag(tags.stores);
  const [store] = await withTenant(nobody, (tx) =>
    tx.select(publicColumns).from(stores).where(eq(stores.slug, slug)),
  );
  return store ?? null;
}

export async function listStoresOf(userId: string) {
  return withTenant({ storeId: null, userId }, (tx) =>
    tx
      .select({ ...publicColumns, role: storeAccounts.role })
      .from(storeAccounts)
      .innerJoin(stores, eq(stores.id, storeAccounts.storeId))
      .where(eq(storeAccounts.userId, userId))
      .orderBy(asc(stores.name)),
  );
}

export async function createStore(
  userId: string,
  values: {
    slug: string;
    name: string;
    tagline: string;
    timezone: string;
    currency: string;
  },
): Promise<string> {
  const [store] = await withTenant({ storeId: null, userId }, (tx) =>
    // A trigger makes the creator the owner.
    tx
      .insert(stores)
      .values({ ...values, createdBy: userId })
      .returning({ id: stores.id }),
  );
  return store.id;
}
