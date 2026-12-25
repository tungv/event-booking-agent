/** The credentials of the app that a store's owner made for their shop. */
export type AppCredentials = { clientId: string; clientSecret: string };

/** Has to be listed among the app's redirect URLs in Shopify. */
export const callbackPath = "/api/shopify/callback";

/** Writing includes reading, so there's no need to ask for both. */
export const shopifyScopes = [
  "write_draft_orders",
  "read_orders",
  "write_orders",
  "read_products",
];

// Anchored at both ends: tokens and secrets are sent to what passes.
const domain = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

export function isShopDomain(value: string): boolean {
  return domain.test(value);
}

/**
 * What an owner typed, as a shop's domain: "Lantern", "lantern.myshopify.com" or
 * its address. Null if it can't be one.
 */
export function toShopDomain(input: string): string | null {
  const host = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  const full = host.includes(".") ? host : `${host}.myshopify.com`;
  return isShopDomain(full) ? full : null;
}
