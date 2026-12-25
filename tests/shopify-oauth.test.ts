/** Connecting a shop, and knowing what really came from Shopify. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { joinStore, setAccountRole } from "@/data/accounts";
import {
  disconnectShop,
  getConnection,
  linkEventVariant,
  listVariantsForStaff,
} from "@/data/shopify";
import { createStore } from "@/data/stores";
import { withTenant } from "@/db/client";
import { events } from "@/db/schema";
import { shopifyFor } from "@/shopify/client";
import { toShopDomain } from "@/shopify/config";
import { connectShop } from "@/shopify/connect";
import { fakeShopify, installFakeShopify } from "@/shopify/fake";
import { verifyWebhook } from "@/shopify/hmac";
import {
  authorizeUrl,
  readCallback,
  readState,
  signState,
} from "@/shopify/oauth";
import { pretendShop, type Sent, tokenReply } from "./shopify-http";

const about = {
  storeId: "store",
  slug: "lantern",
  userId: "user_1",
  shopDomain: "lantern.myshopify.com",
};

describe("a shop's address", () => {
  test("is completed from what's typed", () => {
    for (const typed of [
      "Lantern",
      " lantern.myshopify.com ",
      "https://lantern.myshopify.com/admin",
    ]) {
      expect(toShopDomain(typed)).toBe("lantern.myshopify.com");
    }
  });

  test("has to be at Shopify", () => {
    for (const typed of [
      "",
      "lantern.example.com",
      "lantern.myshopify.com.evil.com",
      "evil.com?x=.myshopify.com",
      "a@evil.com",
      "-a.myshopify.com",
    ]) {
      expect(toShopDomain(typed)).toBeNull();
    }
  });
});

describe("the state", () => {
  test("comes back as it was sent", () => {
    expect(readState(signState(about, "s"), "s")).toEqual(about);
  });

  test("expires, and can't be changed or made up", () => {
    const state = signState(about, "s", 0);
    expect(readState(state, "s", 9 * 60_000)).toEqual(about);
    expect(readState(state, "s", 11 * 60_000)).toBeNull();
    expect(readState(state, "another", 0)).toBeNull();
    const [payload, signature] = state.split(".");
    const other = signState({ ...about, userId: "mallory" }, "x", 0);
    expect(readState(`${other.split(".")[0]}.${signature}`, "s", 0)).toBeNull();
    expect(readState(payload, "s", 0)).toBeNull();
    expect(readState("", "s", 0)).toBeNull();
  });
});

/** As Shopify signs it. */
function callback(values: Record<string, string>, secret = "test-secret") {
  const params = new URLSearchParams(
    Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  params.set(
    "hmac",
    createHmac("sha256", secret).update(params.toString()).digest("hex"),
  );
  return params;
}

describe("the callback", () => {
  const values = () => ({
    code: "abc",
    shop: about.shopDomain,
    state: signState(about, "test-secret"),
    timestamp: "1700000000",
  });

  test("sends owners to the shop with what it needs", () => {
    const url = new URL(authorizeUrl(about, "https://doorlist.test") ?? "");
    expect(url.origin + url.pathname).toBe(
      "https://lantern.myshopify.com/admin/oauth/authorize",
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "test-client",
      scope: "write_draft_orders,read_orders,write_orders,read_products",
      redirect_uri: "https://doorlist.test/api/shopify/callback",
    });
  });

  test("is accepted when everything agrees", () => {
    expect(readCallback(callback(values()), "user_1")).toEqual({
      code: "abc",
      state: about,
    });
  });

  test("is refused when anything doesn't", () => {
    const changed = callback(values());
    changed.set("code", "other");
    for (const [params, userId] of [
      [changed, "user_1"],
      [callback(values(), "wrong"), "user_1"],
      [new URLSearchParams(values()), "user_1"],
      [callback({ ...values(), shop: "other.myshopify.com" }), "user_1"],
      [callback({ ...values(), shop: "evil.com" }), "user_1"],
      [callback({ ...values(), state: "made.up" }), "user_1"],
      [callback(values()), "someone_else"],
    ] as const) {
      expect(readCallback(params, userId)).toHaveProperty("problem");
    }
  });
});

describe("a webhook", () => {
  const body = '{"id":1}';
  const hmac = createHmac("sha256", "test-secret")
    .update(body)
    .digest("base64");

  test("is Shopify's if the signature fits the body as sent", () => {
    expect(verifyWebhook(body, hmac)).toBe(true);
    expect(verifyWebhook(new TextEncoder().encode(body), hmac)).toBe(true);
    expect(verifyWebhook(`${body} `, hmac)).toBe(false);
    expect(verifyWebhook(body, "nonsense")).toBe(false);
    expect(verifyWebhook(body, null)).toBe(false);
  });

  // Nothing else runs between these lines, which change what all tests share.
  test.serial("is refused without a secret", () => {
    delete process.env.SHOPIFY_CLIENT_SECRET;
    const unsigned = createHmac("sha256", "").update(body).digest("base64");
    const accepted = verifyWebhook(body, unsigned);
    process.env.SHOPIFY_CLIENT_SECRET = "test-secret";
    expect(accepted).toBe(false);
  });
});

describe("connecting a store", () => {
  const run = crypto.randomUUID().slice(0, 8);
  const userId = `test_${run}_owner`;
  const staffId = `test_${run}_staff`;
  const storeIds: string[] = [];

  async function newStore() {
    const slug = `test-${run}-c${crypto.randomUUID().slice(0, 6)}`;
    const storeId = await createStore(userId, {
      slug,
      name: "Connect",
      tagline: "",
      timezone: "UTC",
      currency: "AUD",
    });
    storeIds.push(storeId);
    return { storeId, userId, slug };
  }

  beforeAll(() => installFakeShopify());
  afterAll(async () => {
    const owner = new Client({
      connectionString: process.env.DATABASE_URL_UNPOOLED,
    });
    await owner.connect();
    await owner.query("delete from stores where id = any($1)", [storeIds]);
    await owner.end();
  });

  const shop = (currencyCode = "AUD", webhooks = true) =>
    pretendShop(({ operation }: Sent) => {
      if (operation === "token") return tokenReply("new");
      if (operation === "ShopCurrency") {
        return { data: { shop: { currencyCode } } };
      }
      return webhooks
        ? { data: { webhookSubscriptionCreate: { userErrors: [] } } }
        : { errors: [{ message: "No." }] };
    });

  const connect = (
    tenant: { storeId: string; userId: string },
    shopDomain: string,
  ) =>
    connectShop(
      tenant,
      { currency: "AUD" },
      { shopDomain, code: "the-code", origin: "https://doorlist.test" },
    );

  test("saves the shop and subscribes to it", async () => {
    const tenant = await newStore();
    const { shopDomain, sent } = shop();
    expect(await connect(tenant, shopDomain)).toEqual({
      problem: null,
      webhooks: true,
    });
    expect(sent[0].form).toMatchObject({ code: "the-code", expiring: "1" });
    expect(await getConnection(tenant)).toEqual({
      shopDomain,
      status: "active",
    });
    expect(sent.filter((each) => each.operation === "Subscribe")).toHaveLength(
      5,
    );
    // Again, with another shop.
    const next = shop("AUD", false);
    expect(await connect(tenant, next.shopDomain)).toEqual({
      problem: null,
      webhooks: false,
    });
    expect(await getConnection(tenant)).toMatchObject({
      shopDomain: next.shopDomain,
    });
  });

  test("refuses a shop that sells in another currency", async () => {
    const tenant = await newStore();
    expect(await connect(tenant, shop("USD").shopDomain)).toEqual({
      problem: "currency",
      shopCurrency: "USD",
    });
    expect(await getConnection(tenant)).toBeNull();
  });

  test("refuses a shop that another store has", async () => {
    const first = await newStore();
    const { shopDomain } = shop();
    await connect(first, shopDomain);
    expect(await connect(await newStore(), shopDomain)).toEqual({
      problem: "taken",
    });
  });

  test("is for owners, and links events for staff", async () => {
    const tenant = await newStore();
    const staff = { storeId: tenant.storeId, userId: staffId };
    const accountId = await joinStore(staff, { name: "S", email: "" });
    await setAccountRole(tenant, accountId, "staff");
    expect(connect(staff, shop().shopDomain)).rejects.toThrow();
    expect(listVariantsForStaff(tenant)).rejects.toThrow("isn't connected");

    await connect(tenant, shop().shopDomain);
    const [{ id }] = await withTenant(tenant, (tx) =>
      tx
        .insert(events)
        .values({
          storeId: tenant.storeId,
          slug: "night",
          title: "Night",
          summary: "",
          description: "",
          location: "",
          priceMinor: 100,
        })
        .returning({ id: events.id }),
    );
    const variant = fakeShopify(tenant.storeId).setVariant({ title: "Ticket" });
    const linked = async () => {
      const [row] = await withTenant(tenant, (tx) =>
        tx
          .select({
            productId: events.shopifyProductId,
            variantId: events.shopifyVariantId,
          })
          .from(events)
          .where(eq(events.id, id)),
      );
      return row;
    };
    expect(await listVariantsForStaff(staff, "tick")).toEqual([variant]);
    const stranger = { storeId: tenant.storeId, userId: `test_${run}_nobody` };
    expect(listVariantsForStaff(stranger)).rejects.toThrow("staff");
    expect(linkEventVariant(stranger, id, null)).rejects.toThrow("staff");
    expect(linkEventVariant(staff, id, "nothing")).rejects.toThrow(
      "no such variant",
    );
    await linkEventVariant(staff, id, variant.variantId);
    expect(await linked()).toEqual({
      productId: variant.productId,
      variantId: variant.variantId,
    });

    expect(disconnectShop(staff)).rejects.toThrow("owner");
    expect(await shopifyFor(tenant.storeId)).not.toBeNull();
    await disconnectShop(tenant);
    expect(await getConnection(tenant)).toBeNull();
    expect(await shopifyFor(tenant.storeId)).toBeNull();
    expect(await linked()).toEqual({ productId: null, variantId: null });
  });
});
