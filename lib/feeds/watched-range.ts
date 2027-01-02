// ─────────────────────────────────────────────────────────────────
// Wording for the active watched-date filter.
//
// Several television surfaces name the slice of time a watched-date
// filter (?watchedYear= or ?watchedWindow=12mo) narrows them to: the
// stats page's corpus tile (“2026”, “Past 12 months”) and the facet
// page ledes (“…comedy shows in 2026”). One implementation, so the two
// can never word the same filter differently.
//
// Client-safe; its one import (current-year) is client-safe too.
// ─────────────────────────────────────────────────────────────────

import { currentLocalYear } from "./current-year";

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
  return [currentLocalYear(now) - 1];
}

/**
 * Whether a stats dashboard should show its “new this year” figure
 * under this filter. Only when the number tells the reader something:
 * with no date filter, the rolling 12-month window, or several years
 * that include this one. Filtered to this year alone it just restates
 * the total beside it, and filtered to years that leave this one out it
 * would always read zero, so both drop it. One rule for /films/stats
 * and /television/stats, so the two dashboards can't disagree.
 */
export function showsThisYearFigure(
  f: WatchedRange,
  now: Date = new Date(),
): boolean {
  if (f.watchedWindow === "12mo") return true;
  const years = f.watchedYears ?? [];
  if (years.length === 0) return true;
  return years.length > 1 && years.includes(currentLocalYear(now));
}
