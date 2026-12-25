"use server";

import { updateTag } from "next/cache";
import { disconnectShop, linkEventVariant } from "@/data/shopify";
import { type ActionState, runAction } from "@/lib/action-state";
import { tags } from "@/lib/cache-tags";
import { requireOwner, requireStaff } from "@/lib/session";
import { id } from "@/lib/validation";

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
