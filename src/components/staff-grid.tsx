"use client";

import { ArrowDown02Icon, ArrowUp02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  GridList,
  GridListBody,
  GridListColumnHeader,
  GridListContent,
  GridListHeader,
  GridListHeaderRow,
  type GridListSortState,
} from "@tungv/ui-sdk-grid-list";
import { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  type ReactNode,
  useEffect,
  useId,
  useOptimistic,
  useRef,
  useTransition,
} from "react";
import { twJoin, twMerge } from "tailwind-merge";
import { Button } from "@/components/button";
import { Select } from "@/components/select";
import { fieldStyles, panelStyles } from "@/components/styles";
import {
  defaultPageSize,
  pageOffset,
  pageSizes,
  type StaffListView,
} from "@/lib/staff-list";

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="size-3 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin"
    />
  );
}

function Updating() {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Spinner />
      Updating…
    </span>
  );
}

export function QueueCount({ count }: { count: number }) {
  const { pending } = useLinkStatus();
  return (
    <span aria-busy={pending} className="relative tabular-nums opacity-75">
      <span className={pending ? "invisible" : undefined}>{count}</span>
      {pending && (
        <span className="absolute inset-0 grid place-items-center">
          <Spinner />
          <span className="sr-only">Loading bookings</span>
        </span>
      )}
    </span>
  );
}

export function StaffGrid({
  children,
  view,
  count,
  noun,
  placeholder,
  columns,
  layout,
  filters,
  filterKey = "filter",
  queue,
  extraSorts,
  openRow = false,
  empty,
}: {
  children: ReactNode;
  view: StaffListView;
  count: number;
  noun: string;
  placeholder: string;
  columns?: Record<string, string>;
  layout: string;
  filters?: Record<string, string>;
  filterKey?: string;
  queue?: string;
  extraSorts?: Record<string, string>;
  openRow?: boolean;
  empty?: string;
}) {
  const pageSizeId = useId();
  const path = usePathname();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // Only the controls anticipate the next order. The server sorts across pages.
  const [sort, setSort] = useOptimistic<GridListSortState>(view);
  const pages = Math.ceil(count / view.size);
  const offset = pageOffset(view);
  const last = Math.min(offset + view.size, count);
  const range = offset + 1 === last ? String(last) : `${offset + 1}–${last}`;
  const summary = `${pages > 1 ? `${range} of ` : ""}${count} ${noun}${count === 1 ? "" : "s"}`;
  const start = useRef<HTMLSpanElement>(null);
  const previousPage = useRef(view.page);
  useEffect(() => {
    if (previousPage.current !== view.page) {
      start.current?.focus({ preventScroll: true });
      start.current?.scrollIntoView({ block: "start" });
      previousPage.current = view.page;
    }
  }, [view.page]);

  function navigate(
    nextSort: GridListSortState,
    q = view.q,
    filter: string = view.filter,
    page = 1,
    size: number = view.size,
  ) {
    const params = new URLSearchParams({
      sort: nextSort.column,
      direction: nextSort.direction,
    });
    if (page > 1) params.set("page", String(page));
    if (size !== defaultPageSize) params.set("size", String(size));
    if (q.trim()) params.set("q", q.trim());
    if (filter) params.set(filterKey, filter);
    if (queue) params.set("view", queue);
    startTransition(() => {
      setSort(nextSort);
      router.push(`${path}?${params}`, { scroll: false });
    });
  }

  const arrow = (
    <HugeiconsIcon
      aria-hidden="true"
      size={16}
      strokeWidth={2}
      icon={sort.direction === "ascending" ? ArrowUp02Icon : ArrowDown02Icon}
    />
  );

  return (
    <section className="pb-[20dvh] @container">
      <form
        className="mb-3 flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          navigate(
            sort,
            String(data.get("q")),
            String(data.get(filterKey) ?? ""),
          );
        }}
      >
        <input
          key={`query-${view.q}`}
          type="search"
          name="q"
          defaultValue={view.q}
          aria-label={placeholder}
          placeholder={placeholder}
          className={twMerge(fieldStyles, "h-10 min-w-0 basis-full @lg:flex-1")}
        />
        {filters && (
          <Select
            key={`filter-${view.filter}`}
            name={filterKey}
            className="h-10 w-auto"
            aria-label={filters[""]}
            defaultValue={view.filter}
            onChange={(event) => event.currentTarget.form?.requestSubmit()}
          >
            {Object.entries(filters).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        )}
        <Button type="submit">Search</Button>
        {(view.q || view.filter) && (
          <button
            type="button"
            className="text-sm text-curtain underline"
            onClick={() => navigate(sort, "", "")}
          >
            Clear filters
          </button>
        )}
      </form>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-soft">
        <span
          ref={start}
          tabIndex={-1}
          aria-live="polite"
          className="mr-auto scroll-mt-4 tabular-nums"
        >
          {pending ? (
            <Updating />
          ) : count === 0 && view.page > 1 ? (
            "Page unavailable"
          ) : (
            summary
          )}
        </span>
        <label className="flex items-center gap-1">
          {arrow}
          <select
            aria-label="Sort by"
            className="cursor-pointer py-1 font-medium hover:text-ink"
            value={`${sort.column}:${sort.direction}`}
            onChange={(event) => {
              const [column, direction] = event.currentTarget.value.split(":");
              navigate({
                column,
                direction:
                  direction === "descending" ? "descending" : "ascending",
              });
            }}
          >
            {Object.entries({ ...extraSorts, ...columns }).map(
              ([key, label]) => (
                <optgroup key={key} label={label}>
                  <option value={`${key}:ascending`}>
                    {key === "created"
                      ? "Oldest first"
                      : key === "session"
                        ? "Earliest session"
                        : `${label} ascending`}
                  </option>
                  <option value={`${key}:descending`}>
                    {key === "created"
                      ? "Newest first"
                      : key === "session"
                        ? "Latest session"
                        : `${label} descending`}
                  </option>
                </optgroup>
              ),
            )}
          </select>
        </label>
      </div>
      {pending && count === 0 ? (
        <div
          className={twMerge(panelStyles, "px-4 py-10 text-center text-soft")}
        >
          Loading {noun}s…
        </div>
      ) : count === 0 && view.page > 1 ? (
        <div className={twMerge(panelStyles, "px-4 py-10 text-center")}>
          <p className="text-soft">This page has no more results.</p>
          <Button type="button" className="mt-3" onClick={() => navigate(sort)}>
            Go to first page
          </Button>
        </div>
      ) : count === 0 ? (
        <p className={twMerge(panelStyles, "px-4 py-10 text-center text-soft")}>
          {view.q || view.filter ? `No ${noun}s match these filters.` : empty}
        </p>
      ) : (
        <>
          <GridList
            className="[--gl-radius:0.75rem] [--gl-ring:var(--color-curtain)]"
            sort={sort}
            onAction={
              openRow ? (id) => router.push(`${path}/${id}`) : undefined
            }
          >
            <GridListContent
              aria-label={`${noun[0].toUpperCase()}${noun.slice(1)}s`}
              className={`${layout} gap-x-3 @lg:gap-x-6`}
            >
              {columns && (
                <GridListHeader>
                  <GridListHeaderRow className="hidden px-4 py-2 @2xl:grid text-sm font-semibold text-soft">
                    {Object.entries(columns).map(([column, label]) => (
                      <GridListColumnHeader
                        key={column}
                        value={column}
                        className="flex items-center gap-1"
                      >
                        {label} {sort.column === column && arrow}
                      </GridListColumnHeader>
                    ))}
                  </GridListHeaderRow>
                </GridListHeader>
              )}
              <GridListBody
                aria-busy={pending}
                className={twJoin(
                  "staff-rows relative gap-y-1 [&>[role=row]]:rounded-xl [&>[role=row]]:border [&>[role=row]]:border-line [&>[role=row]]:bg-card [&>[role=row]]:hover:border-edge refreshing:before:pointer-events-none refreshing:before:absolute refreshing:before:inset-x-0",
                  "refreshing:before:top-0 refreshing:before:h-0.5 refreshing:before:bg-curtain",
                  "motion-safe:refreshing:before:animate-staff-progress motion-safe:refreshing:[&>[role=row]]:opacity-75",
                  "motion-safe:refreshing:[&>[role=row]]:transition-opacity motion-safe:refreshing:[&>[role=row]]:delay-[120ms]",
                )}
              >
                {children}
              </GridListBody>
            </GridListContent>
          </GridList>
          {count > pageSizes[0] && (
            <nav
              aria-label="Pagination"
              className="mt-4 flex flex-wrap items-center justify-center gap-3 text-sm text-soft"
            >
              <label htmlFor={pageSizeId} className="flex items-center gap-1">
                Per page
                <Select
                  id={pageSizeId}
                  className="w-auto py-1 pl-2 pr-1 text-sm"
                  value={view.size}
                  onChange={(event) =>
                    navigate(
                      sort,
                      view.q,
                      view.filter,
                      1,
                      Number(event.currentTarget.value),
                    )
                  }
                >
                  {pageSizes.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </Select>
              </label>
              {pages > 1 && (
                <>
                  <Button
                    type="button"
                    disabled={pending || view.page === 1}
                    onClick={() =>
                      navigate(sort, view.q, view.filter, view.page - 1)
                    }
                  >
                    Previous
                  </Button>
                  <span className="tabular-nums">
                    {pending ? <Updating /> : `Page ${view.page} of ${pages}`}
                  </span>
                  <Button
                    type="button"
                    disabled={pending || view.page === pages}
                    onClick={() =>
                      navigate(sort, view.q, view.filter, view.page + 1)
                    }
                  >
                    Next
                  </Button>
                </>
              )}
            </nav>
          )}
          {view.page === pages && (pages === 1 || !pending) && (
            <p className="mx-auto mt-6 flex max-w-xs items-center justify-center gap-3 text-sm text-soft before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
              {pending ? <Updating /> : "End of list"}
            </p>
          )}
        </>
      )}
    </section>
  );
}
