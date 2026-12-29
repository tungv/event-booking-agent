export const pageSizes = [5, 10, 25, 50] as const;
export const defaultPageSize = 25;

export type StaffListView<
  C extends string = string,
  F extends string = string,
> = {
  page: number;
  size: (typeof pageSizes)[number];
  column: C;
  direction: "ascending" | "descending";
  q: string;
  filter: F | "";
};

export function staffListView<
  const C extends string,
  const F extends string = never,
>(
  params: Record<string, string | string[] | undefined>,
  columns: readonly C[],
  filters: readonly F[] = [],
  filterKey = "filter",
  defaultDirection: StaffListView["direction"] = "ascending",
): StaffListView<C, F> {
  const { sort, direction, q, page, size } = params;
  return {
    page:
      typeof page === "string" && /^[1-9]\d{0,8}$/.test(page)
        ? Number(page)
        : 1,
    size: pageSizes.find((value) => String(value) === size) ?? defaultPageSize,
    column: columns.find((key) => key === sort) ?? columns[0],
    direction:
      direction === "ascending" || direction === "descending"
        ? direction
        : defaultDirection,
    q: typeof q === "string" ? q.trim() : "",
    filter: filters.find((key) => key === params[filterKey]) ?? "",
  };
}

export function pageOffset(view: StaffListView) {
  return (view.page - 1) * view.size;
}
