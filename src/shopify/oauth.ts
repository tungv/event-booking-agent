/**
 * Connecting a shop: the authorization code grant, for an app that isn't embedded.
 * Who may do it is for the routes and the database to decide.
 */
import { z } from "zod";
import { approvalAddress } from "@/shopify/factory";
import { type AppCredentials, callbackPath, shopifyScopes } from "./config";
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

/**
 * What a state says, before anything is checked. It's signed with the secret of the
 * store's own app, so this is only for finding out which secret to check it with.
 */
export function claimedState(value: string) {
  try {
    const payload = Buffer.from(value.split(".")[0], "base64url").toString();
    return stateSchema.parse(JSON.parse(payload));
  } catch {
    return null;
  }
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
  const claimed = claimedState(value);
  if (!claimed) return null;
  const { expiresAt, nonce: _, ...state } = claimed;
  return expiresAt > now ? state : null;
}

/** Where to send an owner to approve their app. */
export function authorizeUrl(
  state: InstallState,
  app: AppCredentials,
  origin: string,
): string {
  const url = new URL(approvalAddress(state.shopDomain));
  url.search = new URLSearchParams({
    client_id: app.clientId,
    scope: shopifyScopes.join(","),
    redirect_uri: `${origin}${callbackPath}`,
    state: signState(state, app.clientSecret),
  }).toString();
  return url.toString();
}

/**
 * What Shopify sent back, once all of it has been checked: our state, that it's about
 * the shop that the store has an app for, that the person who started it is the one
 * who's back, and Shopify's signature. `app` is what's saved for the store that the
 * state names.
 *
 * Both signatures are made with that app's secret. Who doesn't know it can't make a
 * state for this store, and one from before another app was saved no longer counts.
 * The state comes first: when it's right and Shopify's own signature isn't, the owner
 * most likely mistyped the secret (`wrongSecret`).
 */
export function readCallback(
  params: URLSearchParams,
  userId: string,
  app: AppCredentials & { shopDomain: string },
):
  | { state: InstallState; code: string }
  | { problem: string; wrongSecret?: boolean } {
  const state = readState(params.get("state") ?? "", app.clientSecret);
  if (!state) {
    return {
      problem:
        "That took too long, or the app was replaced. Start connecting again.",
    };
  }
  const shop = params.get("shop") ?? "";
  if (shop !== state.shopDomain || shop !== app.shopDomain) {
    return { problem: "That's about another shop. Start connecting again." };
  }
  if (state.userId !== userId) {
    return { problem: "Someone else started this. Start connecting again." };
  }
  if (!verifyQuery(params, app.clientSecret)) {
    return { problem: "That didn't come from Shopify.", wrongSecret: true };
  }
  const code = params.get("code");
  if (!code) return { problem: "Shopify sent no code." };
  return { state, code };
}

/** `expiring` gets a token that lasts an hour, with a refresh token. */
export function exchangeCode(
  shopDomain: string,
  app: AppCredentials,
  code: string,
) {
  return requestTokens(shopDomain, app, { code, expiring: "1" });
}
