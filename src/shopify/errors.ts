/**
 * Something Shopify didn't do. "disconnected" means it no longer lets us in, so
 * an owner has to connect again. "refused" means it understood and said no.
 * "hidden" is an order the app may not read, such as one older than 60 days.
 * Asking again only helps when it's "unavailable".
 */
export class ShopifyError extends Error {
  constructor(
    message: string,
    readonly reason: "disconnected" | "refused" | "hidden" | "unavailable",
  ) {
    super(message);
    this.name = "ShopifyError";
  }
}
