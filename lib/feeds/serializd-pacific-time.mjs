// ─────────────────────────────────────────────────────────────────
// Serializd timestamps → Pacific wall-clock time.
//
// Serializd hands back every log's `backdate` (our `watchedDate`)
// and `dateAdded` (our `reviewDate`) as a UTC instant, e.g.
// "2026-03-04T06:30:00Z". The site reads those strings by slicing
// the first ten characters and by calling getUTC* on them, so a log
// written at 10:30pm in Los Angeles was being filed under the next
// day (and a New Year's Eve log under the next year).
//
// The owner's rule (decided 2026-12-29): every television log is
// dated where he lives, in Pacific time, daylight saving included.
// Rather than teach every consumer about time zones, the loader
// rewrites each timestamp ONCE, at load, into the Pacific wall-clock
// time — and keeps the same "YYYY-MM-DDTHH:MM:SSZ" notation. So the
// example above becomes "2026-03-03T22:30:00Z". Every existing
// reader (.slice(0, 10), startsWith(year), localeCompare,
// getUTCDay/getUTCMonth) then sees the Pacific date with no change.
//
// Read that carefully: after load the trailing "Z" is a lie on
// purpose. These strings are Pacific wall-clock times written in UTC
// notation, not true UTC instants. Anything that needs the real
// instant (there is nothing on the site today) must read the raw
// fixture instead.
//
// The fixture on disk stays raw UTC. The incremental refresh and the
// cron routes compare against Serializd's own values, so converting
// at load rather than at write keeps them talking the API's language.
//
// Plain .mjs so build-time scripts can share the one implementation.
// It never uses the server's local time zone: the conversion goes
// through Intl with an explicit zone, so Vercel (UTC) and a laptop
// in Los Angeles produce identical output.
// ─────────────────────────────────────────────────────────────────

/** The zone every television log is filed under. */
export const TV_LOG_TIME_ZONE = "America/Los_Angeles";

// Built once and reused: constructing an Intl formatter is far more
// expensive than calling one, and the loader converts ~3,000 strings.
// `hourCycle: "h23"` keeps midnight as "00" (the "h24" default some
// engines pick would print "24" for midnight).
const FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: TV_LOG_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/**
 * Rewrite one UTC ISO timestamp as Pacific wall-clock time in the
 * same "YYYY-MM-DDTHH:MM:SSZ" shape.
 *
 * Anything that isn't a parseable timestamp (empty string, null,
 * garbage) comes back unchanged, so a missing date stays missing
 * rather than turning into "Invalid Date".
 *
 * @template T
 * @param {T} iso
 * @returns {T}
 */
export function toPacificWallClock(iso) {
  if (typeof iso !== "string" || iso === "") return iso;
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return iso;
  // formatToParts hands back each field separately, which avoids
  // depending on how a locale happens to punctuate a date.
  /** @type {Record<string, string>} */
  const parts = {};
  for (const p of FORMATTER.formatToParts(instant)) parts[p.type] = p.value;
  return /** @type {T} */ (
    /** @type {unknown} */ (
      `${parts.year}-${parts.month}-${parts.day}` +
        `T${parts.hour}:${parts.minute}:${parts.second}Z`
    )
  );
}

/**
 * Convert every Serializd timestamp on a list of shows, in place:
 * each review's `watchedDate` and `reviewDate`, then the show's
 * `latestActivityDate`, which the snapshot writer derived from the
 * raw `reviewDate`s and so has to be rebuilt from the converted ones
 * (it is the latest `reviewDate` on the show, the same rule the
 * writer uses).
 *
 * Deliberately NOT re-sorted: the snapshot writer ordered reviews
 * and shows by the true instants, which is the correct order. The
 * conversion preserves that order everywhere except the one hour a
 * year when clocks fall back and 1:30am happens twice; re-sorting by
 * the converted strings would scramble exactly those.
 *
 * `watchedYearSet` and the summary also depend on these dates; the
 * loader rebuilds both right after this runs.
 *
 * @param {Array<{
 *   reviews: Array<{ watchedDate: string; reviewDate: string }>;
 *   latestActivityDate: string;
 * }>} shows
 */
export function convertShowsToPacific(shows) {
  // Converting a string twice would shift it another 7–8 hours, so
  // every object is converted at most once even if the same show or
  // review is reachable twice in the list (JSON.parse never shares
  // objects today; this keeps it safe if a caller ever does).
  const seen = new WeakSet();
  for (const show of shows) {
    if (seen.has(show)) continue;
    seen.add(show);
    let latest = "";
    for (const review of show.reviews) {
      if (!seen.has(review)) {
        seen.add(review);
        review.watchedDate = toPacificWallClock(review.watchedDate);
        review.reviewDate = toPacificWallClock(review.reviewDate);
      }
      if (review.reviewDate > latest) latest = review.reviewDate;
    }
    // A show with no reviews keeps whatever the writer stored,
    // converted the same way so it can't be the odd one out.
    show.latestActivityDate = latest || toPacificWallClock(show.latestActivityDate);
  }
}
