/** Milliseconds that `timeZone` is ahead of UTC at a given instant. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(instant));
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  const wallClock = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return wallClock - Math.floor(instant / 1000) * 1000;
}

/** Reads a `datetime-local` value ("2027-01-08T19:00") as a time in `timeZone`. */
export function fromLocalInput(value: string, timeZone: string): Date {
  const wallClock = Date.parse(`${value}Z`);
  if (Number.isNaN(wallClock)) return new Date(Number.NaN);
  // The offset depends on the answer, so guess, then correct once for DST.
  const guess = wallClock - offsetAt(wallClock, timeZone);
  return new Date(wallClock - offsetAt(guess, timeZone));
}

/** The inverse, for a `datetime-local` input's value. */
export function toLocalInput(date: Date, timeZone: string): string {
  const shifted = new Date(date.getTime() + offsetAt(date.getTime(), timeZone));
  return shifted.toISOString().slice(0, 16);
}

/** The date it is in `timeZone`, like "2027-01-08". */
export function today(timeZone: string, now = new Date()): string {
  return toLocalInput(now, timeZone).slice(0, 10);
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Like "GMT+7", as of now. Empty if there's no such time zone. */
export function offsetName(timeZone: string): string {
  if (!isTimeZone(timeZone)) return "";
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    timeZoneName: "shortOffset",
  }).formatToParts();
  return parts.find((part) => part.type === "timeZoneName")?.value ?? "";
}
