import type { PublicEvent } from "@/data/events";
import { getVariantPrice } from "@/data/shopify";
import type { PublicStore } from "@/data/stores";
import { formatMoney } from "@/lib/format";

/**
 * What a seat costs, as customers see it before booking. For an event that's sold
 * in Shopify, that's the list price there, and checkout decides what they pay.
 */
export async function seatPrice(
  store: PublicStore,
  event: PublicEvent,
): Promise<{ text: string; perSeat: boolean }> {
  let { priceMinor } = event;
  let { currency } = store;
  if (event.shopifyVariantId) {
    const listed = await getVariantPrice(store.id, event.shopifyVariantId);
    if (!listed) return { text: "Price at checkout", perSeat: false };
    ({ priceMinor, currency } = listed);
  }
  return { text: formatMoney(priceMinor, currency), perSeat: priceMinor > 0 };
}
