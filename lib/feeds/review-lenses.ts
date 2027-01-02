// ─────────────────────────────────────────────────────────────────
// review-lenses — curated one-tap "views" for the reviews pages. A lens
// is just a named bundle of filter/sort URL params; tapping it applies
// that bundle (replacing the current filter state), so it reads as
// "start here" editorial browsing rather than operating the filter form.
//
// Client-safe (no server imports): the shell builds the list with the
// current year injected and renders the strip.
//
// SEED SET (data-backed via existing filter params): Highest rated,
// Five-star, Best of {year}. Malcolm curates the final labels/set.
//
// WANTED BUT BLOCKED ON A SIGNAL (do not ship until the filter exists):
//   • "Comfort rewatches" — needs a ?rewatch= filter. The data exists
//     (Review.rewatch / Review.isRewatch) but parseFilmFilters /
//     parseShowFilters don't expose a rewatch param yet.
//   • "Beloved-but-underseen" — needs a log-frequency / popularity
//     signal to contrast against rating; no such filter dimension today.
// Add these as lenses once the underlying filter lands.
// ─────────────────────────────────────────────────────────────────

export type ReviewLens = {
  /** Stable id used for active-state detection. */
  id: string;
  /** Visible chip label (Malcolm's voice — placeholders for now). */
  label: string;
  /** Short description; surfaced as the chip's title/aria hint. */
  description: string;
  /** The filter/sort URL params this lens applies (exactly — applying a
   *  lens replaces the current filter state). */
  params: Record<string, string>;
  /** False when applying the lens would land on an empty grid (today:
   *  "Best of {year}" in a year with nothing logged yet). The strip
   *  renders an unavailable lens as plain text, not a button. */
  available: boolean;
};

/**
 * The lens set for a cluster. `cluster` is accepted for future
 * divergence; today both clusters share the same data-backed lenses
 * (the params are valid filter params in either shell). `currentYear`
 * is injected so "Best of {year}" tracks the calendar.
 *
 * `yearsWithEntries` is the list of years that have anything logged
 * (the same list the shell's watched-year filter offers). When it is
 * given and the current year isn't in it—Jan 1, before the first log
 * of the year—"Best of {year}" is marked unavailable, so it can't send
 * anybody to an empty grid. Omitted, every lens is available.
 */
export function reviewLenses(
  cluster: "films" | "television",
  currentYear: number,
  yearsWithEntries?: readonly number[],
): ReviewLens[] {
  void cluster;
  const yearHasEntries =
    yearsWithEntries === undefined || yearsWithEntries.includes(currentYear);
  return [
    {
      id: "highest-rated",
      label: "Highest rated",
      description: "Everything, sorted by my rating — top down.",
      params: { sort: "rating-desc" },
      available: true,
    },
    {
      id: "five-star",
      label: "Five-star",
      description: "Only the perfect scores.",
      params: { rating: "5" },
      available: true,
    },
    {
      id: "best-of-year",
      label: `Best of ${currentYear}`,
      description: yearHasEntries
        ? `The best of what I've watched in ${currentYear}.`
        : `Nothing logged in ${currentYear} yet.`,
      params: { watchedYear: String(currentYear), sort: "rating-desc" },
      available: yearHasEntries,
    },
  ];
}
