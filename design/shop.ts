/**
 * The Shopify shops of design mode. The data says what's in each one, and the app
 * makes a fake shop from that.
 */
import { FakeShopify } from "../src/shopify/fake";

export type DraftOrder =
  FakeShopify["draftOrders"] extends Map<string, infer D> ? D : never;

export type ShopState = {
  currency: string;
  variants: Parameters<FakeShopify["setVariant"]>[0][];
  drafts: DraftOrder[];
};

/** Where a draft order is paid: a page of the design server. */
export const checkoutAddress = (server: string) => (draftOrderId: string) =>
  `${server}/checkout/${draftOrderId.split("/").pop()}`;

export function openShop(
  { currency, variants, drafts }: ShopState,
  invoiceUrlFor: (draftOrderId: string) => string,
): FakeShopify {
  const shop = new FakeShopify(currency, invoiceUrlFor);
  for (const variant of variants) shop.setVariant(variant);
  for (const draft of drafts) {
    shop.draftOrders.set(draft.draftOrderId, structuredClone(draft));
  }
  return shop;
}
