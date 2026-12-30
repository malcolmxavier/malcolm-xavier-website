// ─────────────────────────────────────────────────────────────────
// Tests for the WS3 network + type card filters in serializd-utils.ts.
//
// Focused on the two new predicates in applyCompletedCardFilters and
// their parsing in parseShowFilters. The network predicate matches on
// the canonical PRIMARY network (so an "HBO / Max" filter catches a
// show whose TMDB primary broadcaster is raw "HBO"), and a show lands
// under exactly one network — never several.
//
// Card/show objects are minimal partials cast to the public types:
// the predicates touch only tmdb.networks, tmdb.type, premiereYear,
// and review.reviewDate (for the sort), so a full snapshot fixture
// would be noise here.
// ─────────────────────────────────────────────────────────────────

import { describe, expect, it } from "vitest";
import {
  applyCompletedCardFilters,
  collapsesToMiniseriesLayout,
  cardInScope,
  firstWatchesInYearByMode,
  showTypeLabel,
  parseShowFilters,
  rewatchesInYearByMode,
  summarizeShowsInFilter,
  type CompletedCard,
  type Review,
  type Show,
  type TvSummary,
} from "./serializd-utils";

/** Minimal completed card for the network/type predicate tests. */
function makeCard(
  id: string,
  networks: string[],
  type: string,
  // The owner's miniseries flag. Defaults the way the snapshot writer
  // does with no override: true exactly when TMDB says "Miniseries".
  isMiniseries: boolean = type === "Miniseries",
): CompletedCard {
  const review = {
    id: 1,
    level: "show",
    rating: 4,
    reviewDate: "2026-01-01",
    watchedDate: "2026-01-01",
  } as unknown as Review;
  const show = {
    id,
    name: id,
    premiereYear: 2020,
    reviews: [review],
    isMiniseries,
    tmdb: { networks, type, genres: [] },
  } as unknown as Show;
  return { show, review, cardKind: "show", seasonNumber: null };
}

describe("applyCompletedCardFilters — network", () => {
  it("matches on the canonical primary network (HBO → HBO / Max)", () => {
    const cards = [
      makeCard("a", ["HBO"], "Scripted"),
      makeCard("b", ["Netflix"], "Scripted"),
    ];
    const result = applyCompletedCardFilters(cards, {
      networks: ["HBO / Max"],
    });
    expect(result.map((c) => c.show.id)).toEqual(["a"]);
  });

  it("matches the primary network only, not secondary ones", () => {
    // Fox → ABC: the show's primary is Fox, so an ABC filter must NOT
    // catch it (one show, one network).
    const cards = [makeCard("a", ["Fox", "ABC"], "Scripted")];
    expect(
      applyCompletedCardFilters(cards, { networks: ["ABC"] }),
    ).toHaveLength(0);
    expect(
      applyCompletedCardFilters(cards, { networks: ["Fox"] }),
    ).toHaveLength(1);
  });

  it("ORs within the facet across canonical names", () => {
    const cards = [
      makeCard("a", ["HBO"], "Scripted"),
      makeCard("b", ["Netflix"], "Scripted"),
      makeCard("c", ["Hulu"], "Scripted"),
    ];
    const result = applyCompletedCardFilters(cards, {
      networks: ["HBO / Max", "Netflix"],
    });
    expect(result.map((c) => c.show.id).sort()).toEqual(["a", "b"]);
  });
});

describe("applyCompletedCardFilters — type", () => {
  it("keeps only the selected TMDB series types", () => {
    const cards = [
      makeCard("a", ["HBO"], "Miniseries"),
      makeCard("b", ["HBO"], "Scripted"),
      makeCard("c", ["HBO"], "Reality"),
    ];
    const result = applyCompletedCardFilters(cards, {
      types: ["Miniseries", "Reality"],
    });
    expect(result.map((c) => c.show.id).sort()).toEqual(["a", "c"]);
  });

  it("filters on the displayed type, so the owner's miniseries flag wins", () => {
    const cards = [
      // TMDB Scripted, flagged a miniseries → filed under Miniseries.
      makeCard("flagged-true", ["HBO"], "Scripted", true),
      // TMDB Miniseries, flagged not one → filed under Scripted.
      makeCard("flagged-false", ["HBO"], "Miniseries", false),
    ];
    const mini = applyCompletedCardFilters(cards, { types: ["Miniseries"] });
    expect(mini.map((c) => c.show.id)).toEqual(["flagged-true"]);
    const scripted = applyCompletedCardFilters(cards, { types: ["Scripted"] });
    expect(scripted.map((c) => c.show.id)).toEqual(["flagged-false"]);
  });
});

describe("parseShowFilters — network + type", () => {
  it("parses CSV network and type params", () => {
    const filters = parseShowFilters({
      network: "HBO / Max,Netflix",
      type: "Scripted",
    });
    expect(filters.networks).toEqual(["HBO / Max", "Netflix"]);
    expect(filters.types).toEqual(["Scripted"]);
  });

  it("omits the keys entirely when absent", () => {
    const filters = parseShowFilters({});
    expect(filters.networks).toBeUndefined();
    expect(filters.types).toBeUndefined();
  });
});

// ─── The “new this year” / rewatch / filtered-summary arithmetic ──
//
// The /television landing and /television/stats must report the same
// numbers, and a filtered dashboard must count only in-filter reviews.
// Synthetic, fictional shows; each review carries just the fields the
// counting helpers read.

/** One review with the counting fields filled in. */
function countReview(overrides: Partial<Review>): Review {
  return {
    id: 1,
    level: "season",
    rating: 4,
    isRewatch: false,
    watchedDate: "2026-03-01T20:00:00Z",
    reviewDate: "2026-03-02T20:00:00Z",
    seasonId: 10,
    overrides: undefined,
    ...overrides,
  } as unknown as Review;
}

/** A show with just what summarizeShows and the per-mode counters read. */
function countShow(
  name: string,
  reviews: Review[],
  extra: Partial<Show> = {},
): Show {
  return {
    id: name,
    name,
    premiereYear: 2020,
    reviews,
    isMiniseries: false,
    inProgressSeasonNumbers: [],
    tmdb: null,
    ...extra,
  } as unknown as Show;
}

const NO_WATCHED_ONLY = { totalWatchedShows: 0, totalWatchedOnlyShows: 0 } as TvSummary;

describe("summarizeShowsInFilter — the filtered dashboard's summary", () => {
  // “The Lantern Keepers” survives a 2026 filter on its 2026 season, but
  // it also has a 2024 and a 2025 season that are not 2026 viewing.
  const lantern = countShow("The Lantern Keepers", [
    countReview({ id: 1, watchedDate: "2024-05-01T20:00:00Z", rating: 1 }),
    countReview({ id: 2, watchedDate: "2025-05-01T20:00:00Z", rating: 2 }),
    countReview({ id: 3, watchedDate: "2026-05-01T20:00:00Z", rating: 5 }),
    countReview({ id: 4, level: "episode", watchedDate: "2025-04-01T20:00:00Z", rating: 3 }),
  ]);

  it("counts only the reviews inside the watched-year filter", () => {
    const summary = summarizeShowsInFilter([lantern], { watchedYears: [2026] }, NO_WATCHED_ONLY);
    expect(summary.totalShows).toBe(1);
    expect(summary.totalSeasonReviews).toBe(1);
    expect(summary.totalEpisodeReviews).toBe(0);
    // The distribution is the 2026 rating alone—no 1★/2★ from earlier years.
    expect(summary.ratingDistributionByLevel.season).toEqual({ "5": 1 });
    expect(summary.ratingDistribution).toEqual({ "5": 1 });
  });

  it("is the full summary with no filter, and never mutates the shows", () => {
    const summary = summarizeShowsInFilter([lantern], undefined, NO_WATCHED_ONLY);
    expect(summary.totalSeasonReviews).toBe(3);
    expect(summary.totalEpisodeReviews).toBe(1);
    expect(lantern.reviews).toHaveLength(4);
  });
});

describe("firstWatchesInYearByMode — miniseries Show-level reviews are seasons", () => {
  it("counts a miniseries Show-level first watch as a season (the stats “this year”)", () => {
    const shows = [
      // A miniseries reviewed once at the Show level: one show, one season.
      countShow(
        "Harbor of Glass",
        [countReview({ id: 10, level: "show", seasonId: null })],
        { isMiniseries: true },
      ),
      // An ordinary series with one season-level first watch.
      countShow("Night Shift at Corvo", [countReview({ id: 11 })]),
    ];
    const { counts } = firstWatchesInYearByMode(shows, 2026);
    expect(counts.season).toBe(2);
    expect(counts.show).toBe(1);
  });

  it("drops reviews outside the review predicate (the filtered path)", () => {
    const shows = [countShow("Night Shift at Corvo", [countReview({ id: 11, rating: 3 })])];
    const onlyFive = (r: Review) => r.rating === 5;
    expect(firstWatchesInYearByMode(shows, 2026, onlyFive).counts.season).toBe(0);
  });
});

describe("rewatchesInYearByMode — the landing's “· {n} rewatches”", () => {
  const shows = [
    countShow("Night Shift at Corvo", [
      // In-year rewatches: one episode, one season.
      countReview({ id: 20, level: "episode", isRewatch: true }),
      countReview({ id: 21, level: "season", isRewatch: true }),
      // A first watch in-year—counted as new, not as a rewatch.
      countReview({ id: 22, level: "episode" }),
      // A rewatch from last year—out of the year.
      countReview({ id: 23, level: "episode", isRewatch: true, watchedDate: "2025-12-31T20:00:00Z" }),
      // An in-year rewatch whose date is a placeholder—undated, never counted.
      countReview({
        id: 24,
        level: "episode",
        isRewatch: true,
        overrides: { undatedReviews: true },
      } as Partial<Review>),
    ]),
    // A rewatched miniseries counts as both a Show and a Season rewatch.
    countShow(
      "Harbor of Glass",
      [countReview({ id: 25, level: "show", seasonId: null, isRewatch: true })],
      { isMiniseries: true },
    ),
  ];

  it("counts in-year rewatches per mode, routed through the miniseries rule", () => {
    expect(rewatchesInYearByMode(shows, 2026)).toEqual({ show: 1, season: 2, episode: 1 });
  });

  it("ignores out-of-year and undated rewatches", () => {
    expect(rewatchesInYearByMode(shows, 2025)).toEqual({ show: 0, season: 0, episode: 1 });
    expect(rewatchesInYearByMode(shows, 2024)).toEqual({ show: 0, season: 0, episode: 0 });
  });
});

// ─── Grid order follows the watch date ───────────────────────────
//
// A backlog of reviews written out of order (the second-watched season
// written up first) must not reorder the grid: listings sort by when a
// season was watched, with the date written as the tie-break only.

describe("applyCompletedCardFilters — default sort follows watchedDate", () => {
  function datedCard(id: string, watchedDate: string, reviewDate: string): CompletedCard {
    const card = makeCard(id, ["Netflix"], "Scripted");
    return {
      ...card,
      review: { ...card.review, watchedDate, reviewDate } as Review,
    };
  }
  // Watched Nov 5 → Nov 20 → Dec 1, but written up in a different order.
  const cards = [
    datedCard("watched-nov-20", "2026-11-20", "2026-12-29T10:00:00Z"),
    datedCard("watched-dec-01", "2026-12-01", "2026-12-02T10:00:00Z"),
    datedCard("watched-nov-05", "2026-11-05", "2026-12-30T10:00:00Z"),
  ];

  it("puts the most recently watched first, whatever the write-up order", () => {
    const ids = applyCompletedCardFilters(cards, {}, "latest-activity-desc").map((c) => c.show.id);
    expect(ids).toEqual(["watched-dec-01", "watched-nov-20", "watched-nov-05"]);
  });

  it("reverses cleanly for earliest watched", () => {
    const ids = applyCompletedCardFilters(cards, {}, "latest-activity-asc").map((c) => c.show.id);
    expect(ids).toEqual(["watched-nov-05", "watched-nov-20", "watched-dec-01"]);
  });

  it("breaks a same-day watch tie by the date written, newest first", () => {
    const tied = [
      datedCard("written-first", "2026-11-20", "2026-11-21T10:00:00Z"),
      datedCard("written-second", "2026-11-20", "2026-11-22T10:00:00Z"),
    ];
    const ids = applyCompletedCardFilters(tied, {}, "latest-activity-desc").map((c) => c.show.id);
    expect(ids).toEqual(["written-second", "written-first"]);
  });
});

// ─── Card-kind scope follows the counting rule ───────────────────
// The grid's Shows / Seasons scope routes each card through
// modesForReview, so its counts match the Seasons and Shows numbers
// elsewhere: a miniseries card is in both scopes, a notASeason card in
// neither (it still shows in "All"). Fictional shows.

function scopeCard(
  level: "show" | "season",
  isMiniseries: boolean,
  notASeason = false,
): CompletedCard {
  const review = {
    id: 1,
    level,
    rating: 4,
    reviewText: "Prose.",
    reviewDate: "2026-01-01",
    watchedDate: "2026-01-01",
    ...(notASeason ? { overrides: { notASeason: true } } : {}),
  } as unknown as Review;
  const show = {
    id: "the-quiet-meridian",
    name: "The Quiet Meridian",
    premiereYear: 2024,
    reviews: [review],
    isMiniseries,
    tmdb: { networks: [], type: isMiniseries ? "Miniseries" : "Scripted", genres: [] },
  } as unknown as Show;
  return { show, review, cardKind: level, seasonNumber: level === "season" ? 1 : null };
}

describe("cardInScope — Shows / Seasons scope", () => {
  it("puts an ordinary show card under Shows only, a season card under Seasons only", () => {
    expect(cardInScope(scopeCard("show", false), "show")).toBe(true);
    expect(cardInScope(scopeCard("show", false), "season")).toBe(false);
    expect(cardInScope(scopeCard("season", false), "season")).toBe(true);
    expect(cardInScope(scopeCard("season", false), "show")).toBe(false);
  });

  it("puts a miniseries card in both scopes", () => {
    expect(cardInScope(scopeCard("show", true), "season")).toBe(true);
    expect(cardInScope(scopeCard("season", true), "show")).toBe(true);
  });

  it("keeps a notASeason card out of both scopes but in the unscoped grid", () => {
    const specials = scopeCard("season", false, true);
    expect(cardInScope(specials, "season")).toBe(false);
    expect(cardInScope(specials, "show")).toBe(false);
    expect(applyCompletedCardFilters([specials], {})).toHaveLength(1);
    expect(applyCompletedCardFilters([specials], { cardKind: "season" })).toHaveLength(0);
  });

  it("drives the grid's cardKind filter", () => {
    const cards = [
      scopeCard("show", false),
      scopeCard("season", false),
      scopeCard("show", true),
      scopeCard("season", true),
      scopeCard("season", false, true),
    ];
    expect(applyCompletedCardFilters(cards, { cardKind: "season" })).toHaveLength(3);
    expect(applyCompletedCardFilters(cards, { cardKind: "show" })).toHaveLength(3);
    expect(applyCompletedCardFilters(cards, {})).toHaveLength(5);
  });
});

// ─── The displayed series type ────────────────────────────────────

describe("showTypeLabel — the owner's miniseries flag wins", () => {
  it("labels a flagged show Miniseries whatever TMDB says", () => {
    expect(showTypeLabel(true, "Scripted")).toBe("Miniseries");
    expect(showTypeLabel(true, "Miniseries")).toBe("Miniseries");
    expect(showTypeLabel(true, null)).toBe("Miniseries");
  });

  it("labels a show flagged NOT a miniseries Scripted when TMDB says Miniseries", () => {
    expect(showTypeLabel(false, "Miniseries")).toBe("Scripted");
  });

  it("otherwise passes TMDB's type through", () => {
    expect(showTypeLabel(false, "Reality")).toBe("Reality");
    expect(showTypeLabel(false, "Scripted")).toBe("Scripted");
    expect(showTypeLabel(false, null)).toBeNull();
    expect(showTypeLabel(false, undefined)).toBeNull();
  });
});

// ─── Miniseries layout: one rule for the detail page and its links ─

describe("collapsesToMiniseriesLayout", () => {
  const base = {
    isMiniseries: true,
    seasons: [{ seasonNumber: 1, serializdId: 11 }],
    reviews: [{ level: "season", seasonId: 11 }],
    reviewedSeasonNumbers: [1],
    inProgressSeasonNumbers: [],
    watchedUnreviewedSeasonNumbers: [],
  } as unknown as Show;

  it("collapses a flagged one-season show with no episode reviews", () => {
    expect(collapsesToMiniseriesLayout(base)).toBe(true);
  });
  it("never collapses a show the owner flagged as multi-season", () => {
    expect(collapsesToMiniseriesLayout({ ...base, isMiniseries: false })).toBe(false);
  });
  it("still collapses when episode reviews exist (they list under the review)", () => {
    const withEpisode = {
      ...base,
      reviews: [...base.reviews, { level: "episode", seasonId: 11 }],
    } as unknown as Show;
    expect(collapsesToMiniseriesLayout(withEpisode)).toBe(true);
  });
  it("counts Specials as a season only when there's activity on them", () => {
    const quietSpecials = {
      ...base,
      seasons: [...base.seasons, { seasonNumber: 0, serializdId: 10 }],
    } as unknown as Show;
    expect(collapsesToMiniseriesLayout(quietSpecials)).toBe(true);
    expect(
      collapsesToMiniseriesLayout({
        ...quietSpecials,
        reviewedSeasonNumbers: [0, 1],
      } as unknown as Show),
    ).toBe(false);
  });
});
