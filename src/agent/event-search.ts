import { cosineSimilarity, embedMany } from "ai";
import { search } from "@/lib/search";

type Embed = (texts: string[], signal: AbortSignal) => Promise<number[][]>;

const model = "openai/text-embedding-3-small";
const gatewayEmbed: Embed = async (values, abortSignal) =>
  (
    await embedMany({
      model,
      values,
      abortSignal,
      maxRetries: 0,
    })
  ).embeddings;

// Cache only public descriptions, keyed by their exact contents. Every search
// ranks just the current store's published events, even after edits or deletions.
export function createEventSearch(embed: Embed) {
  const cache = new Map<string, number[]>();
  return async function rank<T>(
    events: T[],
    query: string,
    textOf: (event: T) => string,
    signal?: AbortSignal,
  ): Promise<T[]> {
    const lexical = search(events, query, textOf);
    // Cap the cost of a cold request. Never discard the tail of a large catalog.
    if (!/[\p{L}\p{N}]/u.test(query) || !events.length || events.length > 64)
      return lexical;
    const texts = events.map((event) => textOf(event).slice(0, 1200));
    const missing = [...new Set(texts.filter((t) => !cache.has(t)))];
    // Snapshot before awaiting so other requests cannot evict our candidates.
    const vectors = new Map(texts.map((t) => [t, cache.get(t)]));
    try {
      const timeout = AbortSignal.timeout(2500);
      const [q, ...docs] = await embed(
        [query.slice(0, 512), ...missing],
        signal ? AbortSignal.any([signal, timeout]) : timeout,
      );
      if (!q?.length || docs.length !== missing.length) return lexical;
      for (const [i, text] of missing.entries()) vectors.set(text, docs[i]);
      const semantic = events
        .map((event, i) => {
          const v = vectors.get(texts[i]);
          if (!v || v.length !== q.length)
            throw new Error("Incomplete embedding");
          const score = cosineSimilarity(q, v);
          if (!Number.isFinite(score)) throw new Error("Invalid similarity");
          return { event, score };
        })
        .filter(({ score }) => score >= 0.3)
        .sort((a, b) => b.score - a.score);
      for (const text of missing) {
        const v = vectors.get(text);
        if (v) cache.set(text, v);
        if (cache.size > 512) cache.delete(cache.keys().next().value as string);
      }
      // Reciprocal rank fusion preserves lexical-only hits and rewards agreement.
      const scores = new Map<T, number>();
      for (const ranking of [lexical, semantic.map((s) => s.event)]) {
        for (const [i, event] of ranking.entries())
          scores.set(event, (scores.get(event) ?? 0) + 1 / (11 + i));
      }
      return [...scores].sort((a, b) => b[1] - a[1]).map(([event]) => event);
    } catch {
      signal?.throwIfAborted();
      return lexical;
    }
  };
}

export const searchPublishedEvents =
  process.env.NODE_ENV === "test" ||
  process.env.DESIGN_SERVER ||
  process.env.EVENT_SEARCH_MODE === "lexical" ||
  !(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN)
    ? search
    : createEventSearch(gatewayEmbed);
