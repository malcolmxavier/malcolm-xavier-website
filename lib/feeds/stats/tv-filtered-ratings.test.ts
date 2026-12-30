// ─────────────────────────────────────────────────────────────────
// Filtered per-show ratings and genre rows on /television/stats.
//
// Under a watched-date (or any per-review) filter, a show's analytics
// rating and its genre rows must come only from the reviews inside the
// filter—a show surviving ?watchedYear=2025 on one 2025 season can't
// carry its 2023 seasons into the genre bars or the people/network
// "highest rated" tiles. Both also share the season definition of the
// baseline they're compared to (`modesForReview`): a Show review on a
// miniseries counts as a season, a notASeason-pinned review doesn't.
//
// Fixtures are synthetic, with fictional show names.
// ─────────────────────────────────────────────────────────────────

import { describe, expect, it } from "vitest";
import { isSeasonObservation, seasonRating, tvGenreRows } from "./tv-stats";
import { makeShowReviewFilter, type Review } from "../serializd-utils";
import type { EnrichedShow } from "../enrichment";

/** A minimal review; only the fields the rating paths read. */
function review(over: Partial<Review>): Review {
  return {
    id: 1,
    level: "season",
    rating: 3,
    reviewText: "",
    watchedDate: "2025-03-01",
    reviewDate: "2025-03-01",
    isRewatch: false,
    seasonId: 10,
    ...over,
  } as Review;
}

/** A minimal enriched show (fictional). */
function show(over: Partial<EnrichedShow> & { reviews: Review[] }): EnrichedShow {
  return {
    name: "The Lantern Keepers",
    genres: ["Drama"],
    isMiniseries: false,
    mine: null,
    ...over,
  } as unknown as EnrichedShow;
}

const in2025 = makeShowReviewFilter({ watchedYears: [2025] });

describe("seasonRating under a filter", () => {
  const multiYear = show({
    reviews: [
      review({ id: 1, rating: 5, watchedDate: "2023-05-01" }),
      review({ id: 2, rating: 4.5, watchedDate: "2024-05-01" }),
      review({ id: 3, rating: 2, watchedDate: "2025-05-01" }),
    ],
    mine: 2,
  });

  it("averages every season unfiltered", () => {
    expect(seasonRating(multiYear)).toBeCloseTo((5 + 4.5 + 2) / 3);
  });

  it("uses only the in-filter seasons when filtered", () => {
    expect(seasonRating(multiYear, in2025)).toBe(2);
  });

  it("never falls back to an out-of-filter `mine`", () => {
    // Only an unrated in-filter episode: no in-filter rating at all → null,
    // even though `mine` (5, from 2023) is set.
    const s = show({
      reviews: [
        review({ id: 1, rating: 5, watchedDate: "2023-05-01" }),
        review({ id: 2, level: "episode", rating: null, watchedDate: "2025-05-01" }),
      ],
      mine: 5,
    });
    expect(seasonRating(s, in2025)).toBeNull();
  });

  it("falls back to the latest in-filter rated review of any level", () => {
    const s = show({
      reviews: [
        review({ id: 1, level: "episode", rating: 3, watchedDate: "2025-02-01" }),
        review({ id: 2, level: "episode", rating: 4, watchedDate: "2025-06-01" }),
        review({ id: 3, rating: 1, watchedDate: "2024-01-01" }),
      ],
    });
    expect(seasonRating(s, in2025)).toBe(4);
  });

  it("counts a miniseries Show review as a season observation", () => {
    const mini = show({
      name: "Salt and Signal",
      isMiniseries: true,
      reviews: [review({ id: 1, level: "show", rating: 4.5, seasonId: undefined })],
    });
    expect(isSeasonObservation(mini.reviews[0], true)).toBe(true);
    expect(seasonRating(mini)).toBe(4.5);
  });

  it("drops a notASeason-pinned review from the season average", () => {
    const s = show({
      reviews: [
        review({ id: 1, rating: 4 }),
        review({ id: 2, rating: 1, overrides: { notASeason: true } }),
      ],
    });
    expect(seasonRating(s)).toBe(4);
  });
});

describe("tvGenreRows under a filter", () => {
  const shows = [
    show({
      name: "The Lantern Keepers",
      genres: ["Drama"],
      reviews: [
        review({ id: 1, rating: 5, watchedDate: "2023-05-01" }),
        review({ id: 2, rating: 3, watchedDate: "2025-05-01" }),
      ],
    }),
    show({
      name: "Salt and Signal",
      genres: ["Mystery"],
      isMiniseries: true,
      reviews: [
        review({ id: 3, level: "show", rating: 4, watchedDate: "2025-08-01" }),
      ],
    }),
    show({
      name: "Orchard Hours",
      genres: ["Comedy"],
      reviews: [
        review({ id: 4, rating: 2, watchedDate: "2025-09-01", overrides: { notASeason: true } }),
      ],
    }),
  ];

  it("excludes out-of-filter reviews", () => {
    const rows = tvGenreRows(shows, in2025);
    expect(rows).toEqual([
      { genres: ["Drama"], rating: 3 },
      { genres: ["Mystery"], rating: 4 },
    ]);
  });

  it("unfiltered, keeps every season observation (incl. a miniseries Show review)", () => {
    const rows = tvGenreRows(shows);
    expect(rows.map((r) => r.rating)).toEqual([5, 3, 4]);
  });
});
