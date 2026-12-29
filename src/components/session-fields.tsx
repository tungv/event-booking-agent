"use client";

import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  DatePicker,
  DatePickerContent,
  DatePickerInput,
  DatePickerTrigger,
} from "@ui-sdk/react/date-picker";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { NumberInput, NumberInputControl } from "@ui-sdk/react/number-input";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { TimeInput } from "@ui-sdk/react/time-input";
import { use, useState } from "react";
import { twMerge } from "tailwind-merge";
import { fieldStyles } from "@/components/styles";
import { formatDate, formatTime, locale } from "@/lib/format";
import { fromLocalInput } from "@/lib/time";
import { CalendarMonth } from "./calendar-month";
import { FieldNote, FormContext, TextField } from "./form";
import { type InSeries, RepeatFields } from "./repeat-fields";

const usualDurations = [
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 h" },
  { minutes: 90, label: "1.5 h" },
  { minutes: 120, label: "2 h" },
  { minutes: 180, label: "3 h" },
];

/**
 * When a session starts, how long it takes and how many seats it has. Submits
 * `startsAt` like a `datetime-local` input would, `duration` in minutes, and
 * `capacity`. With `repeats`, also what RepeatFields submits. With `series` too,
 * but only along with `later`, which they have to check first.
 */
export function SessionFields({
  timeZone,
  startsAt = "",
  duration = 120,
  capacity = 12,
  min,
  optional = false,
  repeats = false,
  series,
}: {
  /** Where the event is. The date and time are read there. */
  timeZone: string;
  /** Like "2027-01-08T19:00". */
  startsAt?: string;
  duration?: number;
  capacity?: number;
  /** The first date that can be picked, like "2027-01-08". */
  min?: string;
  /** Submits an empty `startsAt` if there's no date. */
  optional?: boolean;
  /** Lets them add more sessions like it on other dates. */
  repeats?: boolean;
  /** Lets them change the sessions after it too. `later` is how many there are. */
  series?: InSeries & { later: number };
}) {
  const { fieldErrors } = use(FormContext);
  const [date, setDate] = useState(startsAt.slice(0, 10) || null);
  const [time, setTime] = useState(startsAt.slice(11) || null);
  const [minutes, setMinutes] = useState<number | null>(duration);
  const [later, setLater] = useState(false);
  const invalid = fieldErrors.startsAt ? true : undefined;
  // Later ones that were cancelled or detached. They count, but don't change.
  const kept = series ? series.times - series.index - series.later : 0;

  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <div className="grid grid-cols-2 gap-4">
          <Field invalid={invalid} className="gap-1.5">
            <FieldLabel className="text-sm font-medium">Date</FieldLabel>
            <DatePicker
              value={date}
              onValueChange={(next) => {
                setDate(next as string | null);
                // Without a date there's no session to have a time.
                if (!next && optional) setTime(null);
              }}
              min={min}
              timeZone={timeZone}
              locale={locale}
              // Browsers disagree on where the week starts in a locale.
              weekStartsOn={1}
              required={!optional || time !== null}
              className="w-full"
            >
              <DatePickerInput
                placeholder="dd/mm/yyyy"
                className={twMerge(fieldStyles, "h-auto")}
              />
              <DatePickerTrigger />
              <DatePickerContent className="w-76">
                <CalendarMonth />
              </DatePickerContent>
            </DatePicker>
          </Field>
          <Field invalid={invalid} className="gap-1.5">
            <FieldLabel className="text-sm font-medium">Start time</FieldLabel>
            <TimeInput
              value={time}
              onValueChange={setTime}
              locale={locale}
              required={!optional || date !== null}
              className={twMerge(fieldStyles, "h-auto")}
            />
          </Field>
        </div>
        {/* Half of it is still sent, so the server can say what's missing. */}
        <input
          type="hidden"
          name="startsAt"
          value={date || time ? `${date ?? ""}T${time ?? ""}` : ""}
        />
        <FieldNote name="startsAt" />
      </div>

      <div className="grid gap-1.5">
        <Field
          invalid={fieldErrors.duration ? true : undefined}
          className="gap-1.5"
        >
          <FieldLabel className="text-sm font-medium">
            Duration in minutes
          </FieldLabel>
          <div className="flex flex-wrap items-center gap-2">
            <NumberInput
              name="duration"
              value={minutes}
              onValueChange={setMinutes}
              min={5}
              max={60 * 24 * 14}
              largeStep={15}
              locale={locale}
              required
            >
              <NumberInputControl
                className={twMerge(fieldStyles, "h-auto w-24 text-start")}
              />
            </NumberInput>
            <SegmentedControl
              aria-label="Usual durations"
              value={minutes === null ? null : String(minutes)}
              onValueChange={(next) => {
                if (next) setMinutes(Number(next));
              }}
            >
              <SegmentedControlIndicator />
              {usualDurations.map((usual) => (
                <SegmentedControlItem
                  key={usual.minutes}
                  value={String(usual.minutes)}
                  className="h-8.5"
                >
                  {usual.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          </div>
        </Field>
        <FieldNote name="duration" />
        {/* The server and the browser can write a time slightly differently. */}
        <output
          suppressHydrationWarning
          className="text-[0.8125rem] text-soft empty:hidden"
        >
          {date && time && minutes
            ? timespan(`${date}T${time}`, minutes, timeZone)
            : null}
        </output>
      </div>

      <TextField
        name="capacity"
        label="Seats"
        type="number"
        min={1}
        defaultValue={capacity}
        required
        className="w-24"
      />

      {repeats && <RepeatFields date={date} />}
      {series && (
        <div className="grid gap-1.5">
          {/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox is one */}
          <label className="flex items-center gap-2 text-sm font-medium">
            <Checkbox
              name="later"
              checked={later}
              onCheckedChange={(checked) => setLater(checked === true)}
            >
              <CheckboxIndicator />
            </Checkbox>
            {series.endless
              ? "Also change all later sessions it repeats on"
              : series.later === 0
                ? "Add more sessions to its series"
                : series.later === 1
                  ? "Also change the later session it repeats on"
                  : `Also change the ${series.later} later sessions it repeats on`}
          </label>
          <p className="text-[0.8125rem] text-soft">
            {later
              ? "Bookings move along with their session. Nobody gets a message about it, so tell them yourself."
              : "If you don’t, this session is on its own from now on, and changes to its series skip it."}
            {later &&
              kept > 0 &&
              (kept === 1
                ? " One that was cancelled or changed on its own stays as it is."
                : ` The ${kept} that were cancelled or changed on their own stay as they are.`)}
          </p>
        </div>
      )}
      {series && later && <RepeatFields date={date} series={series} />}
    </div>
  );
}

/** "Fri, 8 Jan 2027, 7:00 pm – 9:00 pm", with the last day if it's another. */
function timespan(startsAt: string, minutes: number, timeZone: string) {
  const start = fromLocalInput(startsAt, timeZone);
  const end = new Date(start.getTime() + minutes * 60_000);
  const [first, last] = [start, end].map((at) => formatDate(at, timeZone));
  return `${first}, ${formatTime(start, timeZone)} – ${last === first ? "" : `${last}, `}${formatTime(end, timeZone)}`;
}
