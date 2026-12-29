"use client";

import { GridListAction } from "@tungv/ui-sdk-grid-list";
import type { ComponentProps, KeyboardEvent } from "react";
import { twMerge } from "tailwind-merge";
import { fieldStyles } from "./styles";

// GridList leaves all arrows to fields. Keep vertical arrows for options,
// but let a closed picker participate in horizontal row navigation.
function moveAcrossRow(event: KeyboardEvent<HTMLSelectElement>) {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
  )
    return;

  const select = event.currentTarget;
  if (CSS.supports("selector(:open)") && select.matches(":open")) return;
  const row = select.closest<HTMLElement>('[data-slot="grid-list-row"]');
  if (!row) return;
  const stops = [
    row,
    ...row.querySelectorAll<HTMLElement>(
      '[data-slot="grid-list-action"], [data-slot="grid-list-check"]',
    ),
  ].filter(
    (el) =>
      !el.matches(":disabled, [aria-disabled=true]") &&
      el.getClientRects().length,
  );
  const index = stops.indexOf(select);
  if (index < 0) return;
  const rtl = getComputedStyle(row).direction === "rtl";
  const step = (event.key === "ArrowRight") === rtl ? -1 : 1;
  event.preventDefault();
  stops[(index + step + stops.length) % stops.length].focus();
}

export function Select({
  grid,
  className,
  onKeyDown,
  ...props
}: ComponentProps<"select"> & { grid?: boolean }) {
  const select = (
    <select
      {...props}
      className={twMerge(fieldStyles, className)}
      onKeyDown={
        grid
          ? (event) => {
              onKeyDown?.(event);
              moveAcrossRow(event);
            }
          : onKeyDown
      }
    />
  );
  return grid ? <GridListAction render={select} /> : select;
}
