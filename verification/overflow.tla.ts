import { repeatDates } from "../src/lib/repeat";

let first = "2027-12-31";
export function schedule(date: "2027-12-31" | "9999-12-31") {
  first = date;
}
export function validDates() {
  const dates = repeatDates(first, "day", 2);
  if (first === "9999-12-31") return dates.length === 1 && dates[0] === first;
  return dates[1] > dates[0] && /^\d{4}-\d{2}-\d{2}$/.test(dates[1]);
}
