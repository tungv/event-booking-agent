"use client";

import { Calendar, CalendarDay } from "@ui-sdk/react/calendar";
import {
  Checkbox,
  CheckboxGroup,
  CheckboxIndicator,
} from "@ui-sdk/react/checkbox";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { useId, useState } from "react";
import { locale } from "@/lib/format";
import { mostBooked } from "@/lib/repeat";
import { CalendarMonth } from "./calendar-month";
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
  /** The same for slots of one series. */
  series: string | null;
};

/**
 * Pick a day on a calendar, then a time on that day. Submits the slot's id.
 *
 * Only days with seats left can be picked, and picking one also picks its first
 * open time. So there's always a slot chosen, and the calendar follows from it.
 *
 * With `several`, they can add the dates it repeats on after that. Each one is
 * submitted as another value with the same name.
 */
export function TimeSlotPicker({
  name,
  label,
  slots,
  timeZone,
  held,
  several = false,
}: {
  name: string;
  label: string;
  /** Earliest first. */
  slots: TimeSlot[];
  /** Where the event is. Decides which day is today. */
  timeZone: string;
  /** The slot they already have, which they can keep even if it's full. */
  held?: string;
  several?: boolean;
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
  const repeats =
    several && shown.series
      ? slots
          .slice(slots.indexOf(shown) + 1)
          .filter((slot) => slot.series === shown.series)
      : [];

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
            <CalendarMonth
              day={(date) => {
                const times = on(date);
                return (
                  <CalendarDay
                    value={date}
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
            />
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
      {repeats.length > 0 && (
        <MoreDates name={name} slots={repeats} usualTime={shown.time} />
      )}
      <FieldNote name={name} />
    </fieldset>
  );
}

/** The dates a slot repeats on. None are picked until they ask for them. */
function MoreDates({
  name,
  slots,
  usualTime,
}: {
  name: string;
  slots: TimeSlot[];
  /** Of the slot they picked. Those at another time say so. */
  usualTime: string;
}) {
  const id = useId();
  const [picked, setPicked] = useState<string[]>([]);
  // Leaves out what sold out, or came before the first date, since it was picked.
  const open = slots.filter((slot) => slot.remaining > 0).map(({ id }) => id);
  const chosen = picked.filter((slot) => open.includes(slot));

  return (
    <details className="mt-4 rounded-lg border border-edge text-sm">
      <summary
        id={`${id}-label`}
        className="rounded-lg px-3 py-2.5 font-medium"
      >
        {chosen.length === 0
          ? "Book more dates"
          : `And ${chosen.length} more ${chosen.length === 1 ? "date" : "dates"}`}
      </summary>
      <div className="border-t border-line">
        <p className="px-3 pt-2.5 text-[0.8125rem] text-soft">
          The same seats on each date. You get a booking for every one, so you
          can still change or cancel them separately.
          {open.length >= mostBooked &&
            ` You can book ${mostBooked} dates at once.`}
        </p>
        <CheckboxGroup
          name={name}
          value={chosen}
          onValueChange={setPicked}
          allValues={open}
          aria-labelledby={`${id}-label`}
          className="grid gap-0 py-1.5"
        >
          {/* Together with the date they picked first, that's one more. */}
          {open.length > 1 && open.length < mostBooked && (
            // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox is one
            <label className="flex items-center gap-3 px-3 py-1.5 font-medium">
              <Checkbox parent>
                <CheckboxIndicator />
              </Checkbox>
              All {open.length} of these
            </label>
          )}
          {/* Cuts a row in half, to show that there are more. */}
          <div className="grid max-h-60 overflow-y-auto">
            {slots.map((slot) => (
              // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox is one
              <label
                key={slot.id}
                className="flex items-center gap-3 px-3 py-1.5 has-data-disabled:cursor-default has-data-disabled:text-soft"
              >
                <Checkbox value={slot.id} disabled={slot.remaining === 0}>
                  <CheckboxIndicator />
                </Checkbox>
                <span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-3">
                  {slot.time === usualTime
                    ? slot.date
                    : `${slot.date}, ${slot.time}`}
                  <span className="text-[0.8125rem]">
                    <SeatsLeft
                      remaining={slot.remaining}
                      capacity={slot.capacity}
                    />
                  </span>
                </span>
              </label>
            ))}
          </div>
        </CheckboxGroup>
      </div>
    </details>
  );
}
