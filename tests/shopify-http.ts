/**
 * Stands in for Shopify's servers, one made-up shop at a time. Requests to any
 * other myshopify.com address fail, so no test reaches the real one.
 */
import type { AppCredentials } from "@/shopify/config";
import { type ShopifyTokens, wait } from "@/shopify/tokens";

/** An app of a store's own, as its owner made it in Shopify. */
export const appNamed = (name: string): AppCredentials => ({
  clientId: `client-${name}`,
  clientSecret: `the-secret-of-${name}`,
});

export type Sent = {
  path: string;
  token: string | null;
  /** A GraphQL request's operation name, or "token" for the token endpoint. */
  operation: string;
  query: string;
  variables: Record<string, unknown>;
  form: Record<string, string>;
};

type Reply = unknown | Response | Promise<unknown | Response>;

const shops = new Map<string, (sent: Sent) => Reply>();
const real = globalThis.fetch;

globalThis.fetch = Object.assign(
  async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!url.hostname.endsWith(".myshopify.com")) return real(input, init);
    const answer = shops.get(url.hostname);
    if (!answer) throw new Error(`No pretend shop at ${url.hostname}.`);
    const body = String(init?.body ?? "");
    const graphql = url.pathname.endsWith("graphql.json")
      ? JSON.parse(body)
      : null;
    const reply = await answer({
      path: url.pathname,
      token: new Headers(init?.headers).get("x-shopify-access-token"),
      operation: graphql
        ? (graphql.query.match(/(?:query|mutation) (\w+)/)?.[1] ?? "")
        : "token",
      query: graphql?.query ?? "",
      variables: graphql?.variables ?? {},
      form: graphql ? {} : Object.fromEntries(new URLSearchParams(body)),
    });
    return reply instanceof Response ? reply : Response.json(reply);
  },
  { preconnect: real.preconnect },
);

/** A shop that answers like this. Returns its domain and what it was sent. */
export function pretendShop(answer: (sent: Sent) => Reply) {
  const shopDomain = `test-${crypto.randomUUID().slice(0, 12)}.myshopify.com`;
  const sent: Sent[] = [];
  shops.set(shopDomain, (request) => {
    sent.push(request);
    return answer(request);
  });
  return { shopDomain, sent };
}

export const tokenReply = (name: string, expiresIn = 3600) => ({
  access_token: `access-${name}`,
  expires_in: expiresIn,
  refresh_token: `refresh-${name}`,
  refresh_token_expires_in: 7_776_000,
  scope: "write_draft_orders,write_orders,read_products",
});

export const tokensExpiring = (name: string, ms: number): ShopifyTokens => ({
  accessToken: `access-${name}`,
  accessTokenExpiresAt: new Date(Date.now() + ms),
  refreshToken: `refresh-${name}`,
  refreshTokenExpiresAt: new Date(Date.now() + 90 * 86_400_000),
});

export { wait };
