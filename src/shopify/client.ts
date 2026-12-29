import { and, eq } from "drizzle-orm";
import { withPayments } from "@/db/client";
import { shopifyConnections } from "@/db/schema";
import { shopifyFactory } from "@/shopify/factory";

/** All ids are Shopify's global ones, like "gid://shopify/ProductVariant/1". */
export type ShopifyVariant = {
  variantId: string;
  productId: string;
  title: string;
  priceMinor: number;
  currency: string;
};

/** What became of a draft order. */
export type ShopifyOrderState = {
  draftOrderId: string;
  /** Null until the draft order was paid for. */
  orderId: string | null;
  paid: boolean;
  cancelled: boolean;
  lines: {
    bookingReference: string;
    /** Empty once the variant was deleted from the shop. */
    variantId: string;
    quantity: number;
    paidMinor: number;
    refundedMinor: number;
    lineItemId: string | null;
  }[];
  totalMinor: number;
};

/** Everything Doorlist asks of one shop. */
export interface ShopifyClient {
  shopCurrency(): Promise<string>;
  listVariants(query?: string): Promise<ShopifyVariant[]>;
  getVariant(variantId: string): Promise<ShopifyVariant | null>;
  createDraftOrder(input: {
    transactionId: string;
    lines: {
      variantId: string;
      quantity: number;
      bookingReference: string;
      date: string;
    }[];
  }): Promise<{ draftOrderId: string; invoiceUrl: string }>;
  /**
   * False if it's still there: it was paid for, or Shopify won't delete it, such as
   * when someone is at its checkout. It can then still be paid.
   */
  deleteDraftOrder(draftOrderId: string): Promise<boolean>;
  /** Null if there's no such draft order, for example because it was deleted. */
  getOrderState(draftOrderId: string): Promise<ShopifyOrderState | null>;
  /** Gives back `quantity` seats, or what's left if the merchant refunded some. */
  refundLine(input: {
    orderId: string;
    lineItemId: string;
    quantity: number;
    idempotencyKey: string;
  }): Promise<void>;
}

/** Makes the client for a store that's connected to this shop. */
export type ShopifyFactory = (connection: {
  storeId: string;
  shopDomain: string;
}) => ShopifyClient | Promise<ShopifyClient>;

// Made when first used, because factory.ts imports from here too.
let factory: ShopifyFactory = (connection) => shopifyFactory(connection);

/** Tests and design mode use a fake one: see fake.ts. */
export function setShopifyFactory(next: ShopifyFactory) {
  factory = next;
}

/**
 * Null when the store isn't connected, or Shopify no longer lets us in.
 *
 * It works for whoever calls it, so first find out with `withTenant` that they may
 * do this. The tokens are read with `withPayments` and stay on the server.
 *
 * Never call it, or the client it returns, inside a transaction: it opens one of
 * its own, and Shopify can take seconds to answer.
 */
export async function shopifyFor(
  storeId: string,
  expectedShop?: string,
): Promise<ShopifyClient | null> {
  const [connection] = await withPayments(storeId, (tx) =>
    tx
      .select({
        storeId: shopifyConnections.storeId,
        shopDomain: shopifyConnections.shopDomain,
      })
      .from(shopifyConnections)
      .where(
        and(
          eq(shopifyConnections.storeId, storeId),
          eq(shopifyConnections.status, "active"),
        ),
      ),
  );
  if (expectedShop && connection?.shopDomain !== expectedShop) return null;
  return connection ? factory(connection) : null;
}
