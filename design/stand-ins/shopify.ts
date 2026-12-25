/** A shop in memory for every connected store, so no request goes to Shopify. */
import type { ShopifyFactory } from "../../src/shopify/client";
import type { FakeShopify } from "../../src/shopify/fake";
import { checkoutAddress, openShop, type ShopState } from "../shop";

// On globalThis, because `next dev` can load this file more than once, and they
// all have to see the same draft orders.
const held = globalThis as typeof globalThis & {
  designShops?: Map<string, { loaded: number; shop: FakeShopify }>;
};
held.designShops ??= new Map();
const shops = held.designShops;

/** It starts over when design/current.json is saved, like the database. */
export const shopifyFactory: ShopifyFactory = async ({ storeId }) => {
  const server = process.env.DESIGN_SERVER as string;
  const response = await fetch(`${server}/shop/${storeId}`);
  const { loaded, ...state } = (await response.json()) as ShopState & {
    loaded: number;
  };
  let found = shops.get(storeId);
  if (found?.loaded !== loaded) {
    const shop = openShop(state, checkoutAddress(server));
    found = { loaded, shop };
    shops.set(storeId, found);
  }
  return found.shop;
};

/** The page that says that nothing can be approved here. */
export const approvalAddress = () => `${process.env.DESIGN_SERVER}/approval`;
