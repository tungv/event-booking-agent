import "server-only";
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { type Tenant, type Tx, withPayments, withTenant } from "@/db/client";
import { DomainError } from "@/db/errors";
import {
  events,
  payments,
  shopifyApps,
  shopifyConnections,
  shopifyTokens,
} from "@/db/schema";
import { tags } from "@/lib/cache-tags";
import { type ShopifyVariant, shopifyFor } from "@/shopify/client";
import type { AppCredentials } from "@/shopify/config";
import { ShopifyError } from "@/shopify/errors";
import type { ShopifyTokens } from "@/shopify/tokens";
import { isPayable, someoneIsPaying, withdrawAllCheckouts } from "./payments";

type StoreTenant = Tenant & { storeId: string };

export type Connection = {
  shopDomain: string;
  /** "disconnected" when Shopify no longer lets us in. */
  status: "active" | "disconnected";
};

/** Null when the store has never been connected, or an owner disconnected it. */
export async function getConnection(
  tenant: StoreTenant,
): Promise<Connection | null> {
  const [connection] = await withTenant(tenant, (tx) =>
    tx
      .select({
        shopDomain: shopifyConnections.shopDomain,
        status: shopifyConnections.status,
      })
      .from(shopifyConnections)
      .where(eq(shopifyConnections.storeId, tenant.storeId)),
  );
  return connection ?? null;
}

/** The app that an owner entered last. Its secret only leaves with `readApp`. */
export type App = { shopDomain: string; clientId: string };

/** For the owner's page. To anyone else there's no app. */
export async function getSetup(tenant: StoreTenant): Promise<{
  connection: Connection | null;
  app: App | null;
  /** Whether the shop is still connected in another way than the app says. */
  changing: boolean;
}> {
  const connection = await getConnection(tenant);
  return withTenant(tenant, async (tx) => {
    const [app] = await tx
      .select({
        shopDomain: shopifyApps.shopDomain,
        clientId: shopifyApps.clientId,
      })
      .from(shopifyApps)
      .where(eq(shopifyApps.storeId, tenant.storeId));
    const [tokens] = await tx
      .select({ clientId: shopifyTokens.clientId })
      .from(shopifyTokens)
      .where(eq(shopifyTokens.storeId, tenant.storeId));
    return {
      connection,
      app: app ?? null,
      changing:
        !!app &&
        ((!!connection && connection.shopDomain !== app.shopDomain) ||
          (!!tokens && tokens.clientId !== app.clientId)),
    };
  });
}

/**
 * The app with its secret. It works for whoever calls it, so first find out that
 * they're the store's owner, and never send the secret to a browser.
 */
export async function readApp(
  storeId: string,
): Promise<(App & AppCredentials) | null> {
  const [app] = await withPayments(storeId, (tx) =>
    tx
      .select({
        shopDomain: shopifyApps.shopDomain,
        clientId: shopifyApps.clientId,
        clientSecret: shopifyApps.clientSecret,
      })
      .from(shopifyApps)
      .where(eq(shopifyApps.storeId, storeId)),
  );
  return app ?? null;
}

/**
 * Keeps the app to connect with, for owners. Without a secret, it keeps the one that
 * was saved for this client ID. A shop that's connected goes on as it was: only
 * `saveConnection` replaces its app, once Shopify has approved this one.
 */
export async function saveApp(
  tenant: StoreTenant,
  { clientSecret, ...app }: App & { clientSecret: string | null },
): Promise<void> {
  const { storeId } = tenant;
  await requireOwnerOf(tenant);
  const saved = await withTenant(tenant, (tx) =>
    clientSecret
      ? tx
          .insert(shopifyApps)
          .values({ storeId, ...app, clientSecret })
          // Values, not `excluded`: nobody who's signed in can read the secret back.
          .onConflictDoUpdate({
            target: shopifyApps.storeId,
            set: { ...app, clientSecret },
          })
          .returning({ storeId: shopifyApps.storeId })
      : tx
          .update(shopifyApps)
          .set({ shopDomain: app.shopDomain })
          .where(
            and(
              eq(shopifyApps.storeId, storeId),
              eq(shopifyApps.clientId, app.clientId),
            ),
          )
          .returning({ storeId: shopifyApps.storeId }),
  );
  if (saved.length === 0) {
    throw new DomainError(
      "SECRET_NEEDED",
      "Enter the client secret that goes with this client ID.",
    );
  }
}

/** Whether another store is connected to this shop. */
export async function shopInUse(
  storeId: string,
  shopDomain: string,
): Promise<boolean> {
  const others = await withPayments(null, (tx) =>
    tx
      .select({ storeId: shopifyConnections.storeId })
      .from(shopifyConnections)
      .where(
        and(
          eq(shopifyConnections.shopDomain, shopDomain),
          eq(shopifyConnections.status, "active"),
          ne(shopifyConnections.storeId, storeId),
        ),
      ),
  );
  return others.length > 0;
}

async function requireOwnerOf(tenant: StoreTenant) {
  const {
    rows: [{ owner }],
  } = await withTenant(tenant, (tx) =>
    tx.execute<{ owner: boolean }>(sql`select app.is_owner() as owner`),
  );
  if (!owner) {
    throw new DomainError("OWNER_ONLY", "Only the store's owner can do that.");
  }
}

/** The store's shop, which stays as it is until this transaction ends. */
async function takeConnection(tx: Tx, storeId: string) {
  const [connection] = await tx
    .select({
      shopDomain: shopifyConnections.shopDomain,
      status: shopifyConnections.status,
      /** Of the app it's connected with. Null if there are no tokens. */
      clientId: shopifyTokens.clientId,
    })
    .from(shopifyConnections)
    .leftJoin(
      shopifyTokens,
      eq(shopifyTokens.storeId, shopifyConnections.storeId),
    )
    .where(eq(shopifyConnections.storeId, storeId))
    .for("update", { of: shopifyConnections });
  return connection ?? null;
}
type Taken = NonNullable<Awaited<ReturnType<typeof takeConnection>>>;

const hasOtherApp = ({ clientId }: Taken, app: AppCredentials) =>
  clientId !== null && clientId !== app.clientId;

/**
 * Before a store is without its shop or its app, or has another. Call
 * `withdrawAllCheckouts` first: this refuses if a checkout was opened after that.
 */
async function requireNoCheckouts(
  tx: Tx,
  storeId: string,
  { status }: Connection,
) {
  const open = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(isPayable(storeId))
    .limit(1);
  if (status === "active" && open.length > 0) throw someoneIsPaying();
}

/** Variants belong to a shop, so they mean nothing without it. */
async function unlinkEvents(tx: Tx, storeId: string) {
  await tx
    .update(events)
    .set({ shopifyProductId: null, shopifyVariantId: null })
    .where(
      and(eq(events.storeId, storeId), isNotNull(events.shopifyVariantId)),
    );
}

/**
 * Only an owner can: the database says so. If the store had another shop or another
 * app, its open checkouts are withdrawn first, while the old one still can. Events
 * that were linked to another shop's variants are unlinked. The tokens replace those
 * of the old app, together with its credentials.
 */
export async function saveConnection(
  tenant: StoreTenant,
  {
    shopDomain,
    app,
    scopes,
    tokens,
  }: {
    shopDomain: string;
    app: AppCredentials;
    scopes: string;
    tokens: ShopifyTokens;
  },
): Promise<void> {
  const { storeId } = tenant;
  const replaces = (before: Taken) =>
    before.shopDomain !== shopDomain || hasOtherApp(before, app);
  const old = await withTenant(tenant, (tx) => takeConnection(tx, storeId));
  if (old && replaces(old)) {
    await requireOwnerOf(tenant);
    await withdrawAllCheckouts(storeId);
  }
  await withTenant(tenant, async (tx) => {
    const before = await takeConnection(tx, storeId);
    if (before && replaces(before)) {
      await requireNoCheckouts(tx, storeId, before);
      if (before.shopDomain !== shopDomain) await unlinkEvents(tx, storeId);
    }
    const connection = { shopDomain, scopes, status: "active" as const };
    await tx
      .insert(shopifyConnections)
      .values({ storeId, ...connection })
      .onConflictDoUpdate({
        target: shopifyConnections.storeId,
        set: connection,
      });
    // Values, not `excluded`: nobody who's signed in can read tokens back.
    const secrets = {
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      ...tokens,
    };
    await tx
      .insert(shopifyTokens)
      .values({ storeId, ...secrets })
      .onConflictDoUpdate({ target: shopifyTokens.storeId, set: secrets });
  });
}

/**
 * Withdraws open checkouts, forgets the shop, its tokens and its app, and unlinks its
 * events. Owners only. Refused while a checkout can't be withdrawn, unless Shopify
 * no longer lets us in anyway.
 */
export async function disconnectShop(tenant: StoreTenant): Promise<void> {
  await requireOwnerOf(tenant);
  await withdrawAllCheckouts(tenant.storeId);
  await withTenant(tenant, async (tx) => {
    await tx.delete(shopifyApps).where(eq(shopifyApps.storeId, tenant.storeId));
    const connection = await takeConnection(tx, tenant.storeId);
    if (!connection) return;
    await requireNoCheckouts(tx, tenant.storeId, connection);
    await unlinkEvents(tx, tenant.storeId);
    await tx
      .delete(shopifyConnections)
      .where(eq(shopifyConnections.storeId, tenant.storeId));
  });
}

async function requireStaffOf(tenant: StoreTenant) {
  const {
    rows: [{ staff }],
  } = await withTenant(tenant, (tx) =>
    tx.execute<{ staff: boolean }>(sql`select app.is_staff() as staff`),
  );
  if (!staff) {
    throw new DomainError("STAFF_ONLY", "Only the store's staff can do that.");
  }
}

/** Asks the shop something for a member of staff, and explains what goes wrong. */
async function askShop<T>(
  storeId: string,
  ask: (
    shop: NonNullable<Awaited<ReturnType<typeof shopifyFor>>>,
  ) => Promise<T>,
): Promise<T> {
  const shop = await shopifyFor(storeId);
  if (!shop) {
    throw new DomainError(
      "SHOPIFY_NOT_CONNECTED",
      "This store isn't connected to Shopify.",
    );
  }
  try {
    return await ask(shop);
  } catch (error) {
    if (!(error instanceof ShopifyError)) throw error;
    console.error(error);
    throw new DomainError(
      "SHOPIFY_UNAVAILABLE",
      error.reason === "disconnected"
        ? "Shopify no longer lets this store in. The owner has to connect it again."
        : "Shopify didn't answer properly. Try again.",
    );
  }
}

/** The shop's variants that match, at most 50, for linking an event to one. */
export async function listVariantsForStaff(
  tenant: StoreTenant,
  query = "",
): Promise<ShopifyVariant[]> {
  await requireStaffOf(tenant);
  return askShop(tenant.storeId, (shop) => shop.listVariants(query));
}

/** A variant as the shop has it now, for staff. Null if it's gone from the shop. */
export async function getVariantForStaff(
  tenant: StoreTenant,
  variantId: string,
): Promise<ShopifyVariant | null> {
  await requireStaffOf(tenant);
  return askShop(tenant.storeId, (shop) => shop.getVariant(variantId));
}

/**
 * Sells an event's seats as this variant, or with null, as Doorlist's own price
 * again. Call `updateTag(tags.storeEvents(storeId))` afterwards.
 */
export async function linkEventVariant(
  tenant: StoreTenant,
  eventId: string,
  variantId: string | null,
): Promise<void> {
  await requireStaffOf(tenant);
  let link: {
    shopifyProductId: string | null;
    shopifyVariantId: string | null;
  } = { shopifyProductId: null, shopifyVariantId: null };
  if (variantId) {
    // Asked rather than taken from the form, so both ids are the shop's own.
    const variant = await askShop(tenant.storeId, (shop) =>
      shop.getVariant(variantId),
    );
    if (!variant) {
      throw new DomainError("NOT_FOUND", "The shop has no such variant.");
    }
    link = {
      shopifyProductId: variant.productId,
      shopifyVariantId: variant.variantId,
    };
  }
  const updated = await withTenant(tenant, (tx) =>
    tx
      .update(events)
      .set(link)
      .where(and(eq(events.storeId, tenant.storeId), eq(events.id, eventId)))
      .returning({ id: events.id }),
  );
  if (updated.length === 0) {
    throw new DomainError("NOT_FOUND", "That event doesn't exist.");
  }
}

export type ListPrice = { priceMinor: number; currency: string };

async function readListPrice(
  storeId: string,
  variantId: string,
): Promise<ListPrice | null> {
  "use cache";
  cacheLife("hours");
  cacheTag(tags.storePrices(storeId));
  const shop = await shopifyFor(storeId);
  const variant = await shop?.getVariant(variantId);
  return variant
    ? { priceMinor: variant.priceMinor, currency: variant.currency }
    : null;
}

/**
 * What a linked event's seat costs before discounts, to show customers. Cached,
 * so never charge or refund by it. Null if there's none to show: no connection,
 * no such variant, or Shopify isn't answering (which isn't cached).
 */
export async function getVariantPrice(
  storeId: string,
  variantId: string,
): Promise<ListPrice | null> {
  try {
    return await readListPrice(storeId, variantId);
  } catch (error) {
    console.error(error);
    return null;
  }
}
