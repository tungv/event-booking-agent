# Hybrid search for booking support

The customer assistant's `searchEvents` tool combines the existing accent-aware word search with semantic retrieval. The public Explore page and the AgentOps investigator keep their own search behavior.

## How it works

1. Read the store's published catalog and live availability as before. Only the catalog goes into ranking. The booking and pricing rules stay unchanged.
2. Rank lexical matches by the number of matching query words. Embed the tool's search phrase and public event text with `openai/text-embedding-3-small` through Vercel AI Gateway. A search for “ceramics class” can surface “Pottery wheel workshop” without a shared word.
3. Keep cosine similarities of at least 0.30. Combine both lists using reciprocal rank fusion, adding 1 / (10 + rank) for each appearance with ranks starting at 1. A tie favors the lexical list, then the existing catalog order. These are initial tuning choices, not measured relevance guarantees.
4. Show up to ten results. If nothing matches, the tool still offers other upcoming events with an explicit hint.

## Operations

With `VERCEL_OIDC_TOKEN` or `AI_GATEWAY_API_KEY`, semantic searches can incur embedding charges in addition to the assistant's model usage. The embedding request includes up to 512 characters from the tool query and 1,200 per public event (title, summary, description, location and host names). The tool query may contain words from the customer's request. No raw conversation, booking record, price or availability object is supplied as an embedding input. Only public event vectors are cached in memory, up to 512 distinct texts per process. Each call ranks only the current store's supplied events.

Set `EVENT_SEARCH_MODE=lexical` and restart to disable embeddings. Tests, design mode, missing credentials, browsing without words and catalogs over 64 events use lexical search. Embedding errors and a 2.5-second request timeout also fall back to lexical search. The size limit keeps cold-start work bounded. Larger catalogs would benefit from an index updated at publication time.

Run `bun test tests/event-search.test.ts` for deterministic ranking and fallback checks. With Gateway credentials use `bun run eval --only book-by-description` to test the booking flow. A passing booking trial alone does not prove that embeddings were available because the lexical fallback can also succeed.
