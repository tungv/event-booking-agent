import { revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { readApp } from "@/data/shopify";
import { tags } from "@/lib/cache-tags";
import { getStoreContext, requireUser } from "@/lib/session";
import { connectShop } from "@/shopify/connect";
import { claimedState, readCallback } from "@/shopify/oauth";

export const maxDuration = 60;

/** Shopify sends the owner here after they approved their app. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const userId = await requireUser(`${url.pathname}${url.search}`);
  // Which store it's about, so that its secret can tell whether that's true.
  const claimed = claimedState(url.searchParams.get("state") ?? "");
  if (!claimed) {
    return new Response("Start connecting again.", { status: 400 });
  }
  // Before the secret is read: still an owner of it, and the store that the state
  // was made for.
  const { store, membership, tenant } = await getStoreContext(claimed.slug);
  if (membership?.role !== "owner" || store.id !== claimed.storeId) {
    return new Response("Only the store's owner can do that.", { status: 403 });
  }
  const page = `/s/${encodeURIComponent(store.slug)}/admin/shopify`;
  const app = await readApp(store.id);
  if (!app) {
    return new Response("Start connecting again.", { status: 400 });
  }
  const callback = readCallback(url.searchParams, userId, app);
  if ("problem" in callback) {
    if (callback.wrongSecret) redirect(`${page}?problem=secret`);
    return new Response(callback.problem, { status: 400 });
  }

  const outcome = await connectShop(tenant, store, {
    shopDomain: app.shopDomain,
    app,
    code: callback.code,
    origin: url.origin,
  });
  const result = new URLSearchParams();
  if (outcome.problem) {
    result.set("problem", outcome.problem);
    if (outcome.problem === "currency") {
      result.set("currency", outcome.shopCurrency);
    }
  } else {
    revalidateTag(tags.storeEvents(store.id), { expire: 0 });
    revalidateTag(tags.storePrices(store.id), { expire: 0 });
    if (!outcome.webhooks) result.set("problem", "webhooks");
  }
  redirect(`${page}${result.size ? `?${result}` : ""}`);
}
