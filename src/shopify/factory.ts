/** In a file of its own, so design mode can put the fake shop in its place. */
import { ShopifyAdmin } from "./admin";
import type { ShopifyFactory } from "./client";
import { accessToken } from "./tokens";

export const shopifyFactory: ShopifyFactory = ({ storeId, shopDomain }) =>
  new ShopifyAdmin(shopDomain, (rejected) =>
    accessToken(storeId, shopDomain, rejected),
  );
