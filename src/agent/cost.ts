import type { ProviderMetadata } from "ai";

/**
 * What AI Gateway billed for a call, in US dollars. It knows which provider it
 * picked and what was cached, which tokens times a list price doesn't.
 */
export function billed(metadata?: ProviderMetadata): number | undefined {
  const cost = metadata?.gateway?.cost;
  if (typeof cost !== "string" && typeof cost !== "number") return undefined;
  const dollars = Number.parseFloat(String(cost));
  return dollars >= 0 ? dollars : undefined;
}
