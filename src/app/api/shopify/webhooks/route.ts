import { and, eq, inArray } from "drizzle-orm";
import { revalidateTag } from "next/cache";
import { z } from "zod";
import { syncPayment } from "@/data/payments";
import { withPayments } from "@/db/client";
import { payments, shopifyConnections } from "@/db/schema";
import { tags } from "@/lib/cache-tags";
import { endIfRemoved } from "@/shopify/connect";
import { ShopifyError } from "@/shopify/errors";
import { verifyWebhook } from "@/shopify/hmac";

export const maxDuration = 60;

// Only what says which payment it's about. Amounts and statuses are never read.
const order = z.object({
  id: z.union([z.int(), z.string()]).nullish(),
  admin_graphql_api_id: z.string().nullish(),
  note_attributes: z
    .array(z.object({ name: z.string(), value: z.unknown() }))
    .nullish(),
});
const refund = z.object({ order_id: z.union([z.int(), z.string()]) });

/** As payments store it. Webhooks give the number on its own. */
const orderGid = (id: number | string) =>
  String(id).startsWith("gid://") ? String(id) : `gid://shopify/Order/${id}`;

/** How to find the payment that a webhook is about, if it could be about one. */
function paymentAbout(topic: string, payload: unknown) {
  if (topic === "refunds/create") {
    const { order_id } = refund.parse(payload);
    return eq(payments.shopifyOrderId, orderGid(order_id));
  }
  const { id, admin_graphql_api_id, note_attributes } = order.parse(payload);
  // The draft order's custom attributes end up here.
  const attribute = z
    .uuid()
    .safeParse(
      note_attributes?.find(({ name }) => name === "doorlist_payment")?.value,
    );
  if (attribute.success) return eq(payments.id, attribute.data);
  const orderId = admin_graphql_api_id ?? id;
  return orderId ? eq(payments.shopifyOrderId, orderGid(orderId)) : null;
}

/**
 * Deliveries can come twice and out of order. That needs no table of what was seen:
 * the payload only says what to look at, `syncPayment` asks Shopify how it is now,
 * and the rest here does the same thing however often it's done.
 */
async function handle(topic: string, shopDomain: string, body: string) {
  const connections = await withPayments(null, (tx) =>
    tx
      .select({ storeId: shopifyConnections.storeId })
      .from(shopifyConnections)
      .where(eq(shopifyConnections.shopDomain, shopDomain)),
  );
  // More than one if a store that was disconnected had this shop before.
  const storeIds = connections.map(({ storeId }) => storeId);
  if (storeIds.length === 0) return;

  switch (topic) {
    case "orders/paid":
    case "orders/cancelled":
    case "refunds/create": {
      const about = paymentAbout(topic, JSON.parse(body));
      if (!about) return;
      const found = await withPayments(null, (tx) =>
        tx
          .select({ id: payments.id, storeId: payments.storeId })
          .from(payments)
          .where(and(inArray(payments.storeId, storeIds), about)),
      );
      // Seat counts aren't cached, so nothing has to be revalidated after this.
      for (const { storeId, id } of found) await syncPayment(storeId, id);
      return;
    }
    case "products/update":
      for (const storeId of storeIds) {
        revalidateTag(tags.storePrices(storeId), { expire: 0 });
      }
      return;
    case "app/uninstalled":
      for (const storeId of storeIds) {
        await endIfRemoved(storeId);
        // So that the shop's prices aren't shown any longer.
        revalidateTag(tags.storePrices(storeId), { expire: 0 });
      }
  }
}

/** Shopify calls this about the topics in `webhookTopics`. */
export async function POST(request: Request) {
  // As it arrived: the signature is over these bytes.
  const body = new Uint8Array(await request.arrayBuffer());
  if (!process.env.SHOPIFY_CLIENT_SECRET) {
    console.error(
      "SHOPIFY_CLIENT_SECRET is not set, so webhooks can't be checked.",
    );
    return Response.json({ error: "Not set up." }, { status: 500 });
  }
  if (!verifyWebhook(body, request.headers.get("x-shopify-hmac-sha256"))) {
    return Response.json({ error: "No access." }, { status: 401 });
  }
  const topic = request.headers.get("x-shopify-topic") ?? "";
  const shopDomain = request.headers.get("x-shopify-shop-domain") ?? "";
  try {
    await handle(topic, shopDomain, new TextDecoder().decode(body));
  } catch (error) {
    console.error(`Webhook ${topic} from ${shopDomain} failed.`, error);
    // Hearing it again wouldn't help, and Shopify ends a subscription that keeps
    // failing. The daily job tries again to refund what was paid too late.
    if (error instanceof ShopifyError && error.reason !== "unavailable") {
      return Response.json({});
    }
    // Shopify sends it again later.
    return Response.json({ error: "Try again." }, { status: 500 });
  }
  // Also for what there's nothing to do about, or Shopify would keep sending it.
  return Response.json({});
}
