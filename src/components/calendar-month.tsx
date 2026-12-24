"use client";

import {
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
} from "@ui-sdk/react/calendar";
import type { ReactNode } from "react";

/** What goes inside a Calendar or a DatePickerContent: a month at a time. */
export function CalendarMonth({
  day = (date) => <CalendarDay value={date} />,
}: {
  /** Draws a day, like "2027-01-08". */
  day?: (date: string) => ReactNode;
}) {
  return (
    <>
      {/* Without an icon of our own, the buttons show two. */}
      <CalendarPrevious>
        <Chevron d="M10 3 5 8l5 5" />
      </CalendarPrevious>
      <CalendarHeading render={<p />} />
      <CalendarNext>
        <Chevron d="m6 3 5 5-5 5" />
      </CalendarNext>
      <CalendarGrid className="w-full table-fixed border-separate border-spacing-0.5">
        <CalendarWeekdays>
          {(index) => <CalendarWeekday index={index} />}
        </CalendarWeekdays>
        <CalendarWeeks>{(cell) => day(cell.date)}</CalendarWeeks>
      </CalendarGrid>
    </>
  );
}

function Chevron({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}
