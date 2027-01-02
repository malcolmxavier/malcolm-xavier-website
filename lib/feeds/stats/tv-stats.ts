// ─────────────────────────────────────────────────────────────────
// Television dashboard numbers.
//
// Assembles the /television/stats view-model from the enrichment
// reader + ported primitives. Faithful to the sketch's TV tiles
// (build-stats-sketch.mjs ~272, 384–401, 1035–1058).
//
// Two TV-specific rules carry over verbatim:
//   • Per-level rating averages come straight from the snapshot's
//     `ratingDistributionByLevel`, which the bootstrap already built
//     with the miniseries double-count rule (serializd-mode-counts).
//     We never re-bucket here.
//   • The network rollup counts each show ONCE under its canonical
//     PRIMARY (first-listed) network — so a network-switcher or a
//     linear+streamer simulcast isn't double-counted — and its
//     "highest rated" is a raw gated average (not shrunk), matching
//     the sketch's networks tile.
//
// Server-only.
// ─────────────────────────────────────────────────────────────────

import { getShowsWithEnrichment } from "../review-corpus";
import {
  applyShowFilters,
  firstWatchesInYearByMode,
  compareWatchedDesc,
  hasReviewOverride,
  hasDatedWatch,
  isFirstWatch,
  makeShowReviewFilter,
  showTypeLabel,
  summarizeShowsInFilter,
} from "../serializd-utils";
import type { Review, Show, ShowFilters, TvSummary } from "../serializd-utils";
import { modesForReview } from "../serializd-mode-counts.mjs";
import { getEnrichedShows } from "../enrichment";
import type { EnrichedShow } from "../enrichment";
import { avgFromDist, contrastE, meanOf, rank, type Contrast } from "./shrinkage";
import {
  NETWORK_MOVES,
  canonNet,
  conglomerateOfNet,
  primaryNetwork,
} from "./network-canon";
import { creatorNames, isActingShow, tvActorNames } from "./people";
import {
  countryName,
  languageName,
  normalizeCountry,
  normalizeLanguage,
} from "./provenance";
import {
  doySeries,
  monthByYearMatrix,
  monthTally,
  MONTHS,
  recentYears,
  weekdayByYearMatrix,
  weekdayTally,
  WEEKDAYS,
} from "./temporal";
import {
  divergingGenre,
  overlapCounts,
  worldLean,
  type DivergingGenre,
  type OverlapCounts,
  type WorldLean,
} from "./distributions";
import type { StackedMatrix } from "./chart-data";
import {
  collapse,
  TV_TILES,
  ARCHETYPE_FLOORS,
  type CollapseResult,
  type TileSurvival,
} from "./collapse";
import { sumMatrix, versus, one } from "./survival-helpers";
import { hasActiveFilter } from "./filter-url-state";
import { currentLocalYear } from "../current-year";

/**
 * True when a review is a SEASON observation for the analytics' season
 * grain. Routed through `modesForReview`, the locked counting rule every
 * per-mode number on /television uses, so the per-show ratings, the genre
 * rows, and the season baseline they're compared against (the snapshot's
 * season distribution) all share one definition:
 *   • a Season review counts, unless it's pinned notASeason (overrides.json),
 *     which makes it an episode;
 *   • a Show review on a miniseries also counts, since a miniseries' one
 *     season and the show are the same act of completion.
 */
export function isSeasonObservation(
  review: Review,
  isMiniseries: boolean,
): boolean {
  return modesForReview(
    review.level,
    isMiniseries,
    hasReviewOverride(review, "notASeason"),
  ).includes("season");
}

/**
 * A show's canonical rating for the analytics: the mean of its rated
 * SEASONS (see `isSeasonObservation`). Season ratings are the dense signal;
 * a deliberate show-level rating is rare, and `mine` (the most-recent
 * review's rating) is a noisy, last-touched proxy. Remapping each show's
 * `mine` to this value (in computeTvStats) moves every tile that ranks on a
 * rating onto the season signal at once.
 *
 * `reviewMatches` is the active filter's per-review predicate. When given,
 * ONLY the reviews inside the filter count: a show that survives
 * `?watchedYear=2025` on one 2025 season is rated by that season, not by
 * its 2023 and 2024 ones. Fallbacks, in order:
 *   • unfiltered: a show-level review rating, then `mine`, then null;
 *   • filtered: an in-filter show-level review rating, then the most
 *     recently watched in-filter rated review of any level, then null.
 *     `mine` is never used under a filter, because it can come from a
 *     review outside it.
 */
export function seasonRating(
  s: EnrichedShow,
  reviewMatches?: (review: Review) => boolean,
): number | null {
  const reviews = reviewMatches
    ? (s.reviews || []).filter(reviewMatches)
    : s.reviews || [];
  const seasonRatings = reviews
    .filter((r) => isSeasonObservation(r, s.isMiniseries) && r.rating != null)
    .map((r) => r.rating as number);
  if (seasonRatings.length) {
    return seasonRatings.reduce((a, b) => a + b, 0) / seasonRatings.length;
  }
  const showLevel = reviews.find((r) => r.level === "show" && r.rating != null);
  if (showLevel) return showLevel.rating as number;
  if (!reviewMatches) return s.mine ?? null;
  // Filtered stand-in for `mine`: the latest in-filter rated review.
  const latestRated = reviews
    .filter((r) => r.rating != null)
    .sort(compareWatchedDesc)[0];
  return latestRated ? (latestRated.rating as number) : null;
}

const mineOf = (s: EnrichedShow) => s.mine ?? 0;

/** Network rollup: each show under its canonical primary network. */
export type NetworkRollup = {
  /** Most-logged: [network, showCount]. */
  most: [string, number][];
  /** Highest-rated (≥3 shows), raw gated average — not shrunk. */
  topRated: [string, number][];
};

export function networkRollup(shows: EnrichedShow[]): NetworkRollup {
  // Show-level ranking: one increment per show, weighted by the show's `mine`
  // rating (mineOf). A network is a property of the show, so this deliberately
  // does NOT expand per season/episode — the miniseries double-count rule
  // (modesForReview) governs the per-mode COUNT surfaces, not these rollups.
  const cnt: Record<string, number> = {};
  const sum: Record<string, number> = {};
  for (const s of shows) {
    const primary = primaryNetwork(s.networks);
    if (!primary) continue;
    cnt[primary] = (cnt[primary] || 0) + 1;
    sum[primary] = (sum[primary] || 0) + mineOf(s);
  }
  const topRated = Object.keys(cnt)
    .filter((n) => cnt[n] >= 3)
    .map((n): [string, number] => [n, sum[n] / cnt[n]])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  return { most: rank(cnt, 5), topRated };
}

/** Shows that aired on more than one distinct (canonical) network. */
export type MultiNetwork = { name: string; nets: string[]; move: string | null };

export function multiNetworkShows(shows: EnrichedShow[]): MultiNetwork[] {
  const out: MultiNetwork[] = [];
  for (const s of shows) {
    const nets = [...new Set(s.networks.map(canonNet))];
    if (nets.length < 2) continue;
    out.push({ name: s.name, nets, move: NETWORK_MOVES[s.name] ?? null });
  }
  return out;
}

/** Genre ranking: counts + raw gated (≥5) average, mirroring the sketch. */
export type GenreRanking = {
  most: [string, number][];
  topRated: [string, number][];
};

function genreRanking(shows: EnrichedShow[]): GenreRanking {
  // Show-level ranking: one increment per show per genre, weighted by the
  // show's `mine` rating (mineOf). A genre is a property of the show, so this
  // deliberately does NOT expand per season/episode — the miniseries
  // double-count rule (modesForReview) governs the per-mode COUNT surfaces, not
  // these rollups.
  const cnt: Record<string, number> = {};
  const sum: Record<string, number> = {};
  for (const s of shows) {
    for (const g of s.genres || []) {
      cnt[g] = (cnt[g] || 0) + 1;
      sum[g] = (sum[g] || 0) + mineOf(s);
    }
  }
  const topRated = Object.keys(cnt)
    .filter((g) => cnt[g] >= 5)
    .map((g): [string, number] => [g, sum[g] / cnt[g]])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  return { most: rank(cnt, 5), topRated };
}

/** One review-level's rating distribution: the bars + its average + n. */
export type LevelDistribution = {
  /** [ratingKey, count][] in ascending 0.5–5★ order. */
  bars: [string, number][];
  avg: number;
  n: number;
};

/** Ascending 0.5–5★ keys — the column-chart x-axis for each level. */
const RATING_KEYS = [
  "0.5", "1", "1.5", "2", "2.5", "3", "3.5", "4", "4.5", "5",
] as const;

/**
 * The three per-level rating distributions (show / season / episode),
 * read straight from the snapshot's `ratingDistributionByLevel` — which
 * the bootstrap already built with the miniseries double-count rule. We
 * never re-bucket here (sketch tvRatingByLevelTile, ~330).
 */
export function ratingByLevel(
  byLevel: Record<"show" | "season" | "episode", Record<string, number>>,
): Record<"show" | "season" | "episode", LevelDistribution> {
  const build = (dist: Record<string, number>): LevelDistribution => ({
    bars: RATING_KEYS.map((k): [string, number] => [k, dist[k] ?? 0]),
    avg: avgFromDist(dist),
    n: Object.values(dist).reduce((a, b) => a + b, 0),
  });
  return {
    show: build(byLevel.show),
    season: build(byLevel.season),
    episode: build(byLevel.episode),
  };
}

/**
 * The rows behind “Genres vs. my baseline”: one row per rated SEASON
 * observation, each inheriting its show's genres. Uses the same season
 * definition (`isSeasonObservation`) and the same in-filter reviews as the
 * baseline it's drawn against (the filtered summary's season
 * distribution), so a genre's bar and the baseline are on one grain—under
 * `?watchedYear=2025`, a show's 2023 seasons don't count toward its genres.
 */
export function tvGenreRows(
  shows: Pick<EnrichedShow, "genres" | "reviews" | "isMiniseries">[],
  reviewMatches?: (review: Review) => boolean,
): { genres: string[]; rating: number }[] {
  return shows.flatMap((s) =>
    (s.reviews ?? [])
      .filter(
        (r) =>
          isSeasonObservation(r, s.isMiniseries) &&
          r.rating != null &&
          (!reviewMatches || reviewMatches(r)),
      )
      .map((r) => ({ genres: s.genres ?? [], rating: r.rating as number })),
  );
}

/** The full /television/stats view-model. */
export type TvStats = {
  lifetime: {
    shows: number;
    seasonReviews: number;
    episodeReviews: number;
    /** Seasons watched for the first time in the current calendar year —
        the season is TV's unit of new viewing, so a new season of a show
        watched years ago still counts. Rewatched seasons never do. */
    thisYear: number;
    /** The reconciled headline rating — the season-review average (equals
        the distribution chart's Seasons mean). The page's "avg season
        rating" and the genre-diverging baseline, both on the season grain. */
    avgRating: number;
    avgShow: number;
    avgSeason: number;
    avgEpisode: number;
  };
  ratingByLevel: Record<"show" | "season" | "episode", LevelDistribution>;
  genres: GenreRanking;
  divergingGenre: DivergingGenre;
  networks: NetworkRollup;
  conglomerate: Contrast;
  multiNetwork: MultiNetwork[];
  actors: Contrast;
  creators: Contrast;
  languages: Contrast;
  countries: Contrast;
  worldLean: WorldLean;
  overlap: OverlapCounts;
  types: [string, number][];
  temporal: {
    seasonPaceByDay: ReturnType<typeof doySeries>;
    seasonsByWeekday: [string, number][];
    seasonsByMonth: [string, number][];
    episodesByMonth: [string, number][];
    /** Season completions, weekday × recent-year stack. */
    seasonWeekdayMatrix: StackedMatrix;
    /** Season completions, month × recent-year stack. */
    seasonMonthMatrix: StackedMatrix;
  };
  /** Per-tile / per-band / page collapse decisions under the active filter
   *  (STATS-FILTERS §6) — computed live, same as the films dashboard. */
  collapse: CollapseResult;
};

/**
 * The narrowed TV corpus: the enriched shows (drive every analytical tile)
 * and the summary (drives lifetime + per-level distributions). Bundled so the
 * unfiltered and filtered paths feed the same compute body.
 */
type TvCorpus = {
  enrichedShows: EnrichedShow[];
  /**
   * The full snapshot corpus (enrichment-joined but never enrichment-GATED),
   * which drives the watch-cadence tiles. Separate from `enrichedShows`
   * because `getEnrichedShows()` drops any show without ratings or a cast —
   * correct for analytical tiles that need those fields, wrong for "when did
   * I watch things," where a freshly logged show would silently vanish from
   * the charts until the enrichment cron caught up. /films has always split
   * these two corpora (`snapFilms` vs `films` in film-stats.ts); this is the
   * TV side of the same split.
   */
  snapShows: Show[];
  summary: TvSummary;
};

/**
 * Resolve the corpus for a TV compute call.
 *
 * - No filters: shipped enriched shows + summary, BYTE-FOR-BYTE identical to
 *   the pre-filter behaviour.
 * - With filters: narrow the enrichment-joined Show[] via the SHARED
 *   `applyShowFilters` predicate (reused, not reimplemented), restrict the
 *   EnrichedShow[] to the survivors by TMDB id, and recompute the summary
 *   over the surviving shows (honouring the miniseries double-count rule).
 *
 * The summary counts only the reviews that themselves pass the filters
 * (`summarizeShowsInFilter`): a show surviving `?watchedYear=2026` on one
 * 2026 review must not bring its 2024 and 2025 reviews into the totals,
 * the rating distributions, or the averages.
 */
function resolveTvCorpus(filters?: ShowFilters): TvCorpus {
  if (!filters || !hasActiveFilter(filters)) {
    const { shows: snapShows, summary } = getShowsWithEnrichment();
    return { enrichedShows: getEnrichedShows(), snapShows, summary };
  }

  const { shows: enrichedSnap, summary: baseSummary } = getShowsWithEnrichment();
  const surviving = applyShowFilters(enrichedSnap, filters).map((a) => a.show);

  const survivingTmdbIds = new Set<number>();
  for (const s of surviving) {
    if (s.tmdb?.id != null) survivingTmdbIds.add(s.tmdb.id);
  }
  const enrichedShows = getEnrichedShows().filter((e) =>
    survivingTmdbIds.has(e.tmdbId),
  );
  const summary = summarizeShowsInFilter(surviving, filters, baseSummary);

  return { enrichedShows, snapShows: surviving, summary };
}

/**
 * Compute every TV dashboard number from the live fixtures.
 *
 * `filters` optional: omitted/empty → full corpus, identical to the pre
 * filter behaviour. Provided → the predicate-narrowed corpus (§9).
 */
export function computeTvStats(filters?: ShowFilters): TvStats {
  const { enrichedShows, snapShows, summary } = resolveTvCorpus(filters);
  // Only the reviews inside the active filter count toward any rating or
  // date below. With no filter active this is undefined, so every review
  // counts and the unfiltered page reads exactly as before.
  const filterActive = Boolean(filters && hasActiveFilter(filters));
  const reviewMatchesFilters = makeShowReviewFilter(filters);
  const ratingFilter = filterActive ? reviewMatchesFilters : undefined;
  // Canonical rating = the season signal, from in-filter reviews only.
  // Remapping `mine` to seasonRating here moves every analytical tile
  // (genres, people, networks, conglomerates, provenance, world lean) onto
  // season ratings at once, since they all read `mine`. The
  // rating-distribution-by-level tile is unaffected — it reads the
  // filtered summary's per-level histograms, not `mine`.
  const shows = enrichedShows.map((s) => ({
    ...s,
    mine: seasonRating(s, ratingFilter),
  }));

  // Corpus baseline = the mean canonical (season-derived) show rating, over
  // the ~139 rated shows. This is the diverging/contrast prior and the
  // reconciled "average rating" the page displays.
  const tAvg = meanOf(shows.map((s) => s.mine).filter((r): r is number => r != null));

  const acting = shows.filter(isActingShow);

  // Review dates split by level (season = the multi-year unit; episode
  // dates are current-year-only by how Serializd logging began).
  //
  // Read `snapShows`, NOT the enrichment-gated `shows` — a show logged
  // before the enrichment cron reaches it still belongs on a "when did I
  // watch" chart. See the TvCorpus comment.
  //
  // The level split goes through `modesForReview`, the same rule every
  // count on /television uses: a Show-level review on a miniseries is
  // also a season completion, and a notASeason pin plots as an episode
  // rather than a season. So the charts' 2026 line ends on the same
  // number as the “new in 2026” headline. `hasDatedWatch` drops a review
  // whose date is a placeholder (overrides.json#undatedReviews), since it
  // has no point to plot.
  //
  // Two gates beyond the level split, matching /films:
  // - `isFirstWatch` — these are discovery tiles, so a rewatched season
  //   doesn't plot a second point.
  // - `reviewMatchesFilters` — only watch events that actually satisfy
  //   the active filters count, so a show surviving `?watchedYear=2025`
  //   on one review can't leak an out-of-filter 2023 review into the
  //   cadence charts.
  const datesAtLevel = (level: "season" | "episode") =>
    snapShows.flatMap((s) =>
      (s.reviews || [])
        .filter(
          (r) =>
            modesForReview(
              r.level,
              s.isMiniseries,
              hasReviewOverride(r, "notASeason"),
            ).includes(level) &&
            hasDatedWatch(r) &&
            isFirstWatch(r) &&
            reviewMatchesFilters(r),
        )
        .map((r) => r.watchedDate),
    );
  const seasonDates = datesAtLevel("season");
  const episodeDates = datesAtLevel("episode");

  // "New this year" on TV = SEASONS watched for the first time this year.
  // The season is the unit of new television, not the show: returning to a
  // long-running series for a new season is new viewing, and it counts. So
  // this is deliberately NOT a show-discovery metric (which would drop every
  // continuing series) and NOT `summary.thisYearCount` (which counted any
  // show with review activity this year — a rewatch alone pulled a show in).
  // /films counts titles because a film has no season grain; the shared rule
  // is "count first watches of the unit," and the unit differs by cluster.
  //
  // Counted through `firstWatchesInYearByMode`—the same helper the
  // /television landing's “{n} new in {year}” reads—restricted to the
  // reviews inside the active filters, so the dashboard and the landing
  // report one number. The cadence tiles above route through the same
  // `modesForReview` rule, so this headline is also where the 2026 pace
  // line ends.
  //
  // Computed here rather than in `summarizeShows` because the persisted
  // summary is written by the refresh scripts (a separate implementation),
  // so the unfiltered page would read the old number while the filtered path
  // recomputed. Computing live keeps both paths on one definition and drops
  // the staleness of a count baked at cron-write time.
  const newSeasonsThisYear = firstWatchesInYearByMode(
    snapShows,
    currentLocalYear(),
    reviewMatchesFilters,
  ).counts.season;

  const byLevel = summary.ratingDistributionByLevel;

  // Recent years drive the season stacked-by-year tiles.
  const seasonYears = recentYears(seasonDates);
  const seasonYearLabels = seasonYears.map(String);

  // The displayed corpus average AND the genre-diverging are on the SEASON
  // grain: each rated season is one observation, inheriting its show's
  // genres. So the headline average and the diverging baseline read the
  // same number as the rating-distribution chart's Seasons view (≈3.23) —
  // no per-title-vs-per-review discrepancy. (The per-show `tAvg` above
  // stays the shrinkage prior for the people/network/etc. tiles, which gate
  // on distinct titles and never display a baseline, so the grains don't
  // collide on screen.)
  const seasonMean = avgFromDist(byLevel.season);
  const genreRows = tvGenreRows(shows, ratingFilter);

  const stats: Omit<TvStats, "collapse"> = {
    lifetime: {
      shows: summary.totalShows,
      seasonReviews: summary.totalSeasonReviews,
      episodeReviews: summary.totalEpisodeReviews,
      // Seasons watched for the first time this year (see above) — NOT the
      // persisted summary's activity-based show count.
      thisYear: newSeasonsThisYear,
      // The reconciled headline = the season-review average (same number
      // the distribution chart's Seasons view shows), not the per-title
      // mean — so the two never read as a discrepancy.
      avgRating: seasonMean,
      avgShow: avgFromDist(byLevel.show),
      avgSeason: avgFromDist(byLevel.season),
      avgEpisode: avgFromDist(byLevel.episode),
    },
    ratingByLevel: ratingByLevel(byLevel),
    genres: genreRanking(shows),
    divergingGenre: divergingGenre(genreRows, seasonMean, 8),
    networks: networkRollup(shows),
    conglomerate: contrastE(
      shows,
      (s) => [conglomerateOfNet(s.networks)],
      mineOf,
      5,
      8,
      3,
      tAvg,
    ),
    multiNetwork: multiNetworkShows(shows),
    actors: contrastE(acting, tvActorNames, mineOf, 4, 8, 2, tAvg),
    creators: contrastE(acting, creatorNames, mineOf, 3, 8, 2, tAvg),
    languages: contrastE(
      shows,
      (s) => (s.language ? [normalizeLanguage(s.language)] : []),
      mineOf,
      4,
      8,
      3,
      tAvg,
      languageName,
    ),
    countries: contrastE(
      shows,
      (s) => (s.country ? [normalizeCountry(s.country)] : []),
      mineOf,
      4,
      8,
      3,
      tAvg,
      countryName,
    ),
    worldLean: worldLean(shows),
    overlap: overlapCounts(shows),
    // Type chart: the displayed label (`showTypeLabel`), so the owner's
    // miniseries flag decides the Miniseries slice, not TMDB's type.
    types: rank(
      shows.reduce<Record<string, number>>((acc, s) => {
        const t = showTypeLabel(s.isMiniseries, s.type);
        if (t) acc[t] = (acc[t] || 0) + 1;
        return acc;
      }, {}),
    ),
    temporal: {
      seasonPaceByDay: doySeries(seasonDates),
      seasonsByWeekday: weekdayTally(seasonDates),
      seasonsByMonth: monthTally(seasonDates),
      episodesByMonth: monthTally(episodeDates),
      seasonWeekdayMatrix: {
        cats: [...WEEKDAYS],
        segments: seasonYearLabels,
        matrix: weekdayByYearMatrix(seasonDates, seasonYears),
      },
      seasonMonthMatrix: {
        cats: [...MONTHS],
        segments: seasonYearLabels,
        matrix: monthByYearMatrix(seasonDates, seasonYears),
      },
    },
  };

  // Live degradation: resolve every tile's rung, every band's state, and the
  // page verdict from the narrowed view-model — same engine the films
  // dashboard runs (§6). Before this, the TV page rendered every tile as full.
  return {
    ...stats,
    collapse: collapse("television", TV_TILES, tvTileSurvival(stats, filters)),
  };
}

/**
 * Derive every TV tile's surviving-n + self-reference flag from the computed
 * view-model and the active filter — the TV counterpart of `filmTileSurvival`.
 * Pure: the same stats always map to the same survival, so it's unit-testable
 * against the fixtures.
 */
export function tvTileSurvival(
  s: Omit<TvStats, "collapse">,
  filters?: ShowFilters,
): TileSurvival[] {
  const f = filters ?? {};

  // Tiles whose primary axis the user pinned to a SINGLE include value: their
  // distribution is self-referential and collapses to a one-value readout
  // (§5/§6). A lone rating also flattens the genre-divergence tile (every
  // surviving season shares that rating, so every genre averages to it).
  const selfRef = new Set<string>();
  const pin = (active: boolean, ...ids: string[]) => {
    if (active) for (const id of ids) selfRef.add(id);
  };
  pin(one(f.ratings), "rating-distribution-by-level", "genres-vs-baseline");
  pin(one(f.genres), "genres", "genres-vs-baseline");
  pin(one(f.actors), "actors");
  pin(one(f.creators), "creators");
  pin(one(f.languages), "languages", "language-x-country");
  pin(one(f.countries), "countries");
  pin(one(f.networks), "networks");
  pin(one(f.conglomerates), "by-conglomerate");
  pin(one(f.types), "type");

  const corpus = s.lifetime.shows;

  // The rating-distribution tile carries a show/season/episode level toggle, so
  // it survives if ANY level has bars to plot — count the richest level.
  const ratingBuckets = Math.max(
    ...(["show", "season", "episode"] as const).map(
      (lvl) => s.ratingByLevel[lvl].bars.filter(([, c]) => c > 0).length,
    ),
  );
  // Season review events feed the pace line (a show can contribute several).
  const seasonEvents = s.temporal.seasonsByWeekday.reduce((t, [, n]) => t + n, 0);

  const surv: Record<
    string,
    { survivingN: number; degradeToReadout?: boolean }
  > = {
    // The corpus
    lifetime: { survivingN: corpus },
    "rating-distribution-by-level": { survivingN: ratingBuckets },
    type: { survivingN: s.types.length },
    // Taste — genres bar counts plotted (non-empty) genres; it's navigational
    // (immortal in the catalog), so it rides the chart down to a single
    // clickable bar. genres-vs-baseline counts genres that have ESCAPED
    // shrinkage — per-genre n ≥ m/2 = 4 for TV (m = 8). A divergence built on
    // genres all pulled to baseline is flat and unreadable, so gating on the
    // escaped-genre count (vs. the old raw-corpus gate, which let the chart
    // render below the m=8 prior with every bar near-flat) keeps the tile's
    // viability aligned with the same per-genre sample the shrinkage depends on.
    // Mirrors films (count ≥ m/2 = 10 at m = 20) with the tile floor of 2.
    genres: { survivingN: s.genres.most.length },
    "genres-vs-baseline": {
      survivingN: s.divergingGenre.filter((g) => g.count >= 4).length,
    },
    // People
    actors: versus(s.actors),
    creators: versus(s.creators),
    // Where it comes from
    "world-cinema-lean": { survivingN: corpus },
    "language-x-country": { survivingN: s.overlap.topPairs.length },
    languages: versus(s.languages),
    countries: versus(s.countries),
    // How it reached me. Networks is a NetworkRollup ({most, topRated}), not a
    // Contrast ({most, major}), so it can't use the shared `versus` helper: it
    // survives on the most-logged column and degrades to a readout when the
    // highest-rated side drops below the same per-column versus floor every
    // other versus tile reads (ARCHETYPE_FLOORS.versus), rather than a literal.
    networks: {
      survivingN: s.networks.most.length,
      degradeToReadout: s.networks.topRated.length < ARCHETYPE_FLOORS.versus,
    },
    "by-conglomerate": versus(s.conglomerate),
    "shows-across-networks": { survivingN: s.multiNetwork.length },
    // When I watch
    "season-pace": { survivingN: seasonEvents },
    "seasons-by-month": { survivingN: sumMatrix(s.temporal.seasonMonthMatrix.matrix) },
    "seasons-by-weekday": {
      survivingN: sumMatrix(s.temporal.seasonWeekdayMatrix.matrix),
    },
    "episodes-by-month": {
      survivingN: s.temporal.episodesByMonth.filter(([, n]) => n > 0).length,
    },
  };

  return TV_TILES.map((tile) => ({
    id: tile.id,
    survivingN: surv[tile.id]?.survivingN ?? 0,
    selfReferenced: selfRef.has(tile.id),
    degradeToReadout: surv[tile.id]?.degradeToReadout ?? false,
  }));
}
