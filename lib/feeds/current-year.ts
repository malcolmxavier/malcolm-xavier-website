// ─────────────────────────────────────────────────────────────────
// current-year — what "this year" means on /films and /television.
//
// Every "N in {year}", "new this year", and "Best of {year}" surface
// asks one question: which calendar year is it right now? The answer
// is the owner's calendar, in the owner's own time zone (Los Angeles), not
// the server's and not UTC. Asking UTC made the year roll over at
// 4 pm Pacific on Dec 31, so the site announced the new year eight
// hours early and showed an empty one all evening.
//
// Client-safe: no server imports, and the zone is passed to Intl
// explicitly, so Vercel (which runs in UTC), a laptop, and a browser
// in any zone all agree.
// ─────────────────────────────────────────────────────────────────

/** The owner's home time zone, which decides when a new year starts. */
export const OWNER_TIME_ZONE = "America/Los_Angeles";

// Built once and reused: constructing an Intl formatter costs far
// more than calling one.
const YEAR_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: OWNER_TIME_ZONE,
  year: "numeric",
});
const MONTH_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: OWNER_TIME_ZONE,
  month: "numeric",
});

/**
 * The calendar year it is in Los Angeles at `now` (default: this
 * moment). 4:30 pm Pacific on Dec 31 is already Jan 1 in UTC, and this
 * still answers the old year until Pacific midnight.
 */
export function currentLocalYear(now: Date = new Date()): number {
  return Number(YEAR_FORMATTER.format(now));
}

/**
 * The month it is in Los Angeles at `now`, counted from 0 (January)
 * like Date#getMonth, so a chart asking "has this month happened yet
 * this year?" agrees with currentLocalYear about what "now" is.
 */
export function currentLocalMonth(now: Date = new Date()): number {
  return Number(MONTH_FORMATTER.format(now)) - 1;
}

// "en-CA" formats a date as YYYY-MM-DD, the same shape as every
// watchedDate in the snapshots, so the two compare as plain strings.
const ISO_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: OWNER_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Today's date in Los Angeles at `now`, as YYYY-MM-DD. At 4:30 pm
 * Pacific on Dec 31 this still answers Dec 31, though UTC has already
 * moved on to Jan 1.
 */
export function localIsoDate(now: Date = new Date()): string {
  return ISO_DATE_FORMATTER.format(now);
}

/**
 * The first calendar day inside the rolling "Past 12 months" window,
 * as YYYY-MM-DD, judged on the owner's Los Angeles calendar.
 *
 * The window is the year that ends today: it starts the day after this
 * date one year ago. On Jan 1, 2027 it starts Jan 2, 2026, so Jan 1,
 * 2026 (a full year ago) is out and today is in. A watch qualifies when
 * its watchedDate is on or after the returned day, and because both are
 * YYYY-MM-DD strings the comparison is a plain string comparison—no
 * clock time, no server time zone, no UTC midnight to trip over.
 *
 * Feb 29 has no twin a year later or earlier, so on Feb 29 the window
 * starts Mar 1 of last year (the day after Feb 28).
 */
export function twelveMonthWindowStart(now: Date = new Date()): string {
  const [y, m, d] = localIsoDate(now).split("-").map(Number);
  // Same month and day, one year back. Date.UTC rolls an impossible
  // Feb 29 over to Mar 1, so clamp to the last real day of that month
  // first, then step forward one day to the window's first day.
  const lastDayOfMonth = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  const oneYearAgo = Date.UTC(y - 1, m - 1, Math.min(d, lastDayOfMonth));
  const start = new Date(oneYearAgo + 24 * 60 * 60 * 1000);
  return start.toISOString().slice(0, 10);
}
