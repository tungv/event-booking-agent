import { and, asc, eq, sql } from "drizzle-orm";
import { type Tenant, withTenant } from "@/db/client";
import { DomainError } from "@/db/errors";
import { type Role, storeAccounts, stores } from "@/db/schema";

export type Membership = { accountId: string; role: Role };

/**
 * The role someone has in one store. The proxy uses this, so it takes a slug
 * and stays free of Next.js APIs. RLS lets people read their own accounts only.
 */
export async function findMembership(
  storeSlug: string,
  userId: string,
): Promise<Membership | null> {
  const [row] = await withTenant({ storeId: null, userId }, (tx) =>
    tx
      .select({ accountId: storeAccounts.id, role: storeAccounts.role })
      .from(storeAccounts)
      .innerJoin(stores, eq(stores.id, storeAccounts.storeId))
      .where(and(eq(stores.slug, storeSlug), eq(storeAccounts.userId, userId))),
  );
  return row ?? null;
}

/** Opens a customer account in this store, or refreshes its name and email. */
export async function joinStore(
  tenant: Tenant & { storeId: string; userId: string },
  profile: { name: string; email: string },
): Promise<string> {
  const [account] = await withTenant(tenant, (tx) =>
    tx
      .insert(storeAccounts)
      .values({
        storeId: tenant.storeId,
        userId: tenant.userId,
        role: "customer",
        ...profile,
      })
      .onConflictDoUpdate({
        target: [storeAccounts.storeId, storeAccounts.userId],
        set: profile,
      })
      .returning({ id: storeAccounts.id }),
  );
  return account.id;
}

export async function listAccounts(tenant: Tenant & { storeId: string }) {
  return withTenant(tenant, (tx) =>
    tx
      .select({
        id: storeAccounts.id,
        userId: storeAccounts.userId,
        role: storeAccounts.role,
        name: storeAccounts.name,
        email: storeAccounts.email,
        createdAt: storeAccounts.createdAt,
        // Spelled out, since Drizzle would render the column as a bare "id",
        // which inside the subquery means the booking's.
        bookings: sql<number>`(
          select count(*)::int from bookings b where b.account_id = store_accounts.id
        )`,
      })
      .from(storeAccounts)
      .where(eq(storeAccounts.storeId, tenant.storeId))
      .orderBy(asc(storeAccounts.role), asc(storeAccounts.name)),
  );
}

export async function setAccountRole(
  tenant: Tenant & { storeId: string },
  accountId: string,
  role: Role,
) {
  const changed = await withTenant(tenant, (tx) =>
    tx
      .update(storeAccounts)
      .set({ role })
      .where(
        and(
          eq(storeAccounts.id, accountId),
          eq(storeAccounts.storeId, tenant.storeId),
        ),
      )
      .returning({ id: storeAccounts.id }),
  );
  // RLS hides rows someone may not change, so a refusal looks like "no rows".
  if (changed.length === 0) {
    throw new DomainError("OWNER_ONLY", "Only the store's owner can do that.");
  }
}
