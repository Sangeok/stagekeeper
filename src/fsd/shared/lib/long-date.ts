const LONG_DATE = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

export function longDate(value: string): string {
  return LONG_DATE.format(new Date(value));
}
