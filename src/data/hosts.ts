import { pageOffset, type StaffListView } from "@/lib/staff-list";
import { staffSearch } from "./staff-search";
import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { type Tenant, withTenant } from "@/db/client";
import { DomainError } from "@/db/errors";
import { hosts } from "@/db/schema";

type StoreTenant = Tenant & { storeId: string };
type HostValues = { name: string; title: string; bio: string };

export async function listHosts(
  tenant: StoreTenant,
  view?: StaffListView<"name" | "title" | "events", "assigned" | "unassigned">,
) {
  const total = sql<number>`(
          select count(*)::int from event_hosts eh where eh.host_id = hosts.id
        )`;
  const search = staffSearch(view?.q, [hosts.name, hosts.title]);
  const order = view?.direction === "descending" ? desc : asc;
  const columns = {
    name: sql`lower(${hosts.name})`,
    title: sql`lower(${hosts.title})`,
    events: total,
  };
  return withTenant(tenant, async (tx) => {
    const query = tx
      .select({
        matchCount: sql`count(*) over ()`.mapWith(Number),
        id: hosts.id,
        name: hosts.name,
        title: hosts.title,
        bio: hosts.bio,
        events: total,
      })
      .from(hosts)
      .where(
        and(
          eq(hosts.storeId, tenant.storeId),
          search.where,
          view?.filter === "assigned"
            ? sql`${total} > 0`
            : view?.filter === "unassigned"
              ? sql`${total} = 0`
              : undefined,
        ),
      )
      .orderBy(
        ...search.priority,
        view ? order(columns[view.column]) : asc(hosts.name),
        asc(hosts.name),
        asc(hosts.id),
      );
    return view ? query.limit(view.size).offset(pageOffset(view)) : query;
  });
}

export async function createHost(tenant: StoreTenant, values: HostValues) {
  const [host] = await withTenant(tenant, (tx) =>
    tx
      .insert(hosts)
      .values({ ...values, storeId: tenant.storeId })
      .returning({ id: hosts.id }),
  );
  return host.id;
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
