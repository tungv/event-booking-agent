"use client";

import {
  Checkbox,
  CheckboxGroup,
  CheckboxIndicator,
} from "@ui-sdk/react/checkbox";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
} from "@ui-sdk/react/number-input";
import { useId, useState } from "react";
import { dateParts, formatDate, locale } from "@/lib/format";
import {
  continueDates,
  monthsAhead,
  mostDates,
  type Repeat,
  type Rule,
  repeatDates,
  repeats,
  toRule,
  weekdayOf,
} from "@/lib/repeat";
import { FieldNote, SelectField } from "./form";

const week = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
];

/** A series, and which of its sessions this is about, counting from 1. */
export type InSeries = Rule & {
  index: number;
  times: number;
  endless: boolean;
};

/**
 * Whether a session repeats, and which dates that makes. Submits `repeat`, which
 * is empty if it doesn't, `ends`, `times` unless it never does, and `weekdays` for
 * weekly ones.
 *
 * With `series`, how that goes on from one of its sessions. `times` counts from
 * there, and can only go up from what it is, which is submitted as `planned`.
 */
export function RepeatFields({
  date,
  series,
}: {
  /** Of the first session, like "2027-01-08", once it's picked. */
  date: string | null;
  series?: InSeries;
}) {
  const id = useId();
  const least = series ? series.times - series.index + 1 : 2;
  const [repeat, setRepeat] = useState<Repeat | "">(series?.repeat ?? "");
  const [times, setTimes] = useState<number | null>(series ? least : 8);
  const [endless, setEndless] = useState(series?.endless ?? false);
  const [extraDays, setExtraDays] = useState<string[]>(() =>
    (series?.weekdays ?? [])
      .filter((day) => !date || day !== weekdayOf(date))
      .map(String),
  );
  const weekly = repeat === "week" || repeat === "fortnight";
  // The first session's own day is always one of them.
  const firstDay = date ? [String(weekdayOf(date))] : [];
  const datesOf = (rule: Rule, times: number) =>
    series
      ? continueDates(series, series.index, rule, times).dates
      : repeatDates(rule.firstDate, rule.repeat, times, rule.weekdays);
  // The first few are enough to see how it goes on.
  const shown = endless ? 3 : times;
  const dates =
    date && repeat && shown
      ? datesOf(toRule(date, repeat, extraDays.map(Number)), shown)
      : [];

  return (
    <div className="grid gap-4">
      <SelectField
        name="repeat"
        label="Repeat"
        defaultValue={series?.repeat}
        onChange={(event) => setRepeat(event.target.value as Repeat | "")}
      >
        {!series && <option value="">Doesn’t repeat</option>}
        {Object.entries(repeats).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>

      {weekly && (
        <div className="grid gap-1.5">
          <p id={`${id}-days`} className="text-sm font-medium">
            On
          </p>
          <CheckboxGroup
            name="weekdays"
            aria-labelledby={`${id}-days`}
            value={[...new Set([...firstDay, ...extraDays])]}
            onValueChange={(next) =>
              setExtraDays(next.filter((day) => !firstDay.includes(day)))
            }
            className="flex flex-wrap gap-2"
          >
            {week.map(({ day, label }) => (
              // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox is one
              <label
                key={day}
                className="flex items-center gap-2 rounded-lg border border-edge px-2.5 py-1.5 text-sm has-data-checked:border-curtain has-data-checked:bg-curtain-wash has-data-disabled:cursor-default"
              >
                <Checkbox
                  value={String(day)}
                  disabled={firstDay.includes(String(day))}
                >
                  <CheckboxIndicator />
                </Checkbox>
                {label}
              </label>
            ))}
          </CheckboxGroup>
        </div>
      )}

      {repeat && (
        <SelectField
          name="ends"
          label="Ends"
          defaultValue={series?.endless ? "never" : "after"}
          onChange={(event) => setEndless(event.target.value === "never")}
        >
          <option value="after">After a number of sessions</option>
          <option value="never">Never</option>
        </SelectField>
      )}

      {repeat && (
        <div className="grid gap-1.5">
          {!endless && (
            <Field className="gap-1.5">
              <FieldLabel className="text-sm font-medium">
                {series
                  ? "Number of sessions, from this one on"
                  : "Number of sessions"}
              </FieldLabel>
              <NumberInput
                name="times"
                value={times}
                onValueChange={setTimes}
                min={least}
                max={Math.max(least, mostDates)}
                locale={locale}
                required
              >
                <NumberInputGroup>
                  <NumberInputDecrement aria-label="One session fewer" />
                  <NumberInputControl />
                  <NumberInputIncrement aria-label="One session more" />
                </NumberInputGroup>
              </NumberInput>
            </Field>
          )}
          <FieldNote name="times" />
          <output className="text-[0.8125rem] text-soft">
            {dates.length === 0
              ? "Pick the first date to see the others."
              : endless
                ? `${dates.map(short).join(", ")} and so on. Customers can book up to ${monthsAhead} months ahead, and new dates are added every day.`
                : inWords(dates)}
          </output>
        </div>
      )}
      {series && <input type="hidden" name="planned" value={least} />}
      <FieldNote name="repeat" />
    </div>
  );
}

/** "Fri 8 Jan" */
function short(date: string): string {
  const { weekday, day, month } = dateParts(new Date(date), "UTC");
  return `${weekday} ${day} ${month}`;
}

/** "Fri 8 Jan, Fri 15 Jan, Fri 22 Jan and 5 more, until Fri, 26 Feb 2027." */
function inWords(dates: string[]): string {
  const shown = dates.length > 4 ? dates.slice(0, 3) : dates.slice(0, -1);
  const more = dates.length - shown.length;
  const first = shown.map(short);
  const last = formatDate(new Date(dates[dates.length - 1]), "UTC");
  if (dates.length === 1) return `${last}.`;
  return more > 1
    ? `${first.join(", ")} and ${more} more, until ${last}.`
    : `${first.join(", ")} and ${last}.`;
}
