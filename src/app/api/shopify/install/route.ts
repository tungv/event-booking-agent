import { redirect } from "next/navigation";
import { getStoreContext, requireUser } from "@/lib/session";
import { toShopDomain } from "@/shopify/config";
import { authorizeUrl } from "@/shopify/oauth";

/**
 * Sends an owner to Shopify to approve the app, from the form on their store's
 * Shopify page.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const slug = url.searchParams.get("store") ?? "";
  const userId = await requireUser(`${url.pathname}${url.search}`);
  const { store, membership } = await getStoreContext(slug);
  if (membership?.role !== "owner") {
    return new Response("Only the store's owner can do that.", { status: 403 });
  }
  const page = `/s/${encodeURIComponent(store.slug)}/admin/shopify`;
  const shopDomain = toShopDomain(url.searchParams.get("shop") ?? "");
  if (!shopDomain) redirect(`${page}?problem=shop`);
  const to = authorizeUrl(
    { storeId: store.id, slug: store.slug, userId, shopDomain },
    url.origin,
  );
  // The page says why.
  redirect(to ?? page);
}
