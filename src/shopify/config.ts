/** The app's credentials, or null where Shopify isn't set up. */
export function shopifyCredentials() {
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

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
