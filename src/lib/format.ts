export const locale = "en-AU";

export const formatCount = new Intl.NumberFormat(locale).format;

function fractionDigits(currency: string): number {
  return (
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2
  );
}

/** What something costs. */
export function formatMoney(minor: number, currency: string): string {
  return minor === 0 ? "Free" : formatAmount(minor, currency);
}

/** A sum of money, which can be nothing at all. */
export function formatAmount(minor: number, currency: string): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
  }).format(minor / 10 ** fractionDigits(currency));
}

export function toMinor(major: number, currency: string): number {
  return Math.round(major * 10 ** fractionDigits(currency));
}

export function toMajor(minor: number, currency: string): number {
  return minor / 10 ** fractionDigits(currency);
}

export function formatDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function formatTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function formatSession(
  session: { startsAt: Date; endsAt: Date },
  timeZone: string,
): string {
  return `${formatDate(session.startsAt, timeZone)}, ${formatTime(session.startsAt, timeZone)} – ${formatTime(session.endsAt, timeZone)}`;
}

export function dateParts(date: Date, timeZone: string) {
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone, ...options }).format(date);
  return {
    weekday: part({ weekday: "short" }),
    day: part({ day: "numeric" }),
    month: part({ month: "short" }),
  };
}

export function seats(count: number): string {
  return `${count} ${count === 1 ? "seat" : "seats"}`;
}

/** "Booking" or "3 bookings", to start a sentence about what was done to them. */
export function counted(what: string, count: number): string {
  return count === 1
    ? what[0].toUpperCase() + what.slice(1)
    : `${count} ${what}s`;
}

/** In lower case too, since "Đ" is a letter of its own and not an accent. */
export function withoutAccents(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

export function slugify(value: string): string {
  return withoutAccents(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}
