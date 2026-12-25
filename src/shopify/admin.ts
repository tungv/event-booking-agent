/**
 * The real shop, over the GraphQL Admin API. Fields are those of the version
 * below: https://shopify.dev/docs/api/admin-graphql/2026-10
 */
import { toMinor } from "@/lib/format";
import type {
  ShopifyClient,
  ShopifyOrderState,
  ShopifyVariant,
} from "./client";
import { isShopDomain, shopifyScopes } from "./config";
import { ShopifyError } from "./errors";
import { wait } from "./tokens";

export const apiVersion = "2026-10";

/** Doorlist books at most 52 dates at once, so a draft order has no more lines. */
const mostLines = 60;

type Money = { amount: string; currencyCode: string };
type MoneySet = { shopMoney: Money };
type Attribute = { key: string; value: string | null };
type UserError = { field: string[] | null; message: string };

type VariantNode = {
  id: string;
  title: string;
  price: string;
  product: { id: string; title: string; status: string };
};

type DraftOrderNode = {
  id: string;
  status: string;
  order: { id: string } | null;
  totalPriceSet: MoneySet;
  lineItems: {
    nodes: {
      quantity: number;
      variant: { id: string } | null;
      customAttributes: Attribute[];
    }[];
  };
};

type OrderNode = {
  id: string;
  cancelledAt: string | null;
  displayFinancialStatus: string | null;
  taxesIncluded: boolean;
  totalPriceSet: MoneySet;
  totalRefundedSet: MoneySet;
  lineItems: {
    nodes: {
      id: string;
      quantity: number;
      currentQuantity: number;
      variant: { id: string } | null;
      customAttributes: Attribute[];
      originalTotalSet: MoneySet;
      discountAllocations: { allocatedAmountSet: MoneySet }[];
      taxLines: { priceSet: MoneySet }[];
    }[];
  };
};

const money = "shopMoney { amount currencyCode }";
const variantFields = "id title price product { id title status }";

const minor = ({ shopMoney }: MoneySet) =>
  toMinor(Number(shopMoney.amount), shopMoney.currencyCode);

const attribute = (attributes: Attribute[], key: string) =>
  attributes.find((each) => each.key === key)?.value ?? null;

function toVariant(node: VariantNode, currency: string): ShopifyVariant {
  return {
    variantId: node.id,
    productId: node.product.id,
    // What Shopify calls the only variant of a product that has no options.
    title:
      node.title === "Default Title"
        ? node.product.title
        : `${node.product.title} – ${node.title}`,
    priceMinor: toMinor(Number(node.price), currency),
    currency,
  };
}

function refuse(errors: UserError[]) {
  if (errors.length > 0) {
    throw new ShopifyError(
      `Shopify said no: ${errors.map((error) => error.message).join(" ")}`,
      "refused",
    );
  }
}

/** How long to leave it after being throttled, in ms. */
function pause(response: Response, body: GraphqlBody | null): number {
  const header = response.headers.get("retry-after");
  const cost = body?.extensions?.cost;
  const seconds = header
    ? Number(header)
    : cost
      ? (cost.requestedQueryCost - cost.throttleStatus.currentlyAvailable) /
        cost.throttleStatus.restoreRate
      : 1;
  return Math.min(Math.max(seconds || 0, 0), 5) * 1000;
}

type GraphqlBody = {
  data?: unknown;
  errors?: { message: string; extensions?: { code?: string } }[] | string;
  extensions?: {
    cost?: {
      requestedQueryCost: number;
      throttleStatus: { currentlyAvailable: number; restoreRate: number };
    };
  };
};

export class ShopifyAdmin implements ShopifyClient {
  /**
   * `token` gives a token that works, and another one when it's given the one
   * that Shopify just rejected.
   */
  constructor(
    private readonly shopDomain: string,
    private readonly token: (rejected?: string) => Promise<string>,
  ) {
    if (!isShopDomain(shopDomain)) {
      throw new ShopifyError("That isn't a shop's address.", "refused");
    }
  }

  private async request<T>(
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    let token = await this.token();
    let renewed = false;
    for (let attempt = 1; ; ) {
      const response = await fetch(
        `https://${this.shopDomain}/admin/api/${apiVersion}/graphql.json`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Shopify-Access-Token": token,
          },
          body: JSON.stringify({ query, variables }),
          signal: AbortSignal.timeout(15_000),
        },
      ).catch(() => {
        // Not sent again: a mutation may have arrived.
        throw new ShopifyError("Shopify didn't answer.", "unavailable");
      });
      if (response.status === 401 && !renewed) {
        renewed = true;
        token = await this.token(token);
        continue;
      }
      const body: GraphqlBody | null = await response.json().catch(() => null);
      const errors = Array.isArray(body?.errors) ? body.errors : [];
      // Either way, nothing was done.
      const throttled =
        response.status === 429 ||
        errors.some((error) => error.extensions?.code === "THROTTLED");
      if (throttled && attempt < 3) {
        attempt++;
        await wait(pause(response, body));
        continue;
      }
      if (!response.ok || !body?.data || body.errors) {
        const reason = errors.map((error) => error.message).join(" ");
        throw new ShopifyError(
          `Shopify answered with an error (${response.status}). ${reason}`.trim(),
          response.status === 401 ? "disconnected" : "unavailable",
        );
      }
      return body.data as T;
    }
  }

  /** Those of the scopes we ask for that are missing from what was granted. */
  static missingScopes(granted: string): string[] {
    const have = new Set(granted.split(",").map((scope) => scope.trim()));
    return shopifyScopes.filter(
      (scope) =>
        !have.has(scope) && !have.has(scope.replace(/^read_/, "write_")),
    );
  }

  async shopCurrency() {
    const { shop } = await this.request<{ shop: { currencyCode: string } }>(
      "query ShopCurrency { shop { currencyCode } }",
    );
    return shop.currencyCode;
  }

  async listVariants(query = "") {
    // Punctuation would be read as Shopify's search syntax.
    const words = query.replace(/[:()"'\\*]/g, " ").trim();
    const data = await this.request<{
      shop: { currencyCode: string };
      productVariants: { nodes: VariantNode[] };
    }>(
      `query Variants($query: String) {
        shop { currencyCode }
        productVariants(first: 50, query: $query) { nodes { ${variantFields} } }
      }`,
      { query: words || null },
    );
    return data.productVariants.nodes
      .filter((node) => node.product.status !== "ARCHIVED")
      .map((node) => toVariant(node, data.shop.currencyCode));
  }

  async getVariant(variantId: string) {
    const data = await this.request<{
      shop: { currencyCode: string };
      productVariant: VariantNode | null;
    }>(
      `query Variant($id: ID!) {
        shop { currencyCode }
        productVariant(id: $id) { ${variantFields} }
      }`,
      { id: variantId },
    );
    return data.productVariant
      ? toVariant(data.productVariant, data.shop.currencyCode)
      : null;
  }

  async createDraftOrder({
    transactionId,
    lines,
  }: Parameters<ShopifyClient["createDraftOrder"]>[0]) {
    const { draftOrderCreate } = await this.request<{
      draftOrderCreate: {
        draftOrder: { id: string; invoiceUrl: string | null } | null;
        userErrors: UserError[];
      };
    }>(
      `mutation CreateDraftOrder($input: DraftOrderInput!) {
        draftOrderCreate(input: $input) {
          draftOrder { id invoiceUrl }
          userErrors { field message }
        }
      }`,
      {
        input: {
          // No prices: Shopify owns them, and the discounts.
          lineItems: lines.map((line) => ({
            variantId: line.variantId,
            quantity: line.quantity,
            // Names that start with "_" are hidden at checkout.
            customAttributes: [
              { key: "_doorlist_payment", value: transactionId },
              { key: "_doorlist_booking", value: line.bookingReference },
              { key: "Date", value: line.date },
            ],
          })),
          customAttributes: [{ key: "doorlist_payment", value: transactionId }],
          acceptAutomaticDiscounts: true,
          allowDiscountCodesInCheckout: true,
        },
      },
    );
    refuse(draftOrderCreate.userErrors);
    const { draftOrder } = draftOrderCreate;
    if (!draftOrder?.invoiceUrl) {
      throw new ShopifyError("Shopify made no checkout.", "unavailable");
    }
    return {
      draftOrderId: draftOrder.id,
      invoiceUrl: draftOrder.invoiceUrl,
    };
  }

  private async draftOrderStatus(id: string) {
    const { draftOrder } = await this.request<{
      draftOrder: { status: string; order: { id: string } | null } | null;
    }>(
      `query DraftOrderStatus($id: ID!) {
        draftOrder(id: $id) { status order { id } }
      }`,
      { id },
    );
    if (!draftOrder) return "gone";
    return draftOrder.order || draftOrder.status === "COMPLETED"
      ? "completed"
      : "open";
  }

  async deleteDraftOrder(draftOrderId: string) {
    // Asked first: deleting a completed one would lose which order it became.
    const status = await this.draftOrderStatus(draftOrderId);
    if (status !== "open") return status === "gone";
    const { draftOrderDelete } = await this.request<{
      draftOrderDelete: { userErrors: UserError[] };
    }>(
      `mutation DeleteDraftOrder($input: DraftOrderDeleteInput!) {
        draftOrderDelete(input: $input) {
          deletedId
          userErrors { field message }
        }
      }`,
      { input: { id: draftOrderId } },
    );
    if (draftOrderDelete.userErrors.length === 0) return true;
    // It may have been paid or deleted just now.
    const now = await this.draftOrderStatus(draftOrderId);
    if (now !== "open") return now === "gone";
    // Such as a checkout being in progress.
    const reasons = draftOrderDelete.userErrors.map(({ message }) => message);
    console.warn(`Shopify kept ${draftOrderId}: ${reasons.join(" ")}`);
    return false;
  }

  async getOrderState(draftOrderId: string): Promise<ShopifyOrderState | null> {
    const { draftOrder } = await this.request<{
      draftOrder: DraftOrderNode | null;
    }>(
      `query DraftOrderState($id: ID!) {
        draftOrder(id: $id) {
          id
          status
          order { id }
          totalPriceSet { ${money} }
          lineItems(first: ${mostLines}) {
            nodes { quantity variant { id } customAttributes { key value } }
          }
        }
      }`,
      { id: draftOrderId },
    );
    if (!draftOrder) return null;

    // An order that's older than the app may read. Not the same as unpaid.
    const hidden = () =>
      new ShopifyError("Shopify hides that order.", "hidden");
    let order: OrderNode | null = null;
    if (!draftOrder.order && draftOrder.status === "COMPLETED") throw hidden();
    if (draftOrder.order) {
      ({ order } = await this.request<{ order: OrderNode | null }>(
        `query OrderState($id: ID!) {
          order(id: $id) {
            id
            cancelledAt
            displayFinancialStatus
            taxesIncluded
            totalPriceSet { ${money} }
            totalRefundedSet { ${money} }
            lineItems(first: ${mostLines}) {
              nodes {
                id
                quantity
                currentQuantity
                variant { id }
                customAttributes { key value }
                originalTotalSet { ${money} }
                discountAllocations { allocatedAmountSet { ${money} } }
                taxLines { priceSet { ${money} } }
              }
            }
          }
        }`,
        { id: draftOrder.order.id },
      ));
      if (!order) throw hidden();
    }

    const status = order?.displayFinancialStatus ?? "";
    const paid = ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(status);
    const cancelled = Boolean(order?.cancelledAt);
    if (!order || !paid) {
      return {
        draftOrderId,
        orderId: null,
        paid: false,
        cancelled,
        lines: draftOrder.lineItems.nodes.flatMap((line) => {
          const bookingReference = attribute(
            line.customAttributes,
            "_doorlist_booking",
          );
          return bookingReference
            ? {
                bookingReference,
                variantId: line.variant?.id ?? "",
                quantity: line.quantity,
                paidMinor: 0,
                refundedMinor: 0,
                lineItemId: null,
              }
            : [];
        }),
        totalMinor: minor(draftOrder.totalPriceSet),
      };
    }

    const lines = order.lineItems.nodes.flatMap((line) => {
      const bookingReference = attribute(
        line.customAttributes,
        "_doorlist_booking",
      );
      if (!bookingReference) return [];
      const sum = (sets: MoneySet[]) =>
        sets.reduce((total, set) => total + minor(set), 0);
      const paidMinor = Math.max(
        0,
        minor(line.originalTotalSet) -
          sum(line.discountAllocations.map((d) => d.allocatedAmountSet)) +
          (order.taxesIncluded
            ? 0
            : sum(line.taxLines.map((tax) => tax.priceSet))),
      );
      // Units are also taken off without money going back, so both count.
      const refundedMinor =
        status === "REFUNDED"
          ? paidMinor
          : status === "PARTIALLY_REFUNDED" && line.quantity > 0
            ? Math.round(
                (paidMinor * (line.quantity - line.currentQuantity)) /
                  line.quantity,
              )
            : 0;
      return {
        bookingReference,
        variantId: line.variant?.id ?? "",
        quantity: line.quantity,
        paidMinor,
        refundedMinor,
        lineItemId: line.id,
      };
    });
    if (cancelled && status !== "REFUNDED") {
      // Cancelling takes all units off, however little of the money goes back.
      const taken = lines.reduce((sum, line) => sum + line.refundedMinor, 0);
      const back = minor(order.totalRefundedSet);
      for (const line of lines) {
        if (back < taken) {
          line.refundedMinor = Math.floor((line.refundedMinor * back) / taken);
        }
      }
    }
    return {
      draftOrderId,
      orderId: order.id,
      paid,
      cancelled,
      lines,
      totalMinor: minor(order.totalPriceSet),
    };
  }

  async refundLine({
    orderId,
    lineItemId,
    quantity,
    idempotencyKey,
  }: Parameters<ShopifyClient["refundLine"]>[0]) {
    // Also written on the refund. Shopify forgets idempotency keys after a while,
    // and what it suggests has changed once the refund is made.
    const note = `Doorlist refund ${idempotencyKey}`;
    const { order } = await this.request<{
      order: {
        currencyCode: string;
        presentmentCurrencyCode: string;
        refunds: { note: string | null }[];
        lineItems: { nodes: { id: string; refundableQuantity: number }[] };
      } | null;
    }>(
      `query Refundable($id: ID!) {
        order(id: $id) {
          currencyCode
          presentmentCurrencyCode
          refunds { note }
          lineItems(first: ${mostLines}) { nodes { id refundableQuantity } }
        }
      }`,
      { id: orderId },
    );
    if (!order) throw new ShopifyError("Shopify hides that order.", "hidden");
    if (order.refunds.some((refund) => refund.note === note)) return;
    const line = order.lineItems.nodes.find((each) => each.id === lineItemId);
    if (!line || line.refundableQuantity < 1) {
      throw new ShopifyError(
        "That's already been refunded in Shopify.",
        "refused",
      );
    }

    const refundLineItems = [
      { lineItemId, quantity: Math.min(quantity, line.refundableQuantity) },
    ];
    type Presentment = { presentmentMoney: Money };
    const suggested = await this.request<{
      order: {
        suggestedRefund: {
          amountSet: Presentment;
          suggestedTransactions: {
            gateway: string | null;
            parentTransaction: { id: string } | null;
            amountSet: Presentment;
          }[];
        } | null;
      } | null;
    }>(
      `query SuggestedRefund($id: ID!, $lines: [RefundLineItemInput!]) {
        order(id: $id) {
          suggestedRefund(refundLineItems: $lines) {
            amountSet { presentmentMoney { amount currencyCode } }
            suggestedTransactions {
              gateway
              parentTransaction { id }
              amountSet { presentmentMoney { amount currencyCode } }
            }
          }
        }
      }`,
      { id: orderId, lines: refundLineItems },
    );
    const refund = suggested.order?.suggestedRefund;
    if (!refund) {
      throw new ShopifyError("Shopify suggests no refund.", "unavailable");
    }
    const transactions = refund.suggestedTransactions
      .filter((each) => Number(each.amountSet.presentmentMoney.amount) > 0)
      .map((each) => ({
        orderId,
        parentId: each.parentTransaction?.id,
        gateway: each.gateway,
        kind: "REFUND",
        amount: each.amountSet.presentmentMoney.amount,
      }));
    // Recording it without sending money back would call it refunded.
    if (
      transactions.length === 0 &&
      Number(refund.amountSet.presentmentMoney.amount) > 0
    ) {
      throw new ShopifyError(
        "Shopify can't send that money back. Refund it in the Shopify admin.",
        "refused",
      );
    }

    const { refundCreate } = await this.request<{
      refundCreate: { userErrors: UserError[] };
    }>(
      `mutation Refund($input: RefundInput!, $key: String!) {
        refundCreate(input: $input) @idempotent(key: $key) {
          refund { id }
          userErrors { field message }
        }
      }`,
      {
        input: {
          orderId,
          note,
          refundLineItems,
          transactions,
          ...(order.presentmentCurrencyCode !== order.currencyCode && {
            currency: order.presentmentCurrencyCode,
          }),
        },
        key: idempotencyKey,
      },
    );
    refuse(refundCreate.userErrors);
  }

  /** Asks Shopify to send these to `uri`. Asking again changes nothing. */
  async subscribeWebhooks(uri: string) {
    for (const topic of webhookTopics) {
      const { webhookSubscriptionCreate } = await this.request<{
        webhookSubscriptionCreate: { userErrors: UserError[] };
      }>(
        `mutation Subscribe(
          $topic: WebhookSubscriptionTopic!
          $webhookSubscription: WebhookSubscriptionInput!
        ) {
          webhookSubscriptionCreate(
            topic: $topic
            webhookSubscription: $webhookSubscription
          ) {
            userErrors { field message }
          }
        }`,
        { topic, webhookSubscription: { uri } },
      );
      refuse(
        webhookSubscriptionCreate.userErrors.filter(
          (error) => !/already been taken/i.test(error.message),
        ),
      );
    }
  }
}

export const webhookTopics = [
  "ORDERS_PAID",
  "REFUNDS_CREATE",
  "ORDERS_CANCELLED",
  "APP_UNINSTALLED",
  "PRODUCTS_UPDATE",
];
