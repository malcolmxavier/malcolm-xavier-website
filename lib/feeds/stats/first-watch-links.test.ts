// Link-equals-grid tests for /films (the films audit).
//
// Every number on /films and /films/stats that links to a grid must
// equal the cards that grid shows. These tests pin the rules that make
// that true:
//
//  - Filters narrow REVIEWS, not just films: a film kept by its 2026
//    review must not bring its 2024 review into a 2026 count, average,
//    or rating bar.
//  - The rating bars count first-watch reviews, and each links to the
//    first-watch grid (?watch=first) for its rating, whose cards show
//    the first-watch rating.
//  - The landing's “N new in {year}” and “N rewatches” equal the
//    first-watch and rewatch grids for that year, and the pace chart.
//  - The 12-month window is a run of Los Angeles calendar days.
//  - The studio tile counts every production company, like its grid.
//
// 2026 stands in for "the current year" (nothing is logged in 2027 yet),
// passed explicitly rather than by moving the clock, so the live year is
// untouched. Live-fixture checks assert relationships, never hard
// counts, so a snapshot refresh can't break them.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyFilters,
  countFilmsFirstWatchedInYear,
  countRewatchesInYear,
  firstWatchDates,
  firstWatchRatingDistribution,
  makeReviewFilter,
  parseFilmFilters,
  summarizeFilms,
  type Film,
  type Review,
} from "../letterboxd-utils";
import { getFilms } from "../letterboxd";
import { getFilmsWithEnrichment } from "../review-corpus";
import { twelveMonthWindowStart } from "../current-year";
import { slugifyEntity } from "../slug";
import { computeFilmStats } from "./film-stats";

const RATING_KEYS = ["0.5", "1", "1.5", "2", "2.5", "3", "3.5", "4", "4.5", "5"];

// ─── Synthetic fixtures ───────────────────────────────────────────

function review(overrides: Partial<Review> = {}): Review {
  return {
    watchedDate: "2026-06-15",
    reviewDate: "2026-06-16",
    rating: 3,
    rewatch: false,
    containsSpoilers: false,
    reviewText: "x",
    tags: [],
    ...overrides,
  };
}

function film(id: string, reviews: Review[]): Film {
  // Reviews are newest-written first, as the snapshot writer stores them.
  const sorted = [...reviews].sort((a, b) => b.reviewDate.localeCompare(a.reviewDate));
  const watched = reviews.map((r) => r.watchedDate).sort();
  return {
    id,
    letterboxdSlug: id,
    letterboxdUrl: `https://letterboxd.com/film/${id}/`,
    title: id,
    releaseYear: 2024,
    firstWatchedDate: watched[0],
    latestWatchedDate: watched[watched.length - 1],
    firstReviewDate: sorted[sorted.length - 1].reviewDate,
    latestReviewDate: sorted[0].reviewDate,
    primaryRating: sorted[0].rating,
    liked: false,
    reviews: sorted,
    tmdb: null,
    posterUrl: null,
    posterFallbackUrl: null,
    ratingSet: [...new Set(reviews.map((r) => r.rating ?? 0))],
    watchedYearSet: [...new Set(reviews.map((r) => Number(r.watchedDate.slice(0, 4))))],
  };
}

// A Dune: Part Two shape: first watched 2024 at 3.5★, rewatched 2026 at 4★.
const sequel = film("sequel", [
  review({ watchedDate: "2024-03-11", reviewDate: "2024-03-12", rating: 3.5 }),
  review({ watchedDate: "2026-12-16", reviewDate: "2027-01-01", rating: 4, rewatch: true }),
]);
// A film logged only as a rewatch (the first watch predates the diary).
const rewatchOnly = film("rewatch-only", [
  review({ watchedDate: "2026-12-14", reviewDate: "2026-12-14", rating: 4, rewatch: true }),
]);
// An ordinary 2026 first watch.
const fresh = film("fresh", [review({ rating: 3.5 })]);
const corpus = [sequel, rewatchOnly, fresh];

describe("filters narrow reviews, not just films", () => {
  it("a 2026 summary leaves out the 2024 review of a film rewatched in 2026", () => {
    const filters = parseFilmFilters({ watchedYear: "2026" });
    const surviving = applyFilters(corpus, filters).map((a) => a.film);
    expect(surviving.map((f) => f.id).sort()).toEqual(["fresh", "rewatch-only", "sequel"]);
    const summary = summarizeFilms(surviving, makeReviewFilter(filters));
    // Three 2026 reviews: the sequel's rewatch, the rewatch-only film, fresh.
    expect(summary.totalReviews).toBe(3);
    expect(summary.ratingDistribution).toEqual({ "4": 2, "3.5": 1 });
  });

  it("the live dashboard's 2026 rating counts exclude Dune: Part Two's 2024 review", () => {
    const { films } = getFilms();
    const dune = films.find((f) => f.title === "Dune: Part Two");
    expect(dune).toBeDefined();
    const duneIn2026 = dune!.reviews.filter((r) => r.watchedDate.startsWith("2026-"));
    expect(duneIn2026.length).toBeGreaterThan(0);
    expect(dune!.reviews.some((r) => r.watchedDate.startsWith("2024-"))).toBe(true);

    const s = computeFilmStats(parseFilmFilters({ watchedYear: "2026" }));
    const all2026 = films.flatMap((f) =>
      f.reviews.filter((r) => r.watchedDate.startsWith("2026-") && r.rating !== null),
    );
    const total = Object.values(s.ratingDistribution).reduce((a, b) => a + b, 0);
    expect(total).toBe(all2026.length);
  });

  it("a filtered grid sorts on the qualifying watch, not the film's latest", () => {
    const grid = applyFilters(corpus, parseFilmFilters({ watchedYear: "2024,2026" }));
    // The sequel qualifies through its newest review (the 2026 rewatch).
    const seq = grid.find((a) => a.film.id === "sequel")!;
    expect(seq.positionDate).toBe("2026-12-16");
    const only2024 = applyFilters(corpus, parseFilmFilters({ watchedYear: "2024" }));
    expect(only2024[0].positionDate).toBe("2024-03-11");
  });
});

describe("first-watch rating bars and the first-watch grid", () => {
  it("bars count first-watch reviews only", () => {
    expect(firstWatchRatingDistribution(corpus)).toEqual({ "3.5": 2 });
  });

  it("the 3.5★ first-watch grid shows the sequel at its first-watch rating", () => {
    const grid = applyFilters(corpus, parseFilmFilters({ rating: "3.5", watch: "first" }));
    expect(grid.map((a) => a.film.id).sort()).toEqual(["fresh", "sequel"]);
    const seq = grid.find((a) => a.film.id === "sequel")!;
    expect(seq.cardRating).toBe(3.5);
    expect(seq.qualifyingReview?.rewatch).toBe(false);
    // Elsewhere the card keeps the film's latest rating.
    const unfiltered = applyFilters(corpus, {}).find((a) => a.film.id === "sequel")!;
    expect(unfiltered.cardRating).toBe(4);
  });

  it("a film logged only as a rewatch never appears in a first-watch grid", () => {
    const grid = applyFilters(corpus, parseFilmFilters({ rating: "4", watch: "first" }));
    expect(grid).toHaveLength(0);
  });

  it("ignores an unknown ?watch= value", () => {
    expect(parseFilmFilters({ watch: "sometimes" }).watch).toBeUndefined();
  });

  it.each([
    ["unfiltered", {}],
    ["2026", { watchedYear: "2026" }],
    ["2025 and 2026", { watchedYear: "2025,2026" }],
    ["past 12 months", { watchedWindow: "12mo" }],
    ["rated 4", { rating: "4" }],
  ])("every live stats bar equals its grid (%s)", (_label, params) => {
    const filters = parseFilmFilters(params);
    const s = computeFilmStats(filters);
    const { films } = getFilmsWithEnrichment();
    for (const k of RATING_KEYS) {
      const bar = s.firstWatchRatingDistribution[k] ?? 0;
      if (!bar) continue;
      // The bar's href: ?rating={k}&watch=first, carrying the page's other
      // filters (withCarriedFilters drops the page's own ?rating=).
      const grid = applyFilters(
        films,
        parseFilmFilters({ ...params, rating: k, watch: "first" }),
      );
      expect(grid.length, `${k}★ bar`).toBe(bar);
    }
  });

  it("the live landing bars equal their grids", () => {
    const { films } = getFilms();
    const dist = firstWatchRatingDistribution(films);
    for (const k of RATING_KEYS) {
      if (!dist[k]) continue;
      const grid = applyFilters(films, parseFilmFilters({ rating: k, watch: "first" }));
      expect(grid.length, `${k}★ bar`).toBe(dist[k]);
    }
  });
});

describe("the landing caption", () => {
  it("new and rewatch counts match their grids (synthetic)", () => {
    expect(countFilmsFirstWatchedInYear(corpus, 2026)).toBe(1);
    expect(countRewatchesInYear(corpus, 2026)).toBe(2);
    expect(
      applyFilters(corpus, parseFilmFilters({ watch: "first", watchedYear: "2026" })),
    ).toHaveLength(1);
    expect(
      applyFilters(corpus, parseFilmFilters({ watch: "rewatch", watchedYear: "2026" })),
    ).toHaveLength(2);
  });

  it("2026's new count equals the first-watch grid and the pace chart's endpoint", () => {
    const { films } = getFilms();
    const year = 2026;
    const newCount = countFilmsFirstWatchedInYear(films, year);
    expect(newCount).toBeGreaterThan(0);
    const grid = applyFilters(
      films,
      parseFilmFilters({ watch: "first", watchedYear: String(year) }),
    );
    expect(grid.length).toBe(newCount);

    // The pace chart plots one point per discovery; its 2026 curve ends
    // at the new count.
    const s = computeFilmStats();
    const curve = s.temporal.paceByDay.find((c) => c.year === String(year))!;
    expect(curve.points[curve.points.length - 1][1]).toBe(newCount);
    // And the month chart adds up to the same number.
    const discoveries = firstWatchDates(films).filter((d) => d.startsWith(`${year}-`));
    expect(discoveries.length).toBe(newCount);
  });

  it("2026's rewatch count equals the rewatch grid", () => {
    const { films } = getFilms();
    const rewatches = countRewatchesInYear(films, 2026);
    expect(rewatches).toBeGreaterThan(0);
    const grid = applyFilters(
      films,
      parseFilmFilters({ watch: "rewatch", watchedYear: "2026" }),
    );
    expect(grid.length).toBe(rewatches);
    // Each card in it stands for a rewatch.
    expect(grid.every((a) => a.qualifyingReview?.rewatch)).toBe(true);
  });
});

describe("the 12-month window runs on the Los Angeles calendar", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts the day after today's date one year ago, in LA", () => {
    // 4:30 pm Pacific on Dec 31, 2026 is already Jan 1 in UTC.
    expect(twelveMonthWindowStart(new Date("2027-01-01T00:30:00Z"))).toBe("2026-01-01");
    // Just past Pacific midnight, Jan 1, 2027.
    expect(twelveMonthWindowStart(new Date("2027-01-01T08:30:00Z"))).toBe("2026-01-02");
  });

  it("handles Feb 29", () => {
    expect(twelveMonthWindowStart(new Date("2028-02-29T20:00:00Z"))).toBe("2027-03-01");
    expect(twelveMonthWindowStart(new Date("2027-03-01T20:00:00Z"))).toBe("2026-03-02");
  });

  it("filters on the LA day, whatever UTC says", () => {
    const edge = [
      film("a-year-ago", [review({ watchedDate: "2026-01-01", reviewDate: "2026-01-01" })]),
      film("inside", [review({ watchedDate: "2026-01-02", reviewDate: "2026-01-02" })]),
    ];
    vi.useFakeTimers();
    // Dec 31, 2026 at 4:30 pm Pacific: a year ago was Dec 31, 2025, so
    // Jan 1, 2026 is inside. UTC would already say Jan 1, 2027.
    vi.setSystemTime(new Date("2027-01-01T00:30:00Z"));
    expect(applyFilters(edge, { watchedWindow: "12mo" })).toHaveLength(2);
    // Jan 1, 2027 in LA: Jan 1, 2026 is a full year ago and drops out.
    vi.setSystemTime(new Date("2027-01-01T20:00:00Z"));
    const kept = applyFilters(edge, { watchedWindow: "12mo" });
    expect(kept.map((a) => a.film.id)).toEqual(["inside"]);
  });
});

describe("the studio tile counts every production company", () => {
  it("each most-logged studio row equals its grid", () => {
    const s = computeFilmStats();
    const { films } = getFilmsWithEnrichment();
    expect(s.studios.most.length).toBeGreaterThan(0);
    for (const [name, n] of s.studios.most) {
      const grid = applyFilters(films, { studios: [slugifyEntity(name)] });
      expect(grid.length, name).toBe(n);
    }
  });
});

describe("the budget × era heatmap links to theatrical films only", () => {
  it("each cell's n equals its grid", () => {
    const s = computeFilmStats();
    const { films } = getFilmsWithEnrichment();
    s.budgetEraHeat.rows.forEach((row, i) => {
      s.budgetEraHeat.cols.forEach((col, j) => {
        const cell = s.budgetEraHeat.cells[i][j];
        if (!cell) return;
        // The page's href: ?budgetTier={row}&{era}&releaseType=theatrical.
        const era =
          col === "<2010" ? { releaseYearMax: "2009" } : { decade: slugifyEntity(col) };
        const grid = applyFilters(
          films,
          parseFilmFilters({
            budgetTier: slugifyEntity(row),
            ...era,
            releaseType: "theatrical",
          }),
        );
        expect(grid.length, `${row} × ${col}`).toBe(cell.n);
      });
    });
  });
});
