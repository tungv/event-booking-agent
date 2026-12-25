"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import {
  disconnectShop,
  linkEventVariant,
  readApp,
  saveApp,
} from "@/data/shopify";
import { type ActionState, parseForm, runAction } from "@/lib/action-state";
import { tags } from "@/lib/cache-tags";
import { requestOrigin } from "@/lib/origin";
import { getUserId, requireOwner, requireStaff } from "@/lib/session";
import { id, shopifyAppForm } from "@/lib/validation";
import { authorizeUrl } from "@/shopify/oauth";

/** Saves the app that the owner made, and sends them to Shopify to approve it. */
export async function connectShopifyAction(
  slug: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(
    state,
    form,
    async () => {
      const { store, tenant } = await requireOwner(slug);
      const { shop: shopDomain, ...values } = parseForm(shopifyAppForm, form);
      await saveApp(tenant, { shopDomain, ...values });
      const app = await readApp(store.id);
      const userId = await getUserId();
      if (!app || !userId) throw new Error("The app was removed meanwhile.");
      const about = { storeId: store.id, slug: store.slug, userId, shopDomain };
      return redirect(authorizeUrl(about, app, await requestOrigin()));
    },
    { secret: ["clientSecret"] },
  );
}

export async function disconnectShopifyAction(
  slug: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireOwner(slug);
    await disconnectShop(tenant);
    updateTag(tags.storeEvents(store.id));
    updateTag(tags.storePrices(store.id));
    return "Shopify is disconnected.";
  });
}

/** The form's `variantId` is the variant's id, or empty to unlink the event. */
export async function linkEventVariantAction(
  slug: string,
  eventId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    const variantId = String(form.get("variantId") ?? "");
    await linkEventVariant(tenant, id.parse(eventId), variantId || null);
    updateTag(tags.storeEvents(store.id));
    return variantId
      ? "Sold through Shopify now."
      : "No longer sold through Shopify.";
  });
}
