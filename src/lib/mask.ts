// Bounded, so that a long message without an address can't take forever.
const email =
  /[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+/gu;
// Starts with + or 0, like phone numbers do. Dates, prices, booking references
// and ids don't, so those stay readable.
const phone =
  /(?<![\p{L}\p{N}.,-])(?:\+\d|\(?0)[\d\s().-]{7,18}\d(?![\p{L}\p{N}])/gu;

const plain = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wholeWords = (words: string[], flags: string) =>
  words.length === 0
    ? undefined
    : new RegExp(
        `(?<![\\p{L}\\p{N}])(?:${words.map(literal).join("|")})(?![\\p{L}\\p{N}])`,
        flags,
      );

/**
 * Takes out of a text what says who someone is: their own name, and any email
 * address or phone number. It can't recognise what it doesn't know, like
 * the name of a friend, so whoever reads the result still has to be trusted.
 */
export function maskFor(
  person: { name: string; storeName: string },
  placeholder = "[customer]",
) {
  const full = person.name.normalize("NFC").trim().replace(/\s+/g, " ");
  // A word that's also in the store's name is public there, and hiding it would
  // garble every mention of the store.
  const known = new Set(
    person.storeName
      .normalize("NFC")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u),
  );
  const parts = full
    .split(" ")
    .filter((word) => word.length > 1 && !known.has(word.toLowerCase()));
  // The longest first, so that a full name turns into one placeholder. People
  // often leave the accents out of their own name.
  const words = [...new Set([full, ...parts].flatMap((w) => [w, plain(w)]))]
    .filter((word) => word.length > 1)
    .sort((a, b) => b.length - a.length);
  // "An" is a name, and "an" is in most sentences.
  const long = wholeWords(
    words.filter((word) => word.length > 3),
    "giu",
  );
  const short = wholeWords(
    words.filter((word) => word.length <= 3 && !known.has(word.toLowerCase())),
    "gu",
  );
  return (text: string): string => {
    let masked = text
      .normalize("NFC")
      .replace(email, "[email]")
      .replace(phone, "[phone]");
    if (long) masked = masked.replace(long, placeholder);
    if (short) masked = masked.replace(short, placeholder);
    return masked;
  };
}
