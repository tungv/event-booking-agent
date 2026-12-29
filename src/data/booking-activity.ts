import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { type Tenant, withTenant } from "@/db/client";
import { bookingActivity, storeAccounts } from "@/db/schema";

export async function listBookingActivity(
  tenant: Tenant & { storeId: string },
  ids: string[],
) {
  if (!ids.length) return [];
  const rows = await withTenant(tenant, (tx) =>
    tx
      .select({
        id: bookingActivity.id,
        bookingId: bookingActivity.bookingId,
        source: bookingActivity.source,
        name: storeAccounts.name,
        changes: bookingActivity.changes,
        at: bookingActivity.occurredAt,
      })
      .from(bookingActivity)
      .leftJoin(
        storeAccounts,
        and(
          eq(storeAccounts.storeId, bookingActivity.storeId),
          eq(storeAccounts.id, bookingActivity.actorId),
        ),
      )
      .where(
        and(
          eq(bookingActivity.storeId, tenant.storeId),
          inArray(bookingActivity.bookingId, ids),
        ),
      )
      .orderBy(desc(bookingActivity.id)),
  );
  return rows;
}

export type BookingActivity = Awaited<
  ReturnType<typeof listBookingActivity>
>[number];
