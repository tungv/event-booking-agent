import { getConnection } from "@/data/shopify";

/**
 * Whether a store can sell in Shopify. Not while Shopify doesn't let us in: then
 * linked events can't be booked, and others are priced here, as without one. Asked
 * once per agent. The instructions may depend on it, because it's the same for
 * everyone at a store.
 */
export function shopifyOf(tenant: { storeId: string; userId: string | null }) {
  let answer: Promise<boolean> | undefined;
  return () => {
    answer ??= getConnection(tenant).then(
      (connection) => connection?.status === "active",
    );
    return answer;
  };
}
