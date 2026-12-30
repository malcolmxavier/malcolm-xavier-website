// ─────────────────────────────────────────────────────────────────
// Wording for the active watched-date filter.
//
// Several television surfaces name the slice of time a watched-date
// filter (?watchedYear= or ?watchedWindow=12mo) narrows them to: the
// stats page's corpus tile (“2026”, “Past 12 months”) and the facet
// page ledes (“…comedy shows in 2026”). One implementation, so the two
// can never word the same filter differently.
//
// Client-safe, zero deps.
// ─────────────────────────────────────────────────────────────────

/** The two watched-date dimensions of a filter set (TV and film share them). */
export type WatchedRange = {
  watchedYears?: number[];
  watchedWindow?: "12mo";
};

/** True when a watched-date filter is active. */
export function hasWatchedRange(f: WatchedRange): boolean {
  return f.watchedWindow === "12mo" || (f.watchedYears?.length ?? 0) > 0;
}

/**
 * The filter's slice of time as a standalone label: “2026”, “2025 and
 * 2026”, “2024, 2025, and 2026” (Oxford comma), or “Past 12 months”—the
 * same wording as the filter chip. Null when no watched-date filter is
 * active (the caller supplies its own lifetime wording).
 */
export function watchedRangeLabel(f: WatchedRange): string | null {
  if (f.watchedWindow === "12mo") return "Past 12 months";
  const years = [...(f.watchedYears ?? [])].sort((a, b) => a - b).map(String);
  if (years.length === 0) return null;
  if (years.length === 1) return years[0];
  if (years.length === 2) return `${years[0]} and ${years[1]}`;
  return `${years.slice(0, -1).join(", ")}, and ${years[years.length - 1]}`;
}

/**
 * The same slice as a phrase that ends a sentence: “in 2026”, “in 2025
 * and 2026”, or “in the past 12 months”. Null with no watched-date filter.
 */
export function watchedRangePhrase(f: WatchedRange): string | null {
  if (f.watchedWindow === "12mo") return "in the past 12 months";
  const label = watchedRangeLabel(f);
  return label ? `in ${label}` : null;
}

/**
 * Past calendar years the filter covers only in PART. The rolling 12-month
 * window starts a year before today, so last year is in scope only from
 * today's date onward—on Dec 29 that's three days. A watched-year filter
 * covers each listed year whole, and no date filter covers every year
 * whole, so both return []. The current year is in progress either way and
 * is handled by its callers on its own terms.
 */
export function partialWatchedYears(f: WatchedRange, now: Date = new Date()): number[] {
  if (f.watchedWindow !== "12mo") return [];
  return [now.getUTCFullYear() - 1];
}
