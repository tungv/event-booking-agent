/** How often a session can repeat. */
export const repeats = {
  day: "Every day",
  week: "Every week",
  fortnight: "Every 2 weeks",
  date: "Every month, on the same date",
  weekday: "Every month, on the same weekday",
} as const;
export type Repeat = keyof typeof repeats;

/** More than two years of weekly sessions. Nobody can add more at once. */
export const mostDates = 120;
/** How far ahead customers can book something that repeats without an end. */
export const monthsAhead = 3;
/** A year of weekly sessions. Nobody can book more at once. */
export const mostBooked = 52;

const day = 24 * 60 * 60 * 1000;

/** What decides the dates of a series. */
export type Rule = {
  /** Like "2027-01-08". */
  firstDate: string;
  repeat: Repeat;
  /** For weekly ones, every day it's on. Sunday is 0. */
  weekdays: number[];
};

/** The day of the week of a date like "2027-01-08". Sunday is 0. */
export const weekdayOf = (date: string) => new Date(date).getUTCDay();

/**
 * The first `times` dates of something that repeats, from `first` on. Dates look
 * like "2027-01-08" and have no time zone, so a session that repeats starts at the
 * same local time after the clocks change.
 */
export function repeatDates(
  first: string,
  repeat: Repeat,
  times: number,
  /** For weekly ones, the days besides that of `first`. Sunday is 0. */
  weekdays: number[] = [],
): string[] {
  const dates =
    repeat === "date" || repeat === "weekday"
      ? monthly(first, repeat, times)
      : weekly(
          first,
          repeat === "fortnight" ? 2 : 1,
          times,
          repeat === "day" ? [0, 1, 2, 3, 4, 5, 6] : weekdays,
        );
  // Calendar inputs support four-digit years. Stop before expanded ISO years.
  return dates
    .filter((date) => date < Date.UTC(10000, 0, 1))
    .map((date) => new Date(date).toISOString().slice(0, 10));
}

/** The same dates always make the same rule, so that two can be compared. */
export function toRule(
  firstDate: string,
  repeat: Repeat,
  /** Besides the day of `firstDate`. Only weekly ones use them. */
  weekdays: number[] = [],
): Rule {
  const weekly = repeat === "week" || repeat === "fortnight";
  const days = new Set([weekdayOf(firstDate), ...weekdays]);
  return {
    firstDate,
    repeat,
    weekdays: weekly ? [...days].sort((a, b) => a - b) : [],
  };
}

/** The date of a session in a series, counting from 1. */
export const dateAt = ({ firstDate, repeat, weekdays }: Rule, index: number) =>
  repeatDates(firstDate, repeat, index, weekdays)[index - 1];

/** The last day that can be booked of something that repeats without an end. */
export const bookableUntil = (today: string) =>
  repeatDates(today, "date", monthsAhead + 1)[monthsAhead];

/** The dates of a series up to a day, after the first `have`. At most `mostDates`. */
export const datesUntil = (
  { firstDate, repeat, weekdays }: Rule,
  until: string,
  have = 0,
) =>
  repeatDates(firstDate, repeat, have + mostDates, weekdays)
    .slice(have)
    .filter((date) => date <= until);

/**
 * The dates of a series from session `index` on, if `wanted` is the rule from
 * there. Also says whether that's just the rule it already had. Then they still
 * count from its first date: after 31 January and 28 February comes 31 March.
 */
export function continueDates(
  current: Rule,
  index: number,
  wanted: Rule,
  times: number,
): { same: boolean; dates: string[] } {
  const same =
    wanted.repeat === current.repeat &&
    wanted.firstDate === dateAt(current, index) &&
    String(wanted.weekdays) === String(current.weekdays);
  const { firstDate, repeat, weekdays } = same ? current : wanted;
  const before = same ? index - 1 : 0;
  return {
    same,
    dates: repeatDates(firstDate, repeat, before + times, weekdays).slice(
      before,
    ),
  };
}

function weekly(
  first: string,
  every: number,
  times: number,
  weekdays: number[],
): number[] {
  const start = Date.parse(first);
  const days = new Set([weekdayOf(first), ...weekdays]);
  // Weeks start on Monday, as in the calendars.
  const monday = start - ((weekdayOf(first) + 6) % 7) * day;
  const dates: number[] = [];
  for (let date = start; dates.length < times; date += day) {
    const week = Math.floor((date - monday) / (7 * day));
    if (week % every === 0 && days.has(new Date(date).getUTCDay())) {
      dates.push(date);
    }
  }
  return dates;
}

function monthly(
  first: string,
  same: "date" | "weekday",
  times: number,
): number[] {
  const [year, month, date] = first.split("-").map(Number);
  // The second Friday, for example. There isn't always a fifth: that's the last.
  const nth = Math.ceil(date / 7);
  return Array.from({ length: times }, (_, index) => {
    const at = (date: number) => Date.UTC(year, month - 1 + index, date);
    const last = new Date(Date.UTC(year, month + index, 0)).getUTCDate();
    // On the 31st means on the last day of a shorter month.
    if (same === "date") return at(Math.min(date, last));
    const offset = (weekdayOf(first) - new Date(at(1)).getUTCDay() + 7) % 7;
    const wanted = 1 + offset + (nth - 1) * 7;
    return at(wanted > last ? wanted - 7 : wanted);
  });
}
