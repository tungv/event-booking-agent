import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { type Tenant, withTenant } from "@/db/client";
import { DomainError } from "@/db/errors";
import { hosts } from "@/db/schema";

type StoreTenant = Tenant & { storeId: string };
type HostValues = { name: string; title: string; bio: string };

export async function listHosts(tenant: StoreTenant) {
  return withTenant(tenant, (tx) =>
    tx
      .select({
        id: hosts.id,
        name: hosts.name,
        title: hosts.title,
        bio: hosts.bio,
        events: sql<number>`(
          select count(*)::int from event_hosts eh where eh.host_id = hosts.id
        )`,
      })
      .from(hosts)
      .where(eq(hosts.storeId, tenant.storeId))
      .orderBy(asc(hosts.name)),
  );
}

export async function createHost(tenant: StoreTenant, values: HostValues) {
  await withTenant(tenant, (tx) =>
    tx.insert(hosts).values({ ...values, storeId: tenant.storeId }),
  );
}

export async function updateHost(
  tenant: StoreTenant,
  hostId: string,
  values: HostValues,
) {
  const rows = await withTenant(tenant, (tx) =>
    tx
      .update(hosts)
      .set(values)
      .where(and(eq(hosts.id, hostId), eq(hosts.storeId, tenant.storeId)))
      .returning({ id: hosts.id }),
  );
  if (rows.length === 0) {
    throw new DomainError("NOT_FOUND", "That host doesn't exist.");
  }
}

export async function deleteHost(tenant: StoreTenant, hostId: string) {
  const rows = await withTenant(tenant, (tx) =>
    tx
      .delete(hosts)
      .where(and(eq(hosts.id, hostId), eq(hosts.storeId, tenant.storeId)))
      .returning({ id: hosts.id }),
  );
  if (rows.length === 0) {
    throw new DomainError("NOT_FOUND", "That host doesn't exist.");
  }
}
