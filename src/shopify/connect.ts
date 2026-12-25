/** A store's connection to its shop, from Shopify approving the app to its end. */
import "server-only";
import { eq } from "drizzle-orm";
import { saveConnection, shopInUse } from "@/data/shopify";
import { type Tenant, withPayments } from "@/db/client";
import { DomainError } from "@/db/errors";
import { shopifyTokens } from "@/db/schema";
import { ShopifyAdmin } from "./admin";
import { shopifyFor } from "./client";
import type { AppCredentials } from "./config";
import { ShopifyError } from "./errors";
import { exchangeCode } from "./oauth";
import { markDisconnected } from "./tokens";

export type ConnectOutcome =
  | { problem: "currency"; shopCurrency: string }
  | { problem: "taken" | "scopes" | "busy" | "failed" }
  | { problem: null; webhooks: boolean };

/**
 * For an owner of the store, which the database checks when it's saved. `code` is
 * from a callback that `readCallback` has checked with this `app`.
 */
export async function connectShop(
  tenant: Tenant & { storeId: string },
  store: { currency: string },
  {
    shopDomain,
    app,
    code,
    origin,
  }: {
    shopDomain: string;
    app: AppCredentials;
    code: string;
    origin: string;
  },
): Promise<ConnectOutcome> {
  try {
    // Two stores with the same app would keep ending each other's tokens, and one
    // of them would let go of checkouts and events that are the other's.
    if (await shopInUse(tenant.storeId, shopDomain)) {
      return { problem: "taken" };
    }
    const { scope, ...tokens } = await exchangeCode(shopDomain, app, code);
    if (ShopifyAdmin.missingScopes(scope).length > 0) {
      return { problem: "scopes" };
    }
    const shop = new ShopifyAdmin(shopDomain, async () => tokens.accessToken);
    const shopCurrency = await shop.shopCurrency();
    if (shopCurrency !== store.currency) {
      return { problem: "currency", shopCurrency };
    }
    await saveConnection(tenant, { shopDomain, app, scopes: scope, tokens });
    try {
      await shop.subscribeWebhooks(`${origin}/api/shopify/webhooks`);
    } catch (error) {
      // Payments are still found out about, only later.
      console.error("Couldn't subscribe to the shop's webhooks.", error);
      return { problem: null, webhooks: false };
    }
    return { problem: null, webhooks: true };
  } catch (error) {
    if (
      error instanceof DomainError &&
      ["CHECKOUT_OPEN", "CHECKOUT_UNAVAILABLE"].includes(error.code)
    ) {
      return { problem: "busy" };
    }
    if (!(error instanceof ShopifyError)) throw error;
    console.error(error);
    return { problem: "failed" };
  }
}

/**
 * When Shopify says that the app was removed. That can be old news by the time it
 * arrives, so this first tries whether it still lets us in: the owner may have
 * connected the shop again. Returns whether the connection ended.
 */
export async function endIfRemoved(storeId: string): Promise<boolean> {
  const [tokens] = await withPayments(storeId, (tx) =>
    tx
      .select({ refreshToken: shopifyTokens.refreshToken })
      .from(shopifyTokens)
      .where(eq(shopifyTokens.storeId, storeId)),
  );
  const client = await shopifyFor(storeId);
  if (!tokens || !client) return false;
  try {
    await client.shopCurrency();
    return false;
  } catch (error) {
    if (!(error instanceof ShopifyError) || error.reason === "unavailable") {
      throw error;
    }
  }
  await markDisconnected(storeId, tokens.refreshToken);
  return true;
}
