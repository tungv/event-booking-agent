// Never a real slug: those have no underscores. Its page is a 404.
export const placeholder = "__placeholder__";

/** With Cache Components, a build fails if generateStaticParams returns nothing. */
export function atLeastOne<T>(params: T[], fallback: T): T[] {
  return params.length > 0 ? params : [fallback];
}
