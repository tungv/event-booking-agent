/**
 * A shop's access token lasts about an hour and comes with a refresh token, which
 * gets the next pair. Only the app they were issued to can do that, so its credentials
 * are kept with them. All of it is only read, and replaced, as app_payments.
 */
import { and, eq, exists, lt } from "drizzle-orm";
import { z } from "zod";
import { withPayments } from "@/db/client";
import { shopifyConnections, shopifyTokens } from "@/db/schema";
import { type AppCredentials, isShopDomain } from "./config";
import { ShopifyError } from "./errors";
import { verifyWebhook } from "./hmac";

export type ShopifyTokens = {
  accessToken: string;
  accessTokenExpiresAt: Date;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
};

const response = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1),
  refresh_token_expires_in: z.number().positive(),
  scope: z.string().default(""),
});

export const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Asks a shop for tokens, with a code or a refresh token. What didn't get an
 * answer is safe to send again: Shopify keeps a refresh token working until the
 * one that replaces it has been used.
 */
export async function requestTokens(
  shopDomain: string,
  app: AppCredentials,
  grant: Record<string, string>,
): Promise<ShopifyTokens & { scope: string }> {
  if (!isShopDomain(shopDomain)) {
    throw new ShopifyError("That isn't a shop's address.", "refused");
  }
  const body = new URLSearchParams({
    client_id: app.clientId,
    client_secret: app.clientSecret,
    ...grant,
  });
  for (let attempt = 1; ; attempt++) {
    const sentAt = Date.now();
    const answer = await fetch(
      `https://${shopDomain}/admin/oauth/access_token`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(10_000),
      },
    ).catch(() => null);
    if (answer?.ok) {
      const tokens = response.parse(await answer.json());
      const after = (seconds: number) => new Date(sentAt + seconds * 1000);
      return {
        accessToken: tokens.access_token,
        accessTokenExpiresAt: after(tokens.expires_in),
        refreshToken: tokens.refresh_token,
        refreshTokenExpiresAt: after(tokens.refresh_token_expires_in),
        scope: tokens.scope,
      };
    }
    if (answer && answer.status < 500 && answer.status !== 429) {
      const { error } = await answer.json().catch(() => ({}));
      // The same answer for a used, expired or revoked one, and after uninstalling.
      if (error === "invalid_grant") {
        throw new ShopifyError("Shopify no longer lets us in.", "disconnected");
      }
      throw new ShopifyError(
        `Shopify refused to give a token (${answer.status}).`,
        "refused",
      );
    }
    if (attempt === 3) {
      throw new ShopifyError("Shopify didn't answer.", "unavailable");
    }
    await wait(attempt * 250);
  }
}

/** Renewed this long before it expires, so it lasts for what it's used for. */
const margin = 2 * 60_000;

function read(storeId: string, shopDomain: string) {
  return withPayments(storeId, async (tx) => {
    const [tokens] = await tx
      .select({
        clientId: shopifyTokens.clientId,
        clientSecret: shopifyTokens.clientSecret,
        accessToken: shopifyTokens.accessToken,
        accessTokenExpiresAt: shopifyTokens.accessTokenExpiresAt,
        refreshToken: shopifyTokens.refreshToken,
        refreshTokenExpiresAt: shopifyTokens.refreshTokenExpiresAt,
      })
      .from(shopifyTokens)
      .innerJoin(
        shopifyConnections,
        eq(shopifyConnections.storeId, shopifyTokens.storeId),
      )
      .where(
        and(
          eq(shopifyTokens.storeId, storeId),
          // The token of one shop never goes to another.
          eq(shopifyConnections.shopDomain, shopDomain),
          eq(shopifyConnections.status, "active"),
        ),
      );
    if (!tokens) {
      throw new ShopifyError("The shop isn't connected.", "disconnected");
    }
    return tokens;
  });
}

const usable = (tokens: ShopifyTokens, rejected?: string) =>
  tokens.accessToken !== rejected &&
  tokens.accessTokenExpiresAt.getTime() - margin > Date.now();

/**
 * Stores who have a refresh under way in this process. Others wait by reading
 * the database, not on its promise: a "use cache" function that awaits a promise
 * from outside it can stall.
 */
const refreshing = new Set<string>();

/**
 * A token that works for this store's shop. Pass the one Shopify just rejected as
 * `rejected`, to get another.
 */
export async function accessToken(
  storeId: string,
  shopDomain: string,
  rejected?: string,
): Promise<string> {
  for (let waited = 0; ; waited += 100) {
    const tokens = await read(storeId, shopDomain);
    if (usable(tokens, rejected)) return tokens.accessToken;
    if (!refreshing.has(storeId) || waited >= 15_000) break;
    await wait(100);
  }
  refreshing.add(storeId);
  try {
    return await refresh(storeId, shopDomain, rejected);
  } finally {
    refreshing.delete(storeId);
  }
}

async function refresh(
  storeId: string,
  shopDomain: string,
  rejected?: string,
): Promise<string> {
  // Again, in case it was done while we were deciding to.
  const before = await read(storeId, shopDomain);
  if (usable(before, rejected)) return before.accessToken;

  let next: ShopifyTokens;
  try {
    const { scope: _, ...tokens } = await requestTokens(shopDomain, before, {
      grant_type: "refresh_token",
      refresh_token: before.refreshToken,
    });
    next = tokens;
  } catch (error) {
    if (!(error instanceof ShopifyError)) throw error;
    if (error.reason !== "disconnected") {
      // It's renewed early, so the old one may still do.
      if (
        before.accessToken !== rejected &&
        before.accessTokenExpiresAt.getTime() > Date.now()
      ) {
        return before.accessToken;
      }
      throw error;
    }
    // Another server may have used this refresh token first. Give it a moment to
    // save what it got.
    for (const pause of [0, 1000]) {
      await wait(pause);
      const now = await read(storeId, shopDomain);
      if (now.refreshToken !== before.refreshToken) return now.accessToken;
    }
    await markDisconnected(storeId, before.refreshToken);
    throw error;
  }

  // Of two that were refreshed at once, the one issued last is the one that
  // works, and it expires last.
  const saved = await withPayments(storeId, (tx) =>
    tx
      .update(shopifyTokens)
      .set(next)
      .where(
        and(
          eq(shopifyTokens.storeId, storeId),
          // The owner may have connected another app in the meantime.
          eq(shopifyTokens.clientId, before.clientId),
          lt(shopifyTokens.accessTokenExpiresAt, next.accessTokenExpiresAt),
        ),
      )
      .returning({ storeId: shopifyTokens.storeId }),
  );
  if (saved.length > 0) return next.accessToken;
  const newer = await read(storeId, shopDomain);
  return newer.accessToken;
}

/** Unless the owner connected again, and it no longer has this refresh token. */
export async function markDisconnected(storeId: string, refreshToken: string) {
  await withPayments(storeId, (tx) =>
    tx
      .update(shopifyConnections)
      .set({ status: "disconnected" })
      .where(
        and(
          eq(shopifyConnections.storeId, storeId),
          exists(
            tx
              .select({ storeId: shopifyTokens.storeId })
              .from(shopifyTokens)
              .where(
                and(
                  eq(shopifyTokens.storeId, storeId),
                  eq(shopifyTokens.refreshToken, refreshToken),
                ),
              ),
          ),
        ),
      ),
  );
}

/**
 * The stores that a webhook is for: those connected to the shop it names, with the
 * app that signed it. The name is only a claim, so a store whose app didn't sign it is
 * left out. More than one if a store that was disconnected had this shop before, and
 * none if there's no telling who sent it.
 */
export async function storesSigningAs(
  shopDomain: string,
  rawBody: Uint8Array,
  hmacHeader: string | null,
): Promise<string[]> {
  if (!hmacHeader || !isShopDomain(shopDomain)) return [];
  const connections = await withPayments(null, (tx) =>
    tx
      .select({ storeId: shopifyConnections.storeId })
      .from(shopifyConnections)
      .where(eq(shopifyConnections.shopDomain, shopDomain)),
  );
  const signed: string[] = [];
  for (const { storeId } of connections) {
    // Secrets are only shown one store at a time.
    const [app] = await withPayments(storeId, (tx) =>
      tx
        .select({ clientSecret: shopifyTokens.clientSecret })
        .from(shopifyTokens)
        .where(eq(shopifyTokens.storeId, storeId)),
    );
    if (app && verifyWebhook(rawBody, hmacHeader, app.clientSecret)) {
      signed.push(storeId);
    }
  }
  return signed;
}
