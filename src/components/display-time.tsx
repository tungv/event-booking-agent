type Props = {
  value: Date | string | number;
  locale?: string;
  options?: Intl.DateTimeFormatOptions;
};

/** Omit locale and options for timestamps shown only after a client interaction. */
export function DisplayTime({ value, locale, options }: Props) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return (
    <time dateTime={date.toISOString()}>
      {date.toLocaleString(locale, options)}
    </time>
  );
}
