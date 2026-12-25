/**
 * Connecting a shop: the authorization code grant, for an app that isn't embedded.
 * Who may do it is for the routes and the database to decide.
 */
import { z } from "zod";
import { isShopDomain, shopifyCredentials, shopifyScopes } from "./config";
import { sameText, sign, verifyQuery } from "./hmac";
import { requestTokens } from "./tokens";

/** What the `state` sent to Shopify binds together. */
export type InstallState = {
  storeId: string;
  slug: string;
  userId: string;
  shopDomain: string;
};

const stateSchema = z.object({
  storeId: z.string(),
  slug: z.string(),
  userId: z.string(),
  shopDomain: z.string(),
  expiresAt: z.number(),
  nonce: z.string(),
});

const lifetime = 10 * 60_000;

// Apart from the other things this secret signs.
const stateSignature = (secret: string, payload: string) =>
  sign(secret, `doorlist-state.${payload}`, "base64url");

export function signState(
  state: InstallState,
  secret: string,
  now = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({
      ...state,
      expiresAt: now + lifetime,
      nonce: crypto.randomUUID(),
    }),
  ).toString("base64url");
  return `${payload}.${stateSignature(secret, payload)}`;
}

/** Null unless we signed it, and recently. */
export function readState(
  value: string,
  secret: string,
  now = Date.now(),
): InstallState | null {
  const [payload, signature, ...rest] = value.split(".");
  if (!payload || !signature || rest.length > 0) return null;
  if (!sameText(stateSignature(secret, payload), signature)) return null;
  const {
    expiresAt,
    nonce: _,
    ...state
  } = stateSchema.parse(
    JSON.parse(Buffer.from(payload, "base64url").toString()),
  );
  return expiresAt > now ? state : null;
}

/** Has to be listed among the app's redirect URLs in Shopify. */
export const callbackPath = "/api/shopify/callback";

/** Where to send an owner to approve the app. Null where Shopify isn't set up. */
export function authorizeUrl(
  state: InstallState,
  origin: string,
): string | null {
  const credentials = shopifyCredentials();
  if (!credentials || !isShopDomain(state.shopDomain)) return null;
  const url = new URL(`https://${state.shopDomain}/admin/oauth/authorize`);
  url.search = new URLSearchParams({
    client_id: credentials.clientId,
    scope: shopifyScopes.join(","),
    redirect_uri: `${origin}${callbackPath}`,
    state: signState(state, credentials.clientSecret),
  }).toString();
  return url.toString();
}

/**
 * What Shopify sent back, once all of it has been checked: its signature, our
 * state, that they're about the same shop, and that the person who started it is
 * the one who's back.
 */
export function readCallback(
  params: URLSearchParams,
  userId: string,
): { state: InstallState; code: string } | { problem: string } {
  const credentials = shopifyCredentials();
  if (!credentials) return { problem: "Shopify isn't set up here." };
  if (!verifyQuery(params, credentials.clientSecret)) {
    return { problem: "That didn't come from Shopify." };
  }
  const state = readState(params.get("state") ?? "", credentials.clientSecret);
  if (!state) {
    return { problem: "That took too long. Start connecting again." };
  }
  const shop = params.get("shop") ?? "";
  if (!isShopDomain(shop) || shop !== state.shopDomain) {
    return { problem: "That's about another shop. Start connecting again." };
  }
  if (state.userId !== userId) {
    return { problem: "Someone else started this. Start connecting again." };
  }
  const code = params.get("code");
  if (!code) return { problem: "Shopify sent no code." };
  return { state, code };
}

/** `expiring` gets a token that lasts an hour, with a refresh token. */
export function exchangeCode(shopDomain: string, code: string) {
  return requestTokens(shopDomain, { code, expiring: "1" });
}
