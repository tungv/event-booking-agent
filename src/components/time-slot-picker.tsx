"use client";

import {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
} from "@ui-sdk/react/calendar";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { useId, useState } from "react";
import { locale } from "@/lib/format";
import { FieldNote } from "./form";
import { SeatsLeft } from "./status";

export type TimeSlot = {
  id: string;
  /** Its date where the event is, like "2027-01-08". */
  day: string;
  /** The same date, to read: "Fri, 8 Jan 2027". */
  date: string;
  /** Like "7:00 pm – 9:00 pm". */
  time: string;
  remaining: number;
  capacity: number;
};

/**
 * Pick a day on a calendar, then a time on that day. Submits the slot's id.
 *
 * Only days with seats left can be picked, and picking one also picks its first
 * open time. So there's always a slot chosen, and the calendar follows from it.
 */
export function TimeSlotPicker({
  name,
  label,
  slots,
  timeZone,
  held,
}: {
  name: string;
  label: string;
  /** Earliest first. */
  slots: TimeSlot[];
  /** Where the event is. Decides which day is today. */
  timeZone: string;
  /** The slot they already have, which they can keep even if it's full. */
  held?: string;
}) {
  const id = useId();
  const isOpen = (slot: TimeSlot) => slot.remaining > 0 || slot.id === held;
  const firstOpen = (among: TimeSlot[]) => among.find(isOpen);
  const on = (day: string) => slots.filter((slot) => slot.day === day);

  const [picked, setPicked] = useState(held ?? firstOpen(slots)?.id);
  // Seats can run out, and sessions can go, while the page is open. Then
  // nothing is chosen until they pick again, rather than something they didn't.
  const shown = slots.find((slot) => slot.id === picked) ?? firstOpen(slots);
  const chosen = shown?.id === picked && shown && isOpen(shown) ? picked : null;
  if (!shown) return null;

  const first = slots[0].day;
  const last = slots[slots.length - 1].day;

  return (
    <fieldset className="@container min-w-0">
      <legend className="mb-2 text-sm font-medium">{label}</legend>
      <div className="grid gap-4 @xl:grid-cols-[19rem_minmax(0,1fr)] @xl:gap-6">
        {first !== last && (
          <Calendar
            value={shown.day}
            onValueChange={(day) => {
              const slot = firstOpen(on(day as string));
              if (slot) setPicked(slot.id);
            }}
            min={first}
            max={last}
            unavailable={(day) => !firstOpen(on(day))}
            timeZone={timeZone}
            locale={locale}
            // Browsers disagree on where the week starts in a locale.
            weekStartsOn={1}
            className="grid content-start border-0 p-0"
          >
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
              <CalendarWeeks>
                {(cell) => {
                  const times = on(cell.date);
                  return (
                    <CalendarDay
                      value={cell.date}
                      className={
                        firstOpen(times)
                          ? "h-10 bg-curtain-wash font-semibold text-curtain not-data-selected:hover:bg-curtain/20 data-selected:bg-curtain data-selected:text-white"
                          : `h-10 cursor-default ${times.length > 0 ? "" : "no-underline"}`
                      }
                      title={
                        times.length > 0 && !firstOpen(times)
                          ? "Sold out"
                          : undefined
                      }
                    />
                  );
                }}
              </CalendarWeeks>
            </CalendarGrid>
          </Calendar>
        )}
        <div className="grid content-start gap-2">
          <p
            id={`${id}-day`}
            aria-live="polite"
            className="text-sm font-medium"
          >
            {shown.date}
          </p>
          <RadioGroup
            name={name}
            value={chosen}
            onValueChange={(next) => {
              if (next) setPicked(next);
            }}
            required
            aria-labelledby={`${id}-day`}
          >
            {on(shown.day).map((slot) => (
              // biome-ignore lint/a11y/noLabelWithoutControl: Radio is one
              <label
                key={slot.id}
                className="flex items-center gap-3 rounded-lg border border-edge px-3 py-2.5 text-sm has-data-checked:border-curtain has-data-checked:bg-curtain-wash has-data-disabled:cursor-default has-data-disabled:border-line has-data-disabled:text-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-curtain"
              >
                <Radio
                  value={slot.id}
                  disabled={!isOpen(slot)}
                  className="focus-visible:outline-none"
                >
                  <RadioIndicator />
                </Radio>
                <span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">{slot.time}</span>
                  <span className="text-[0.8125rem]">
                    <SeatsLeft
                      remaining={slot.remaining}
                      capacity={slot.capacity}
                    />
                  </span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </div>
      </div>
      <FieldNote name={name} />
    </fieldset>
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
