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
