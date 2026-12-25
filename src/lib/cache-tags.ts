// Tags are stored in plain text, so they only ever hold ids.
export const tags = {
  stores: "stores",
  storeEvents: (storeId: string) => `store:${storeId}:events`,
  // What the store's Shopify shop says its variants cost.
  storePrices: (storeId: string) => `store:${storeId}:prices`,
};
