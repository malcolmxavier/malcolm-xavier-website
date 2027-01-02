// ─────────────────────────────────────────────────────────────────
// Result-count wording for the reviews grids (/films and /television).
//
// When a reader narrows a grid—by a filter chip, a facet route, or a
// title search—the grid header says how much of the catalog is left:
// "Showing 91 of 876 films". The noun agrees with the catalog total,
// not with the number shown, so "Showing 1 of 876 films" reads
// correctly and only a one-item catalog says "Showing 1 of 1 film".
//
// Kept in a plain module (no React, no "use client") so both shells and
// the unit tests import the same wording.
// ─────────────────────────────────────────────────────────────────

/** The singular and plural form of what a grid counts. */
export type CountNoun = { one: string; other: string };

/** What the films grid counts. */
export const FILM_NOUN: CountNoun = { one: "film", other: "films" };

/** What the television grid counts: one card per show or season review,
 *  the same unit as its "All (N)" tab. */
export const TV_REVIEW_NOUN: CountNoun = { one: "review", other: "reviews" };

function nounFor(count: number, noun: CountNoun): string {
  return count === 1 ? noun.one : noun.other;
}

/**
 * The visible line in the grid header while the grid is narrowed,
 * e.g. "Showing 91 of 876 films".
 */
export function resultCountLabel(
  shown: number,
  total: number,
  noun: CountNoun,
): string {
  return `Showing ${shown.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} ${nounFor(total, noun)}`;
}

/**
 * What the screen-reader live region says after each change. Narrowed,
 * it is the visible line; un-narrowed (the reader just cleared the last
 * filter) there is no visible line, so it says the whole catalog is back:
 * "Showing all 876 films".
 */
export function resultCountAnnouncement(
  shown: number,
  total: number,
  narrowed: boolean,
  noun: CountNoun,
): string {
  if (narrowed) return resultCountLabel(shown, total, noun);
  return `Showing all ${total.toLocaleString("en-US")} ${nounFor(total, noun)}`;
}
