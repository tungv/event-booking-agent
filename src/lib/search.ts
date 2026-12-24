import { withoutAccents } from "./format";

// "ở" can be stored as one character or as three, and they have to be equal.
const normal = (text: string) => text.normalize("NFC").toLowerCase();

/**
 * The items with a word of the query in their text, best match first. Without
 * any words, that's all of them.
 *
 * Accents only count when they're typed: "pho" finds "Phở", but "cà" doesn't
 * find "cast".
 */
export function search<T>(
  items: T[],
  query: string,
  textOf: (item: T) => string,
): T[] {
  const words = normal(query).match(/[\p{L}\p{N}]+/gu);
  if (!words) return items;
  return items
    .map((item) => {
      const text = normal(textOf(item));
      const plain = withoutAccents(text);
      const hits = words.filter((w) => text.includes(w) || plain.includes(w));
      return { item, score: hits.length };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
}
