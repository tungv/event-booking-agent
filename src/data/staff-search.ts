import "server-only";
import { and, desc, or, type SQLWrapper, sql } from "drizzle-orm";

const normalized = (value: SQLWrapper | string) =>
  sql`app.search_text(${value})`;

// Each term can match a different field. Keep punctuation literal and avoid
// fuzzy matches on short fragments, email addresses and booking references.
export function staffSearch(
  query: string | undefined,
  fields: SQLWrapper[],
  identifiers: SQLWrapper[] = [],
) {
  const q = query?.trim();
  if (!q) return { where: undefined, priority: [] };
  const words = [...new Set(q.split(/\s+/u))];
  // Bound SQL expansion for unusually long pasted queries.
  const terms = words.length <= 12 ? words : [q];
  const where = and(
    ...terms.map((word) => {
      const pattern = normalized(`%${word.replace(/[\\%_]/g, "\\$&")}%`);
      const literal = (field: SQLWrapper) =>
        sql`${normalized(field)} like ${pattern}`;
      const fuzzy = /^\p{L}{4,}$/u.test(word.normalize("NFC"));
      return or(
        ...fields.map((field) =>
          fuzzy
            ? or(
                literal(field),
                sql`${normalized(word)} <% ${normalized(field)}`,
              )
            : literal(field),
        ),
        ...identifiers.map(literal),
      );
    }),
  );
  const exact = or(
    ...identifiers.map((field) => sql`${normalized(field)} = ${normalized(q)}`),
  );
  return { where, priority: exact ? [desc(exact)] : [] };
}
