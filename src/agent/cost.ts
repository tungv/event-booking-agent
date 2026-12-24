import type { ProviderMetadata } from "ai";

/**
 * What AI Gateway billed for a call, in US dollars. It knows which provider it
 * picked and what was cached, which tokens times a list price doesn't.
 *
 * It bills nothing for a call with a provider key of our own, because the
 * provider does. Then it's what the gateway says that the call is worth.
 */
export function billed(metadata?: ProviderMetadata): number | undefined {
  const cost = dollars(metadata?.gateway?.cost);
  return cost || (dollars(metadata?.gateway?.marketCost) ?? cost);
}

function dollars(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const amount = Number.parseFloat(String(value));
  return amount >= 0 ? amount : undefined;
}
