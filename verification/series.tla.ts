import { continueDates, dateAt, repeatDates, toRule } from "../src/lib/repeat";

let first = "2027-01-31",
  mode: import("../src/lib/repeat").Repeat = "date",
  n = 1;
export function choose(
  f: "2027-01-31" | "2028-02-29" | "2027-01-29" | "2027-12-31",
  m: "day" | "week" | "fortnight" | "date" | "weekday",
  i: 1 | 2 | 3 | 12 | 52 | 120,
) {
  first = f;
  mode = m;
  n = i;
}
export function consistent() {
  const rule = toRule(first, mode, [1, 3]);
  const dates = repeatDates(first, mode, n + 2, [1, 3]);
  const at = dateAt(rule, n);
  const rest = continueDates(rule, n, toRule(at, mode, rule.weekdays), 3);
  return (
    dates.length === n + 2 &&
    dates[0] === first &&
    dates.every((d, i) => i === 0 || d > dates[i - 1]) &&
    rest.same &&
    String(rest.dates) === String(dates.slice(n - 1))
  );
}
