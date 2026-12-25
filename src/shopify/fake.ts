import {
  type ShopifyClient,
  type ShopifyOrderState,
  type ShopifyVariant,
  setShopifyFactory,
} from "./client";

type Line = {
  bookingReference: string;
  variantId: string;
  quantity: number;
  date: string;
  /** For all of its seats, from when the draft order was made. */
  priceMinor: number;
  paidMinor: number;
  refundedMinor: number;
  refundedQuantity: number;
  lineItemId: string | null;
};

type DraftOrder = {
  draftOrderId: string;
  transactionId: string;
  invoiceUrl: string;
  orderId: string | null;
  cancelled: boolean;
  lines: Line[];
};

// Random, because tests share a database where these have to be unique.
const newId = (type: string) =>
  `gid://shopify/${type}/${crypto.getRandomValues(new Uint32Array(2)).join("")}`;

/**
 * A shop in memory, for tests and design mode. The methods above the line are what
 * the app uses. Those below are what a customer or merchant does in Shopify.
 */
export class FakeShopify implements ShopifyClient {
  readonly variants = new Map<string, ShopifyVariant>();
  /** By their id. Deleted ones are gone. */
  readonly draftOrders = new Map<string, DraftOrder>();
  /** By idempotency key: what each refund the app asked for was about. */
  readonly refunds = new Map<string, string>();
  /** Someone is paying for these, so they can't be deleted. */
  readonly atCheckout = new Set<string>();
  private readonly failures = new Map<keyof ShopifyClient, Error>();

  constructor(
    private readonly currency = "AUD",
    private readonly invoiceUrlFor = (draftOrderId: string) =>
      `https://fake.myshopify.com/invoices/${draftOrderId.split("/").pop()}`,
  ) {}

  async shopCurrency() {
    this.check("shopCurrency");
    return this.currency;
  }

  async listVariants(query = "") {
    this.check("listVariants");
    const wanted = query.trim().toLowerCase();
    return [...this.variants.values()]
      .filter(({ title }) => title.toLowerCase().includes(wanted))
      .map((variant) => ({ ...variant }));
  }

  async getVariant(variantId: string) {
    this.check("getVariant");
    const variant = this.variants.get(variantId);
    return variant ? { ...variant } : null;
  }

  async createDraftOrder({
    transactionId,
    lines,
  }: Parameters<ShopifyClient["createDraftOrder"]>[0]) {
    this.check("createDraftOrder");
    if (lines.length === 0) throw new Error("A draft order needs a line.");
    const draftOrderId = newId("DraftOrder");
    const invoiceUrl = this.invoiceUrlFor(draftOrderId);
    this.draftOrders.set(draftOrderId, {
      draftOrderId,
      transactionId,
      invoiceUrl,
      orderId: null,
      cancelled: false,
      lines: lines.map((line) => {
        const variant = this.variants.get(line.variantId);
        if (!variant) throw new Error(`There's no variant ${line.variantId}.`);
        if (line.quantity < 1) throw new Error("A line needs a quantity.");
        return {
          ...line,
          priceMinor: variant.priceMinor * line.quantity,
          paidMinor: 0,
          refundedMinor: 0,
          refundedQuantity: 0,
          lineItemId: null,
        };
      }),
    });
    return { draftOrderId, invoiceUrl };
  }

  async deleteDraftOrder(draftOrderId: string) {
    this.check("deleteDraftOrder");
    if (this.draftOrders.get(draftOrderId)?.orderId) return false;
    if (this.atCheckout.has(draftOrderId)) return false;
    // One that's already gone is as good as deleted.
    this.draftOrders.delete(draftOrderId);
    return true;
  }

  async getOrderState(draftOrderId: string): Promise<ShopifyOrderState | null> {
    this.check("getOrderState");
    const draft = this.draftOrders.get(draftOrderId);
    if (!draft) return null;
    const { orderId, cancelled, lines } = draft;
    const total = (key: "paidMinor" | "priceMinor") =>
      lines.reduce((sum, line) => sum + line[key], 0);
    return {
      draftOrderId,
      orderId,
      paid: orderId !== null,
      cancelled,
      lines: lines.map((line) => ({
        bookingReference: line.bookingReference,
        variantId: line.variantId,
        quantity: line.quantity,
        paidMinor: line.paidMinor,
        refundedMinor: line.refundedMinor,
        lineItemId: line.lineItemId,
      })),
      totalMinor: total(orderId ? "paidMinor" : "priceMinor"),
    };
  }

  async refundLine({
    orderId,
    lineItemId,
    quantity,
    idempotencyKey,
  }: Parameters<ShopifyClient["refundLine"]>[0]) {
    this.check("refundLine");
    const about = JSON.stringify({ orderId, lineItemId, quantity });
    const before = this.refunds.get(idempotencyKey);
    if (before === about) return;
    if (before) throw new Error("That key was used for another refund.");
    const line = [...this.draftOrders.values()]
      .find((draft) => draft.orderId === orderId)
      ?.lines.find((line) => line.lineItemId === lineItemId);
    if (!line) throw new Error(`Order ${orderId} has no line ${lineItemId}.`);
    const left = line.quantity - line.refundedQuantity;
    this.refundSeats(line, Math.min(quantity, left));
    this.refunds.set(idempotencyKey, about);
  }

  // ---------------------------------------------------------------------------
  // What happens in Shopify

  /** Adds a variant, or replaces the one with the same id. */
  setVariant({
    variantId = newId("ProductVariant"),
    productId = newId("Product"),
    title = "Ticket",
    priceMinor = 5000,
    currency = this.currency,
  }: Partial<ShopifyVariant> = {}): ShopifyVariant {
    const variant = { variantId, productId, title, priceMinor, currency };
    this.variants.set(variantId, variant);
    return { ...variant };
  }

  setPrice(variantId: string, priceMinor: number) {
    const variant = this.variants.get(variantId);
    if (!variant) throw new Error(`There's no variant ${variantId}.`);
    variant.priceMinor = priceMinor;
  }

  removeVariant(variantId: string) {
    this.variants.delete(variantId);
  }

  /** The customer completes the checkout, maybe with a discount code. */
  pay(draftOrderId: string, { discountPercent = 0 } = {}): { orderId: string } {
    const draft = this.find(draftOrderId);
    if (draft.orderId) throw new Error("That draft order is already paid.");
    draft.orderId = newId("Order");
    for (const line of draft.lines) {
      line.lineItemId = newId("LineItem");
      line.paidMinor = Math.round(
        line.priceMinor * (1 - discountPercent / 100),
      );
    }
    return { orderId: draft.orderId };
  }

  /** The merchant refunds the order, or only the line of one booking. */
  refund(draftOrderId: string, bookingReference?: string) {
    const draft = this.findPaid(draftOrderId);
    const lines = draft.lines.filter(
      (line) => !bookingReference || line.bookingReference === bookingReference,
    );
    if (lines.length === 0) throw new Error(`No line for ${bookingReference}.`);
    for (const line of lines) {
      const left = line.quantity - line.refundedQuantity;
      if (left > 0) this.refundSeats(line, left);
    }
  }

  /** The merchant cancels the order. Shopify asks them whether to refund it. */
  cancel(draftOrderId: string, { refund = true } = {}) {
    const draft = this.findPaid(draftOrderId);
    draft.cancelled = true;
    if (refund) this.refund(draftOrderId);
  }

  /** Makes a method throw until `recover` is called. */
  fail(method: keyof ShopifyClient, error = new Error("Shopify is down.")) {
    this.failures.set(method, error);
  }

  recover() {
    this.failures.clear();
  }

  private check(method: keyof ShopifyClient) {
    const error = this.failures.get(method);
    if (error) throw error;
  }

  private find(draftOrderId: string) {
    const draft = this.draftOrders.get(draftOrderId);
    if (!draft) throw new Error(`There's no draft order ${draftOrderId}.`);
    return draft;
  }

  private findPaid(draftOrderId: string) {
    const draft = this.find(draftOrderId);
    if (!draft.orderId) throw new Error("That draft order isn't paid yet.");
    return draft;
  }

  private refundSeats(line: Line, quantity: number) {
    const left = line.quantity - line.refundedQuantity;
    if (quantity < 1 || quantity > left) {
      throw new Error(`Can't refund ${quantity} of the ${left} that are left.`);
    }
    line.refundedQuantity += quantity;
    // Together exactly what was paid, also when it can't be divided evenly.
    line.refundedMinor = Math.round(
      (line.paidMinor * line.refundedQuantity) / line.quantity,
    );
  }
}

const shops = new Map<string, FakeShopify>();

/** The fake shop of a store. The same one every time, within this process. */
export function fakeShopify(storeId: string): FakeShopify {
  let shop = shops.get(storeId);
  if (!shop) {
    shop = new FakeShopify();
    shops.set(storeId, shop);
  }
  return shop;
}

/**
 * From now on, every connected store gets its fake shop. Tests in all files share
 * this, so they keep to the shops of their own stores.
 */
export function installFakeShopify() {
  setShopifyFactory(({ storeId }) => fakeShopify(storeId));
}
