/** In a file of its own, so design mode can put a stand-in in its place. */
import { ShopifyAdmin } from "./admin";
import type { ShopifyFactory } from "./client";
import { accessToken } from "./tokens";

/** Where the owner of a shop approves an app. */
export const approvalAddress = (shopDomain: string) =>
  `https://${shopDomain}/admin/oauth/authorize`;

export const shopifyFactory: ShopifyFactory = ({ storeId, shopDomain }) =>
  new ShopifyAdmin(shopDomain, (rejected) =>
    accessToken(storeId, shopDomain, rejected),
  );
