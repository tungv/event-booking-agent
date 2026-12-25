import { revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { tags } from "@/lib/cache-tags";
import { getStoreContext, requireUser } from "@/lib/session";
import { connectShop } from "@/shopify/connect";
import { readCallback } from "@/shopify/oauth";

export const maxDuration = 60;

/** Shopify sends the owner here after they approved the app. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const userId = await requireUser(`${url.pathname}${url.search}`);
  const callback = readCallback(url.searchParams, userId);
  if ("problem" in callback) {
    return new Response(callback.problem, { status: 400 });
  }
  const { state, code } = callback;
  // Still an owner of it, and the store that the state was made for.
  const { store, membership, tenant } = await getStoreContext(state.slug);
  if (membership?.role !== "owner" || store.id !== state.storeId) {
    return new Response("Only the store's owner can do that.", { status: 403 });
  }

  const outcome = await connectShop(tenant, store, {
    shopDomain: state.shopDomain,
    code,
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
  redirect(
    `/s/${encodeURIComponent(store.slug)}/admin/shopify${result.size ? `?${result}` : ""}`,
  );
}
