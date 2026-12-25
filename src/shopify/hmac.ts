import { createHmac, timingSafeEqual } from "node:crypto";

/** HMAC-SHA256 with the app's client secret. */
export function sign(
  secret: string,
  data: string | Uint8Array,
  encoding: "base64" | "base64url" | "hex",
): string {
  return createHmac("sha256", secret).update(data).digest(encoding);
}

/** Takes as long for a near miss as for a wild one. */
export function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Whether Shopify sent this webhook. Give it the body as it arrived, before
 * parsing it, and the `X-Shopify-Hmac-Sha256` header. False when the secret
 * isn't set, so check that first to answer 500 rather than 401.
 */
export function verifyWebhook(
  rawBody: string | Uint8Array,
  hmacHeader: string | null,
): boolean {
  const secret = process.env.SHOPIFY_CLIENT_SECRET;
  if (!secret || !hmacHeader) return false;
  return sameText(sign(secret, rawBody, "base64"), hmacHeader);
}

/** Whether Shopify made this query string, as it does for the OAuth callback. */
export function verifyQuery(params: URLSearchParams, secret: string): boolean {
  const hmac = params.get("hmac");
  if (!hmac) return false;
  const rest = [...params]
    .filter(([key]) => key !== "hmac" && key !== "signature")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return sameText(
    sign(secret, new URLSearchParams(rest).toString(), "hex"),
    hmac,
  );
}
