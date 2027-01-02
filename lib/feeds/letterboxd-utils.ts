// ─────────────────────────────────────────────────────────────────
// Letterboxd — pure helpers + public types.
//
// This file has no server-only imports (no `node:fs`, no `server-only`
// barrier) so it's safe to import from client components. Types live
// here too so client components can type their props without reaching
// into the server-only `letterboxd.ts`.
//
// Server-only logic (snapshot reading, TMDB enrichment, CSV/RSS
// parsing) lives in `letterboxd.ts` and re-exports these types.
//
// Wave B entity filters (WS6) canonicalize with the SAME pure helpers
// the stats compute uses (studio/people/provenance canon) so a filter
// param value and the stats-tile row it deep-links from are identical.
// Those modules are pure + client-safe, so importing them here keeps
// this module client-bundle-safe.
// ─────────────────────────────────────────────────────────────────

import { facetHit, type FacetGroup } from "./slug";
import { parseDimension } from "./stats/filter-url";
import { twelveMonthWindowStart } from "./current-year";
import { canonStudio, conglomerateOfStudio } from "./stats/studio-canon";
import { filmActorNames } from "./stats/people";
import {
  budgetTierLabel,
  countryName,
  languageName,
  normalizeCountry,
  normalizeLanguage,
} from "./stats/provenance";

// ─── Public types ────────────────────────────────────────────────

export type Review = {
  /**
   * Letterboxd RSS `<guid>` for the underlying review object — stable
   * identity across edits to watchedDate, rating, or prose. Used by
   * the RSS-incremental refresh as the primary dedupe key so an edit
   * to watchedDate doesn't get treated as a brand-new watch event.
   *
   * Optional because reviews bootstrapped from the CSV export pre-
   * date this field; the RSS refresh backfills the guid the first
   * time it sees a CSV-imported review match by watchedDate.
   */
  guid?: string;
  /** ISO date (day precision) — when the film was watched. */
  watchedDate: string;
  /** ISO date — when the review was published on Letterboxd. */
  reviewDate: string;
  /**
   * 0.5 to 5.0 in 0.5 increments, or null if unrated.
   *
   * **Convention: unrated MUST be `null`, never `0`.** Letterboxd's
   * rating range starts at 0.5; a value of `0` is not meaningful and
   * would be rendered by `<StarRating>` as five outlined empty stars
   * with the misleading SR announcement "Rated 0 out of 5 stars."
   * The parser normalizes any rating-absent diary entry to `null`.
   */
  rating: number | null;
  rewatch: boolean;
  containsSpoilers: boolean;
  /** Plain text. Paragraphs split on `\n\n`. Renders as <p> blocks. */
  reviewText: string;
  /** User-set Letterboxd tags. */
  tags: string[];
};

/**
 * True when a review represents a FIRST watch — i.e. the film was new
 * to Malcolm at that moment.
 *
 * This is the discovery predicate. Tiles that answer “what did I watch”
 * in the sense of “what was new to me” (the temporal / watch-pace band)
 * filter on it, so a rewatch never plots a second discovery event.
 *
 * Deliberately NOT applied to `lifetime.hours`, which is a time-spent
 * measure: sitting through a film a second time really is a second
 * block of hours. That asymmetry is intentional — see the comment on
 * the hours accumulator in `stats/film-stats.ts` before “fixing” it.
 */
export function isFirstWatch(review: Review): boolean {
  return !review.rewatch;
}

/**
 * How many films were NEW to Malcolm in `year`—the single definition of
 * “films in {year}” shared by the /films landing's StatsBand and the
 * /films/stats dashboard's “new this year” tile, so the two numbers can
 * never disagree.
 *
 * A film belongs to the year of its EARLIEST first watch. Rewatching an
 * old favourite doesn't pull it into this year, and a film whose only
 * logged watch is a rewatch belongs to no year at all. The count is per
 * TITLE, not per watch event.
 *
 * `reviewMatches` narrows which reviews are considered—the dashboard
 * passes its active filters (`makeReviewFilter`), the landing passes
 * nothing, which considers every review.
 */
export function countFilmsFirstWatchedInYear(
  films: Pick<Film, "reviews">[],
  year: number,
  reviewMatches: (review: Review) => boolean = () => true,
): number {
  const prefix = `${year}-`;
  return firstWatchDates(films, reviewMatches).filter((d) => d.startsWith(prefix))
    .length;
}

/**
 * One date per film: the day it became new to Malcolm (its earliest
 * first watch among the reviews `reviewMatches` keeps). A film whose
 * only logged watches are rewatches contributes nothing.
 *
 * This is the single discovery rule behind every "new" number—the
 * landing's “N new in {year}”, the stats page's “new this year”, and
 * the first-watch pace, month, and weekday charts—so a film is never
 * counted twice in one of them and the charts' totals match the count.
 */
export function firstWatchDates(
  films: Pick<Film, "reviews">[],
  reviewMatches: (review: Review) => boolean = () => true,
): string[] {
  const dates: string[] = [];
  for (const film of films) {
    // Dates are day-precision ISO (YYYY-MM-DD), so a plain string
    // comparison is chronological.
    let discoveredOn: string | null = null;
    for (const review of film.reviews || []) {
      if (!reviewMatches(review)) continue;
      if (!isFirstWatch(review) || !review.watchedDate) continue;
      if (discoveredOn === null || review.watchedDate < discoveredOn) {
        discoveredOn = review.watchedDate;
      }
    }
    if (discoveredOn !== null) dates.push(discoveredOn);
  }
  return dates;
}

/**
 * How many REWATCH reviews were logged in `year` (by watch date). The
 * landing names this beside “N new in {year}” so a reader can see why
 * the year's reviews outnumber its new films. Counted per review, the
 * same grain as the rewatch grid it links to
 * (/films/reviews?watch=rewatch&watchedYear={year}).
 */
export function countRewatchesInYear(
  films: Pick<Film, "reviews">[],
  year: number,
): number {
  const prefix = `${year}-`;
  let count = 0;
  for (const film of films) {
    for (const review of film.reviews || []) {
      if (review.rewatch && review.watchedDate?.startsWith(prefix)) count++;
    }
  }
  return count;
}

/**
 * Rating distribution over FIRST-WATCH reviews only, keyed "0.5" … "5".
 *
 * The rating bars on /films and /films/stats count these, not every
 * review: a rewatch is a second opinion of a film already counted, and
 * each bar links to the first-watch grid for that rating
 * (/films/reviews?rating={k}&watch=first), which shows one card per
 * film at the rating it got the first time. Counting first watches only
 * is what makes a bar's number equal the cards it lands on.
 *
 * `reviewMatches` narrows to the active filters, as everywhere else.
 */
export function firstWatchRatingDistribution(
  films: Pick<Film, "reviews">[],
  reviewMatches: (review: Review) => boolean = () => true,
): Record<string, number> {
  const dist: Record<string, number> = {};
  for (const film of films) {
    for (const review of film.reviews || []) {
      if (!isFirstWatch(review) || review.rating === null) continue;
      if (!reviewMatches(review)) continue;
      const key = String(review.rating);
      dist[key] = (dist[key] ?? 0) + 1;
    }
  }
  return dist;
}

export type TmdbMeta = {
  /** TMDB movie id. Sticky across refreshes once resolved — used as canonical join key for the Film. */
  id: number;
  /** Relative path like "/abc123.jpg". Render via `https://image.tmdb.org/t/p/w342${posterPath}`. */
  posterPath: string | null;
  backdropPath: string | null;
  /** TMDB genre names, e.g. ["Drama", "Thriller"]. */
  genres: string[];
  /** Minutes. */
  runtime: number | null;
  director: string | null;
};

export type Film = {
  /** Canonical id: TMDB id (preferred) or `${letterboxdSlug}-${releaseYear}` as the seed identity before TMDB resolves. */
  id: string;
  /** Renderable / URL field. Never used as a join key on its own — slugs can rename. */
  letterboxdSlug: string;
  /** Canonical Letterboxd film URL. */
  letterboxdUrl: string;
  title: string;
  releaseYear: number;
  /** ISO date — earliest watched date across all reviews. */
  firstWatchedDate: string;
  /** ISO date — most recent watched date across all reviews. Primary
   *  grid sort key (newest watch at top); for non-rewatched films
   *  this equals firstWatchedDate. */
  latestWatchedDate: string;
  /** ISO date — earliest review publication date. */
  firstReviewDate: string;
  /** ISO date — most recent review publication date. */
  latestReviewDate: string;
  /**
   * Most recent review's rating. Surfaced on the card when no
   * per-review filter is active. Inherits the same null-not-zero
   * convention as `Review.rating` — unrated is `null`, never `0`.
   */
  primaryRating: number | null;
  /** Most recent review's liked flag. */
  liked: boolean;
  /** Sorted reviewDate desc (newest first). Only includes prose reviews — rating-only diary entries are filtered out at snapshot-write time. */
  reviews: Review[];
  /** TMDB enrichment. Null if no TMDB match was found. */
  tmdb: TmdbMeta | null;
  /** Resolved at snapshot time: Letterboxd CDN > TMDB > null. */
  posterUrl: string | null;
  /** TMDB-derived fallback used by the card's onError swap when posterUrl 404s. */
  posterFallbackUrl: string | null;
  /**
   * Enrichment delta (cast, writers, studios, country, language, budget,
   * release, collection) joined by TMDB id in lib/feeds/review-corpus.ts.
   * Present only on the corpus the reviews pages filter with; absent on
   * the snapshot-only getFilms() corpus. Server-side filtering reads it;
   * strip before serializing cards to the client. Type-only import (erased
   * at build) so this client-safe module never pulls in the fixture reader.
   */
  enrichment?: import("./enrichment").EnrichedFilm;
  /** Precomputed at snapshot-write time for O(1) filter membership checks. Unique ratings across reviews. */
  ratingSet: number[];
  /**
   * Precomputed at snapshot-write time. Unique years from reviews'
   * **watchedDate** — the user-facing event for the watched-year
   * filter chip rail. Was previously derived from reviewDate, which
   * silently mismatched the watchedYear filter semantics for
   * festival/diary-lag films (watched 2024, reviewed 2025).
   */
  watchedYearSet: number[];
};

export type FilmsSummary = {
  totalFilms: number;
  totalReviews: number;
  /** Per-review rating buckets keyed as "0.5", "1", ..., "5". */
  ratingDistribution: Record<string, number>;
  /** Per-film genre counts. A film with two genres adds to both. */
  genreDistribution: Record<string, number>;
  /** Per-film decade counts keyed as "2020s", "2010s", etc. */
  decadeDistribution: Record<string, number>;
};

/**
 * Recompute a FilmsSummary from a (narrowed) film array — the request-time
 * mirror of the snapshot writer's `recomputeSummary`
 * (scripts/incremental-rss-refresh.mjs). Pure and client-safe (no fs).
 *
 * The snapshot ships a corpus-wide summary; the stats filters need a summary
 * over the predicate-narrowed subset. Rather than re-deriving the
 * distributions inside each stats tile, the stats entrypoints narrow the
 * corpus, call this once, and feed the result through the same compute path
 * the unfiltered dashboard uses. The counting rules match the writer EXACTLY
 * (per-review ratings, per-film genres/decades) so a no-filter narrowing
 * reproduces the shipped summary byte-for-byte.
 *
 * No "this year" count lives here. It used to, keyed off latestWatchedDate,
 * which counted a film into whatever year it was LAST watched — so a rewatch
 * moved an old film into the current year. The dashboards now compute a
 * first-watch (discovery) count live in film-stats.ts / tv-stats.ts instead,
 * which also avoids the staleness of a figure baked at snapshot-write time.
 */
export function summarizeFilms(
  films: Film[],
  // Which reviews count. Under a date or rating filter only the reviews
  // that satisfy it do: a film kept by its 2026 review must not bring
  // its 2024 review's rating into a 2026 chart. Defaults to every review
  // (the snapshot writer's rule).
  reviewMatches: (review: Review) => boolean = () => true,
): FilmsSummary {
  let totalReviews = 0;
  const ratingDistribution: Record<string, number> = {};
  const genreDistribution: Record<string, number> = {};
  const decadeDistribution: Record<string, number> = {};

  for (const film of films) {
    const reviews = film.reviews.filter(reviewMatches);
    totalReviews += reviews.length;
    // Ratings are per-review (a rewatch with two ratings counts twice);
    // unrated reviews (null) contribute nothing.
    for (const r of reviews) {
      if (r.rating !== null) {
        const key = String(r.rating);
        ratingDistribution[key] = (ratingDistribution[key] ?? 0) + 1;
      }
    }
    // Genres are per-film (a two-genre film adds to both buckets).
    if (film.tmdb?.genres) {
      for (const g of film.tmdb.genres) {
        genreDistribution[g] = (genreDistribution[g] ?? 0) + 1;
      }
    }
    if (Number.isFinite(film.releaseYear)) {
      const decade = `${Math.floor(film.releaseYear / 10) * 10}s`;
      decadeDistribution[decade] = (decadeDistribution[decade] ?? 0) + 1;
    }
  }

  return {
    totalFilms: films.length,
    totalReviews,
    ratingDistribution,
    genreDistribution,
    decadeDistribution,
  };
}

// ─── Lists + favorites (editorial landing) ───────────────────────
//
// These are pulled from Letterboxd (the platform is the curation
// surface — Malcolm arranges his lists and favorites there, the
// site reflects them) by a separate slow-cadence scrape pass, NOT
// the daily RSS-incremental path. See scripts/refresh-films-lists.mjs.
// Both reference the review corpus by `letterboxdSlug` so the landing
// can render rich FilmCards; the captured title/poster fields are a
// standalone fallback for any entry not in the reviewed corpus (you
// can favorite or list a film you haven't written up).

/**
 * One of Malcolm's public Letterboxd lists. `filmSlugs` is the
 * list's running order (Letterboxd preserves manual / ranked order
 * in the page markup), so the landing and the list-detail page
 * render films in the order he arranged them. `description` carries
 * the list's prose — for the ranked lists that's the methodology
 * note ("star rating disregarded and fully editorialized"), which is
 * the editorial voice we surface rather than per-film blurbs.
 */
export type FilmList = {
  /** URL slug from letterboxd.com/<user>/list/<slug>/. */
  slug: string;
  /** Human title from the list page's og:title. */
  title: string;
  /** List prose / ranking methodology from og:description. May be "". */
  description: string;
  /** Ordered Letterboxd film slugs (list running order preserved). */
  filmSlugs: string[];
  /** Canonical Letterboxd list URL. */
  url: string;
};

/**
 * A single Letterboxd profile favorite. `slug` is the Letterboxd
 * film slug (matches `Film.letterboxdSlug` for a corpus join); the
 * remaining fields are captured straight off the profile so a
 * favorite that isn't in the reviewed corpus still renders a poster
 * card. Stored in profile order (Letterboxd lets you arrange them).
 */
export type FilmFavorite = {
  slug: string;
  title: string;
  releaseYear: number | null;
  /**
   * w342 TMDB poster, resolved at scrape time via the corpus
   * enricher (title+year search). Favorites are often rating-only
   * films absent from the prose-only corpus, so the poster can't be
   * borrowed from a corpus Film — but a TMDB poster keeps the
   * favourite tile's 2:3 aspect consistent with every other poster
   * on the site (the Letterboxd og:image is a 16:9 social crop, the
   * wrong shape here). Null if TMDB had no match.
   */
  posterUrl: string | null;
  letterboxdUrl: string;
};

// ─── Genre slug helpers ──────────────────────────────────────────

/**
 * Convert a TMDB genre name to a URL-safe slug. Lowercase, spaces
 * to hyphens, strip anything that isn't alphanumeric-or-hyphen.
 *
 * Examples:
 *   "Horror"          → "horror"
 *   "Science Fiction" → "science-fiction"
 *   "TV Movie"        → "tv-movie"
 *
 * Used for the dedicated /films/genre/[slug] long-tail SEO routes.
 * The reverse lookup (slug → genre name) is done by walking the
 * snapshot's genreDistribution at request time and matching slugs
 * — see findGenreBySlug below. Avoids hardcoding a genre↔slug map
 * so a new TMDB genre lights up the route automatically once it
 * appears in any film's tmdb.genres.
 */
export function slugifyGenre(genre: string): string {
  return genre
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
}

/**
 * Reverse-lookup a TMDB genre name from a URL slug. Walks the
 * snapshot's genreDistribution keys (typically <20 genres) so this
 * is O(genres) — trivial. Returns null when the slug doesn't match
 * any active genre — caller should `notFound()`.
 */
export function findGenreBySlug(
  genreDistribution: Record<string, number>,
  slug: string,
): string | null {
  for (const genre of Object.keys(genreDistribution)) {
    if (slugifyGenre(genre) === slug) return genre;
  }
  return null;
}

// ─── Filter + sort spec ──────────────────────────────────────────

/**
 * Watched-date filter. `watchedYears` (multi-select set of exact
 * years) and `watchedWindow` (rolling) are mutually exclusive —
 * discriminated union enforces this at the type level so callers
 * can't accidentally set both and watch the impl pick one
 * arbitrarily. The empty branch makes the whole sub-filter
 * optional.
 *
 * Filters by `review.watchedDate`, not `review.reviewDate` — the
 * user-facing event is when Malcolm watched the film, not when he
 * later typed up the review. The two are usually within a day of
 * each other, but festival watches and review-after-the-fact
 * entries can diverge by weeks.
 *
 * `watchedYears` is an array (not a single number) so the chip
 * rail can multi-select like `ratings` and `genres` — clicking
 * 2026 alongside 2024 keeps both active.
 */
type WatchedDateFilter =
  | { watchedYears: number[]; watchedWindow?: never }
  | { watchedWindow: "12mo"; watchedYears?: never }
  | { watchedYears?: undefined; watchedWindow?: undefined };

/**
 * Which kind of watch a review must be (?watch=). "first" keeps only
 * first-watch reviews, "rewatch" only rewatches; absent keeps both.
 * Composes with every other per-review filter, so
 * ?rating=3.5&watch=first is "films I gave 3.5★ the first time".
 */
export type WatchKind = "first" | "rewatch";
export const WATCH_KINDS: readonly WatchKind[] = ["first", "rewatch"];

export type FilmFilters = {
  /** Empty/undefined = no filter. Otherwise: keep film if any review's rating ∈ this set. */
  ratings?: number[];
  /** First watches or rewatches only (?watch=first|rewatch). Per-review. */
  watch?: WatchKind;
  releaseYearMin?: number;
  releaseYearMax?: number;
  /** Empty/undefined = no filter. Otherwise: keep film if film's genres intersect this set. */
  genres?: string[];
  /** Free-text search (?q=, or the legacy ?title=), length ≥ 2. Matches
   *  a film whose title, director, cast, writers, studios, studio group,
   *  language, or country matches (see catalog-search.ts). */
  searchQuery?: string;
  /** Director search (?director=), length ≥ 2. Separate field from
   *  title so "everything by X" is its own lens. */
  directorQuery?: string;
  /**
   * Runtime (length) buckets — empty/undefined = no filter.
   * Otherwise keep the film if its tmdb.runtime falls in ANY selected
   * bucket (OR within the facet). Values are RUNTIME_BUCKETS ids
   * ("lt90", "90-120", "120-150", "gt150"). A film with null runtime
   * is dropped when this filter is active (nothing to bucket).
   */
  runtimeBuckets?: string[];
  // ── Wave B entity facets (WS6) ──────────────────────────────────
  // Each is a set of selected entity SLUGS (slugifyEntity of the
  // canonical display name). OR within a facet, AND across facets. A
  // film matches when any of its canonical values for that facet (read
  // from `film.enrichment` + the shared canonicalizers) slugifies into
  // the selected set; a film with no enrichment can't confirm a match
  // and is dropped when that facet is active. The vocabulary is
  // identical to the stats tiles, so every tile row deep-links here.
  /**
   * EXACT director name slugs. Distinct from `directorQuery` (the fuzzy
   * ?director= search box): this is set only by the /films/director/[slug]
   * route (and resolves from a tile deep-link), never from a query param,
   * so the route's exact-director scope can't collide with the fuzzy
   * search. Read from the thin snapshot (tmdb.director), so it works
   * without enrichment.
   */
  directors?: string[];
  /** Top-10-billed actor name slugs. */
  actors?: string[];
  /** Writer name slugs. */
  writers?: string[];
  /** Canonical studio (canonStudio) name slugs. */
  studios?: string[];
  /** Owning conglomerate (conglomerateOfStudio) name slugs. */
  conglomerates?: string[];
  /** Original-language display-name slugs (e.g. "french"). */
  languages?: string[];
  /** Country-of-origin display-name slugs (e.g. "united-states"). */
  countries?: string[];
  /** Release classification slugs ("theatrical" | "limited" | "streaming" | "unknown"). */
  releaseTypes?: string[];
  /** Budget-tier label slugs (budgetTierLabel). */
  budgetTiers?: string[];
  /** Release-decade slugs ("2010s", "1990s", …) — derived from releaseYear. */
  decades?: string[];
  /** TMDB collection (franchise) name slugs. */
  collections?: string[];
  // ── Exclusion (NOT) facets — stats-page query model (STATS-FILTERS §2) ──
  // Each mirrors an includable dimension above. A film is DROPPED if it
  // matches ANY excluded value in a dimension (AND NOT), composed with the
  // include logic (OR within a dimension, AND across). Empty/undefined = no
  // exclusion. These are ADDITIVE and backward-compatible: the reviews
  // surfaces never set them, so their behaviour is unchanged. Only the stats
  // dashboards (and inherited reviews deep-links, §11) populate them.
  //
  // Exclusion semantics, per dimension:
  // - For the enrichment-backed facet dimensions, exclude if facetHit on the
  //   excluded slug set (the value is present → drop).
  // - For genres, exclude if the film's genres intersect the excluded set.
  // - For ratings, exclude a film whose qualifying review's rating is in the
  //   excluded set (handled in the per-review pass).
  excludeRatings?: number[];
  /**
   * Watched-year exclusion (AND NOT) — drop a film whose qualifying review
   * was watched in any excluded year. Unlike `watchedYears` (which sits in
   * the mutually-exclusive WatchedDateFilter union with `watchedWindow`),
   * this is an independent per-review gate: it composes with an include-year
   * set, the rolling window, or neither. Handled in the per-review pass.
   */
  excludeWatchedYears?: number[];
  excludeGenres?: string[];
  excludeRuntimeBuckets?: string[];
  excludeDirectors?: string[];
  excludeActors?: string[];
  excludeWriters?: string[];
  excludeStudios?: string[];
  excludeConglomerates?: string[];
  excludeLanguages?: string[];
  excludeCountries?: string[];
  excludeReleaseTypes?: string[];
  excludeBudgetTiers?: string[];
  excludeDecades?: string[];
  excludeCollections?: string[];
  // Both queries are carried here so generateMetadata can noindex the
  // search state; the actual hybrid matching is precomputed server-side
  // (per field, then intersected) and passed to applyFilters as
  // `matchIds` — keeps this client-safe module free of the Fuse dep.
} & WatchedDateFilter;

/**
 * Runtime (length) filter buckets. Static set — unlike genre/year,
 * the options don't grow with the corpus, so no per-request
 * derivation. Boundaries are non-overlapping: a 90m film lands in
 * "90–120m", a 120m film in "90–120m", a 150m film in "120–150m".
 * Exported so FilmsShell renders the chip rail from the same source
 * the predicate reads.
 */
export const RUNTIME_BUCKETS = [
  { id: "lt90", label: "Under 90m" },
  { id: "90-120", label: "90–120m" },
  { id: "120-150", label: "120–150m" },
  { id: "gt150", label: "Over 150m" },
] as const;

export type RuntimeBucketId = (typeof RUNTIME_BUCKETS)[number]["id"];

/**
 * True if a runtime (minutes) falls in the given bucket. Half-open
 * boundaries keep the buckets non-overlapping: [_,90) / [90,120] /
 * (120,150] / (150,_). Unknown bucket ids return false so a tampered
 * ?runtime= value matches nothing rather than throwing.
 */
export function runtimeInBucket(runtime: number, bucketId: string): boolean {
  switch (bucketId) {
    case "lt90":
      return runtime < 90;
    case "90-120":
      return runtime >= 90 && runtime <= 120;
    case "120-150":
      return runtime > 120 && runtime <= 150;
    case "gt150":
      return runtime > 150;
    default:
      return false;
  }
}

/**
 * Single source of truth for valid sort dimensions. The runtime
 * VALID_SORTS array (used for URL parsing) and the FilmSort type
 * are both derived from this — no hand-keeping two parallel lists
 * in sync. Order matters: it dictates the runtime guard's iteration
 * order and is the order the UI walks when building the <select>.
 *
 * Most recent watch first (`latest-watched-desc`) is the default
 * — mirrors the snapshot's pre-sorted order (latestWatchedDate
 * desc + within-day csvRowIdx tiebreaker).
 */
export const FILM_SORTS = [
  "latest-watched-desc",
  "latest-watched-asc",
  "first-review-desc",
  "first-review-asc",
  "latest-review-desc",
  "release-year-desc",
  "release-year-asc",
  "rating-desc",
  "rating-asc",
] as const;

export type FilmSort = (typeof FILM_SORTS)[number];

/** The default sort when none is specified — preserves the
 *  watch-chronological order baked into the snapshot. */
export const DEFAULT_FILM_SORT: FilmSort = "latest-watched-desc";

/**
 * Output of applyFilters: the surviving film + the qualifying review
 * to surface on the card and use for grid positioning. When a
 * per-review filter (ratings, watch kind, or watchedYears/watchedWindow)
 * is active, `qualifyingReview` is the **most recent** review that
 * qualifies and `positionDate` is that review's `watchedDate`, so the
 * grid's order, the card's dateline, and the filter all name the same
 * watch. (The review's write date only breaks ties on one watch day.)
 *
 * When no per-review filter is active, `qualifyingReview` is the
 * most recent review overall and `positionDate` is the active
 * sort dimension's date.
 */
export type AppliedFilm = {
  film: Film;
  /**
   * The qualifying review under active per-review filters, or null
   * when the film has no reviews. Typing as nullable forces every
   * consumer to null-check before accessing review fields — keeps
   * the snapshot-with-empty-reviews edge case from crashing the
   * grid render.
   */
  qualifyingReview: Review | null;
  cardRating: number | null;
  positionDate: string;
  /**
   * True when ratings / watchedYears / watchedWindow narrowed the
   * result set — i.e. the qualifying review represents a specific
   * watch event the filter matched. FilmCard reads this to swap
   * its dateline from "First watched [first-watch date]" to
   * "Watched [qualifying-review's watch date]" so the card and
   * the grid position agree on which watch is being represented.
   * False when the result set is shaped only by per-film filters
   * (releaseYear / genre) or by sort alone.
   */
  perReviewFilterActive: boolean;
};

// ─── Filtering + sorting ──────────────────────────────────────────

/**
 * Apply per-film and per-review filters, then sort the result.
 *
 * Per-film filters (releaseYear, genres) drop a film entirely when
 * the film itself doesn't match. Per-review filters (ratings, watch
 * kind, watchedYears, watchedWindow) drop a film when none of its
 * reviews match — and when ANY of these filters is active, the
 * surviving film's "qualifying review" is the most recent review that
 * passes all per-review predicates, and the grid position uses that
 * review's watch date (so the card and the grid agree on which
 * review is being represented).
 *
 * When no per-review filter is active, the film's most-recent
 * review is the qualifyingReview (informational; the card uses
 * primaryRating directly), and grid position is determined by the
 * active sort dimension.
 *
 * Films are pre-sorted in the snapshot by latestWatchedDate desc
 * + within-day csvRowIdx desc, so when the sort is the default
 * (latest-watched-desc) the filter pass preserves snapshot order
 * via JS's stable sort — the within-day tiebreaker survives.
 */
/** Release-decade label for a year, e.g. 1994 → "1990s". Shared by the
 *  decade predicate, the decade chip rail, and the deep-link slug. */
export function filmDecadeLabel(year: number): string {
  return `${Math.floor(year / 10) * 10}s`;
}

/** The Wave B facet keys a film exposes. */
export type FilmFacet =
  | "directors"
  | "actors"
  | "writers"
  | "studios"
  | "conglomerates"
  | "languages"
  | "countries"
  | "releaseTypes"
  | "budgetTiers"
  | "decades"
  | "collections";

/**
 * Canonical Wave B facet values for a film — DISPLAY names (pre-slug),
 * via the same canonicalizers the stats use. The SINGLE source both the
 * filter predicate (applyFilters) and the available-value derivation
 * (the reviews page) read, so the two vocabularies can't drift — the
 * contract the stats-tile deep-links depend on. A film with no
 * enrichment yields empty arrays for the enrichment-backed facets.
 */
export function filmFacetValues(film: Film): Record<FilmFacet, string[]> {
  const e = film.enrichment;
  return {
    // Director rides the THIN snapshot (tmdb.director), so it's available
    // without enrichment — unlike the other Wave B facets below. It's an
    // EXACT facet (one director per film) reached only via the dedicated
    // route + stats deep-link; there's no ?director= facet param (that
    // param is the fuzzy title-search box, kept separate).
    directors: film.tmdb?.director ? [film.tmdb.director] : [],
    actors: e ? filmActorNames({ cast: e.cast }) : [],
    writers: e?.writers?.map((w) => w.name) ?? [],
    studios: e?.studios?.map(canonStudio) ?? [],
    conglomerates: e ? [conglomerateOfStudio(e.studios ?? [])] : [],
    languages: e?.language ? [languageName(normalizeLanguage(e.language))] : [],
    countries: e?.country ? [countryName(normalizeCountry(e.country))] : [],
    releaseTypes: e?.release ? [e.release.cls] : [],
    budgetTiers: e?.budget != null ? [budgetTierLabel(e.budget)] : [],
    decades: [filmDecadeLabel(film.releaseYear)],
    collections: e?.collection ? [e.collection.name] : [],
  };
}

/**
 * Per-facet value→count distributions across a film corpus, each sorted
 * count desc then name asc. One pass over the corpus via filmFacetValues
 * (so the available lists share the filter's exact vocabulary). Feeds the
 * sidebar chip rails (low-card facets) and, in 6c, the constrained
 * typeahead (high-card). `count` is the number of logged films carrying
 * that value.
 */
export function filmFacetDistributions(
  films: Film[],
): Record<FilmFacet, [string, number][]> {
  const facets: FilmFacet[] = [
    "directors",
    "actors",
    "writers",
    "studios",
    "conglomerates",
    "languages",
    "countries",
    "releaseTypes",
    "budgetTiers",
    "decades",
    "collections",
  ];
  const maps = new Map<FilmFacet, Map<string, number>>(
    facets.map((f) => [f, new Map<string, number>()]),
  );
  for (const film of films) {
    const fv = filmFacetValues(film);
    for (const facet of facets) {
      const m = maps.get(facet)!;
      for (const name of fv[facet]) m.set(name, (m.get(name) ?? 0) + 1);
    }
  }
  const out = {} as Record<FilmFacet, [string, number][]>;
  for (const facet of facets) {
    out[facet] = [...maps.get(facet)!.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
  }
  return out;
}

/**
 * The low-cardinality facet groups for the film reviews sidebar, built
 * from the corpus (shared by the reviews page and the genre route so
 * their rails match). High-cardinality facets — actors, writers,
 * studios, collections — are intentionally excluded: they're reached via
 * stats deep-links now and get a constrained typeahead in 6c.
 */
export function filmEntityFacets(films: Film[]): FacetGroup[] {
  const d = filmFacetDistributions(films);
  // Sidebar rails are scanned by name, so each group sorts alphabetically
  // — the count-desc ranking in filmFacetDistributions stays untouched
  // (stats + sitemap depend on it). Decade labels are "YYYYs", so an
  // alpha sort reads as chronological.
  const byName = (opts: [string, number][]): [string, number][] =>
    [...opts].sort((a, b) => a[0].localeCompare(b[0]));
  return [
    {
      key: "languages",
      param: "language",
      label: "Language",
      options: byName(d.languages),
    },
    {
      key: "countries",
      param: "country",
      label: "Country",
      options: byName(d.countries),
    },
    {
      key: "conglomerates",
      param: "conglomerate",
      label: "Studio group",
      options: byName(d.conglomerates),
    },
    {
      key: "releaseTypes",
      param: "releaseType",
      label: "Release",
      options: byName(d.releaseTypes),
    },
    {
      key: "budgetTiers",
      param: "budgetTier",
      label: "Budget",
      options: byName(d.budgetTiers),
    },
    {
      key: "decades",
      param: "decade",
      label: "Decade",
      options: byName(d.decades),
    },
  ];
}

/**
 * True if any Wave B facet filter is active (gates the per-film
 * enrichment work). Includes the exclusion facets — an exclusion-only
 * selection still needs the per-film enrichment pass to evaluate the
 * NOT predicate.
 */
function anyFilmFacetActive(f: FilmFilters): boolean {
  return Boolean(
    f.directors?.length ||
    f.actors?.length ||
    f.writers?.length ||
    f.studios?.length ||
    f.conglomerates?.length ||
    f.languages?.length ||
    f.countries?.length ||
    f.releaseTypes?.length ||
    f.budgetTiers?.length ||
    f.decades?.length ||
    f.collections?.length ||
    // Exclusion facets (mirror the includes) also need the enrichment pass.
    f.excludeDirectors?.length ||
    f.excludeActors?.length ||
    f.excludeWriters?.length ||
    f.excludeStudios?.length ||
    f.excludeConglomerates?.length ||
    f.excludeLanguages?.length ||
    f.excludeCountries?.length ||
    f.excludeReleaseTypes?.length ||
    f.excludeBudgetTiers?.length ||
    f.excludeDecades?.length ||
    f.excludeCollections?.length,
  );
}

export function applyFilters(
  films: Film[],
  filters: FilmFilters,
  sort: FilmSort = DEFAULT_FILM_SORT,
  // Precomputed fuzzy-search match set (film ids) for the ?q= filter.
  // null/undefined = no search active (keep all). The matching is done
  // by the caller via the server-only fuzzy-search helper so this
  // module stays free of the Fuse dep and client-bundle-safe.
  matchIds?: Set<string> | null,
): AppliedFilm[] {
  const hasPerReviewFilter =
    filters.watch !== undefined ||
    (filters.ratings && filters.ratings.length > 0) ||
    (filters.excludeRatings && filters.excludeRatings.length > 0) ||
    (filters.watchedYears && filters.watchedYears.length > 0) ||
    (filters.excludeWatchedYears && filters.excludeWatchedYears.length > 0) ||
    filters.watchedWindow !== undefined;

  // Skip the per-film enrichment work entirely on the default listing.
  const waveBActive = anyFilmFacetActive(filters);

  // Work out the "Past 12 months" window's first day once, outside
  // the loop, so every film is measured against the same day. It's a
  // calendar date on the owner's Los Angeles calendar (see
  // twelveMonthWindowStart), computed per request so it never goes stale.
  const twelveMoStart =
    filters.watchedWindow === "12mo" ? twelveMonthWindowStart() : null;

  const result: AppliedFilm[] = [];

  for (const film of films) {
    // ── Per-film filters ────────────────────────────────────
    // Search (?q=): drop films whose id isn't in the fuzzy-match set.
    // Composes (AND) with every other filter below.
    if (matchIds && !matchIds.has(film.id)) {
      continue;
    }
    if (
      filters.releaseYearMin !== undefined &&
      film.releaseYear < filters.releaseYearMin
    ) {
      continue;
    }
    if (
      filters.releaseYearMax !== undefined &&
      film.releaseYear > filters.releaseYearMax
    ) {
      continue;
    }
    if (filters.genres && filters.genres.length > 0) {
      const filmGenres = film.tmdb?.genres;
      if (!filmGenres) continue;
      // Genre values reach us two ways: as slugs from `?genre=` URL params
      // (parseFilmFilters stores them un-resolved) and as TMDB display names
      // from the /films/genre/[slug] route. Slugifying both the film's genres
      // and the filter values collapses the two onto the same token, mirroring
      // how the Wave B facets match via facetHit. The old raw display-name
      // match silently dropped every slug param (e.g. ?genre=horror was a no-op).
      const filmGenreSlugs = filmGenres.map(slugifyGenre);
      const intersects = filters.genres.some((g) =>
        filmGenreSlugs.includes(slugifyGenre(g)),
      );
      if (!intersects) continue;
    }
    // Genre exclusion (AND NOT): drop the film if its genres intersect the
    // excluded set. A film with no genres can't match an exclusion, so it
    // survives this gate (the complement of the include rule above).
    if (filters.excludeGenres && filters.excludeGenres.length > 0) {
      const filmGenres = film.tmdb?.genres;
      if (filmGenres) {
        // Same slug-normalization as the include path, so `?genre=!horror`
        // excludes actually drop the film instead of slipping through.
        const filmGenreSlugs = filmGenres.map(slugifyGenre);
        if (
          filters.excludeGenres.some((g) =>
            filmGenreSlugs.includes(slugifyGenre(g)),
          )
        ) {
          continue;
        }
      }
    }
    if (filters.runtimeBuckets && filters.runtimeBuckets.length > 0) {
      const runtime = film.tmdb?.runtime;
      // Null/unknown runtime can't be bucketed — drop it when the
      // length filter is active.
      if (runtime === null || runtime === undefined) continue;
      if (!filters.runtimeBuckets.some((b) => runtimeInBucket(runtime, b))) {
        continue;
      }
    }
    // Runtime-bucket exclusion (AND NOT). A null/unknown runtime can't be
    // bucketed, so it can't match an exclusion — it survives this gate.
    if (filters.excludeRuntimeBuckets && filters.excludeRuntimeBuckets.length > 0) {
      const runtime = film.tmdb?.runtime;
      if (
        runtime !== null &&
        runtime !== undefined &&
        filters.excludeRuntimeBuckets.some((b) => runtimeInBucket(runtime, b))
      ) {
        continue;
      }
    }

    // ── Wave B entity facets (enrichment-backed) ────────────
    // OR within each facet; AND across them (sequential continue). A
    // film whose enrichment can't confirm a match — or is absent — is
    // dropped when that facet is active. Values come from the shared
    // filmFacetValues (same vocabulary as the stats + the available
    // lists). Skipped entirely unless a Wave B facet is active.
    if (waveBActive) {
      const fv = filmFacetValues(film);
      if (
        filters.directors?.length &&
        !facetHit(filters.directors, fv.directors)
      )
        continue;
      if (filters.actors?.length && !facetHit(filters.actors, fv.actors))
        continue;
      if (filters.writers?.length && !facetHit(filters.writers, fv.writers))
        continue;
      if (filters.studios?.length && !facetHit(filters.studios, fv.studios))
        continue;
      if (
        filters.conglomerates?.length &&
        !facetHit(filters.conglomerates, fv.conglomerates)
      )
        continue;
      if (
        filters.languages?.length &&
        !facetHit(filters.languages, fv.languages)
      )
        continue;
      if (
        filters.countries?.length &&
        !facetHit(filters.countries, fv.countries)
      )
        continue;
      if (
        filters.releaseTypes?.length &&
        !facetHit(filters.releaseTypes, fv.releaseTypes)
      )
        continue;
      if (
        filters.budgetTiers?.length &&
        !facetHit(filters.budgetTiers, fv.budgetTiers)
      )
        continue;
      if (filters.decades?.length && !facetHit(filters.decades, fv.decades))
        continue;
      if (
        filters.collections?.length &&
        !facetHit(filters.collections, fv.collections)
      )
        continue;

      // ── Exclusion (AND NOT) on the same enrichment facets ──
      // Drop the film if it carries ANY excluded value in a dimension.
      // facetHit returns true when a canonical value slugifies into the
      // excluded set, so the film is excluded → continue (skip it).
      if (
        filters.excludeDirectors?.length &&
        facetHit(filters.excludeDirectors, fv.directors)
      )
        continue;
      if (filters.excludeActors?.length && facetHit(filters.excludeActors, fv.actors))
        continue;
      if (filters.excludeWriters?.length && facetHit(filters.excludeWriters, fv.writers))
        continue;
      if (filters.excludeStudios?.length && facetHit(filters.excludeStudios, fv.studios))
        continue;
      if (
        filters.excludeConglomerates?.length &&
        facetHit(filters.excludeConglomerates, fv.conglomerates)
      )
        continue;
      if (
        filters.excludeLanguages?.length &&
        facetHit(filters.excludeLanguages, fv.languages)
      )
        continue;
      if (
        filters.excludeCountries?.length &&
        facetHit(filters.excludeCountries, fv.countries)
      )
        continue;
      if (
        filters.excludeReleaseTypes?.length &&
        facetHit(filters.excludeReleaseTypes, fv.releaseTypes)
      )
        continue;
      if (
        filters.excludeBudgetTiers?.length &&
        facetHit(filters.excludeBudgetTiers, fv.budgetTiers)
      )
        continue;
      if (filters.excludeDecades?.length && facetHit(filters.excludeDecades, fv.decades))
        continue;
      if (
        filters.excludeCollections?.length &&
        facetHit(filters.excludeCollections, fv.collections)
      )
        continue;
    }

    // ── Per-review filters ──────────────────────────────────
    if (hasPerReviewFilter) {
      const qualifying = findQualifyingReview(film, filters, twelveMoStart);
      if (!qualifying) continue;
      result.push({
        film,
        qualifyingReview: qualifying,
        cardRating: qualifying.rating,
        // When a per-review filter is active, the card AND the grid
        // position both reflect the qualifying review — so a 4★
        // rewatch from 2024 lands among the other 2024 watches, not
        // where the original watch (different year) would. The grid
        // sorts on this date (see sortApplied).
        positionDate: qualifying.watchedDate,
        perReviewFilterActive: true,
      });
    } else {
      result.push({
        film,
        qualifyingReview: film.reviews[0] ?? null,
        cardRating: film.primaryRating,
        positionDate: positionDateForSort(film, sort),
        perReviewFilterActive: false,
      });
    }
  }

  return sortApplied(result, sort);
}

/**
 * Walk a film's reviews newest-first and return the most recent
 * review that satisfies every active per-review filter. Returns
 * null if no review matches — caller drops the film from the result.
 *
 * Reviews are pre-sorted reviewDate desc by the snapshot writer
 * (`film.reviews[0]` is newest), so the first match is the most
 * recent qualifying review by definition.
 */
function findQualifyingReview(
  film: Film,
  filters: FilmFilters,
  twelveMoStart: string | null,
): Review | null {
  for (const review of film.reviews) {
    if (reviewPassesPerReviewFilters(review, filters, twelveMoStart)) return review;
  }
  return null;
}

/**
 * Does ONE review satisfy every active per-review filter?
 *
 * Extracted from `findQualifyingReview` (which returns only the most
 * recent match) so callers that need EVERY matching review can reuse
 * the identical predicate instead of reimplementing it. The two must
 * never drift: a film's presence in a filtered result set and the
 * watch events plotted for it are the same question asked twice.
 *
 * Returns true for every review when no per-review filter is active.
 */
function reviewPassesPerReviewFilters(
  review: Review,
  filters: FilmFilters,
  twelveMoStart: string | null,
): boolean {
  // Watch kind: first watches only, or rewatches only.
  if (filters.watch === "first" && !isFirstWatch(review)) return false;
  if (filters.watch === "rewatch" && isFirstWatch(review)) return false;
  // Rating filter: review's rating must be in the selected set.
  // Unrated reviews (rating === null) are filtered out when the
  // ratings filter is active — they have no rating to match.
  if (filters.ratings && filters.ratings.length > 0) {
    if (review.rating === null || !filters.ratings.includes(review.rating)) {
      return false;
    }
  }
  // Rating exclusion (AND NOT): skip a review whose rating is in the
  // excluded set. A rated review carrying an excluded rating is not a
  // qualifying review; the film survives only via another (non-excluded)
  // qualifying review. Unrated reviews (null) can't match an exclusion.
  if (filters.excludeRatings && filters.excludeRatings.length > 0) {
    if (review.rating !== null && filters.excludeRatings.includes(review.rating)) {
      return false;
    }
  }
  // WatchedYears filter: the review's watchedDate year must be
  // in the selected set. Multi-select — any year in the chip
  // rail counts as a match.
  if (filters.watchedYears && filters.watchedYears.length > 0) {
    const year = Number.parseInt(review.watchedDate.slice(0, 4), 10);
    if (!filters.watchedYears.includes(year)) return false;
  }
  // WatchedYear exclusion (AND NOT): skip a review watched in any excluded
  // year. A review surviving this gate (watched in a non-excluded year) is
  // what keeps the film — so a film watched in both an excluded and a
  // non-excluded year stays, qualified by the non-excluded watch.
  if (filters.excludeWatchedYears && filters.excludeWatchedYears.length > 0) {
    const year = Number.parseInt(review.watchedDate.slice(0, 4), 10);
    if (filters.excludeWatchedYears.includes(year)) return false;
  }
  // WatchedWindow filter (rolling 12 months from now, anchored to
  // watch date — when Malcolm actually saw the film, not when he
  // typed up the review).
  // Both are YYYY-MM-DD, so string order is date order.
  if (twelveMoStart !== null) {
    if (!review.watchedDate || review.watchedDate < twelveMoStart) return false;
  }
  return true;
}

/**
 * Just the watched-date part of a filter set (?watchedYear= or
 * ?watchedWindow=12mo), or {} when neither is active.
 *
 * The facet pages' ledes count “N films in 2026” with this, so the
 * sentence names a slice of time and its number equals the grid under it
 * when the date is the only thing narrowing that grid. Mirrors
 * /television's watchedDateFilters.
 */
export function filmWatchedDateFilters(filters: FilmFilters): FilmFilters {
  if (filters.watchedWindow === "12mo") return { watchedWindow: "12mo" };
  if (filters.watchedYears && filters.watchedYears.length > 0) {
    return { watchedYears: filters.watchedYears };
  }
  return {};
}

/**
 * Build a reusable “does this review survive the active filters?”
 * predicate for a whole compute pass.
 *
 * Returned as a closure rather than a plain function so the rolling
 * 12-month cutoff is computed ONCE per pass instead of once per film
 * — and, more importantly, so every film in the pass is measured
 * against the same instant. Recomputing `Date.now()` mid-loop could
 * put two films on opposite sides of the window boundary.
 *
 * Callers that also want first-watches-only compose this with
 * `isFirstWatch`; the two predicates are deliberately separate because
 * “in scope for the current filters” and “was new to me” are different
 * questions and not every tile asks both.
 */
export function makeReviewFilter(filters?: FilmFilters): (review: Review) => boolean {
  if (!filters) return () => true;
  const twelveMoStart =
    filters.watchedWindow === "12mo" ? twelveMonthWindowStart() : null;
  return (review) => reviewPassesPerReviewFilters(review, filters, twelveMoStart);
}

/**
 * Default positionDate when no per-review filter is active. Used
 * for the AppliedFilm.positionDate field — informational, since
 * the actual sort happens via sortApplied. Returns the date the
 * sort key references so external consumers (e.g. card datelines
 * tied to the active sort) can read it without re-deriving.
 */
function positionDateForSort(film: Film, sort: FilmSort): string {
  switch (sort) {
    case "latest-watched-desc":
    case "latest-watched-asc":
      return film.latestWatchedDate;
    case "first-review-desc":
    case "first-review-asc":
      return film.firstReviewDate;
    case "latest-review-desc":
      return film.latestReviewDate;
    case "release-year-desc":
    case "release-year-asc":
      // Synthesize a YYYY-01-01 so all positionDate values are
      // ISO-comparable strings — release-year sort is integer-based
      // anyway, this just keeps the field well-typed.
      return `${film.releaseYear}-01-01`;
    case "rating-desc":
    case "rating-asc":
      return film.firstReviewDate;
  }
}

/**
 * Sort AppliedFilm[] by the chosen dimension. Stable — JS's
 * Array.sort preserves order for equal keys, which means
 * latest-watched-desc inherits the snapshot's within-day
 * csvRowIdx tiebreaker even though the index isn't on the
 * public Film type.
 */
function sortApplied(arr: AppliedFilm[], sort: FilmSort): AppliedFilm[] {
  // Spread so the input array stays untouched (the snapshot's
  // films array shouldn't be mutated by a filter pass).
  return [...arr].sort((a, b) => {
    switch (sort) {
      case "latest-watched-desc":
        return compareWatched(b, a);
      case "latest-watched-asc":
        return compareWatched(a, b);
      case "first-review-desc":
        return b.film.firstReviewDate.localeCompare(a.film.firstReviewDate);
      case "first-review-asc":
        return a.film.firstReviewDate.localeCompare(b.film.firstReviewDate);
      case "latest-review-desc":
        return b.film.latestReviewDate.localeCompare(a.film.latestReviewDate);
      case "release-year-desc":
        return b.film.releaseYear - a.film.releaseYear;
      case "release-year-asc":
        return a.film.releaseYear - b.film.releaseYear;
      case "rating-desc": {
        // Unrated films sort to the bottom in desc order so the top
        // of the list is always rated content. Tiebreaker:
        // latestWatchedDate desc — equal-rated films cluster
        // chronologically so the user's most recent take on a given
        // rating is always at the top of its band.
        const ratingCmp =
          (b.cardRating ?? -Infinity) - (a.cardRating ?? -Infinity);
        if (ratingCmp !== 0) return ratingCmp;
        return compareWatched(b, a);
      }
      case "rating-asc": {
        // Unrated films sort to the bottom in asc order too — they
        // shouldn't pollute the "lowest rated" view as faux-zeros.
        // Tiebreaker matches rating-desc (latest-first) so equal-
        // rated bands always cluster the user's most recent take
        // first regardless of asc/desc direction.
        const ratingCmp =
          (a.cardRating ?? Infinity) - (b.cardRating ?? Infinity);
        if (ratingCmp !== 0) return ratingCmp;
        return compareWatched(b, a);
      }
    }
  });
}

/**
 * Oldest-watched-first comparison of two grid entries (negate the
 * arguments for newest first).
 *
 * Which watch a card stands for depends on the filters. With no
 * per-review filter it's the film's most recent watch. Under one (a
 * year, the 12-month window, a rating, first watches or rewatches) it's
 * the qualifying watch, so the 2024 first watch of a film rewatched in
 * 2026 sits among 2024's films in a 2024 grid, where its card says it
 * belongs. Ties on the watch day fall back to the day the review was
 * written; a tie on both keeps the snapshot's order (the sort is stable).
 */
function compareWatched(a: AppliedFilm, b: AppliedFilm): number {
  if (a.perReviewFilterActive || b.perReviewFilterActive) {
    const ra = a.qualifyingReview;
    const rb = b.qualifyingReview;
    return (
      a.positionDate.localeCompare(b.positionDate) ||
      (ra?.reviewDate ?? "").localeCompare(rb?.reviewDate ?? "")
    );
  }
  return a.film.latestWatchedDate.localeCompare(b.film.latestWatchedDate);
}

// ─── URL param parsing ────────────────────────────────────────────

// VALID_SORTS is the runtime form of FilmSort. Both share FILM_SORTS
// as the single source of truth — keeping the two in lockstep would
// otherwise require remembering to update two lists every time we
// add a sort dimension.
const VALID_SORTS: readonly FilmSort[] = FILM_SORTS;

const VALID_RATINGS = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];

// Runtime bucket ids, derived from RUNTIME_BUCKETS so the parse
// allowlist can't drift from the rendered chip set.
const VALID_RUNTIME_BUCKETS: readonly string[] = RUNTIME_BUCKETS.map(
  (b) => b.id,
);

/**
 * Parse a Next.js searchParams record into FilmFilters. Tolerates
 * malformed input — a bad ?rating=foo just becomes "no rating
 * filter active" rather than throwing. Anything we don't recognize
 * is silently dropped so URL tampering can't crash the page.
 */
export function parseFilmFilters(
  params: Record<string, string | string[] | undefined>,
): FilmFilters {
  // Each filterable dimension is split into include / exclude slugs via
  // the leading-"!" encoding (STATS-FILTERS §7, e.g. ?country=us,!uk). This
  // is shared with the reviews surfaces (§11): existing reviews URLs carry
  // no "!", so parseDimension returns include-only there — backward
  // compatible. Only the stats dashboards (and inherited deep-links)
  // populate the exclude side.
  //
  // Ratings are numeric: split as strings, then coerce + validate each side.
  const ratingDim = parseDimension(asString(params.rating));
  const ratings = ratingDim.include
    .map((s) => Number.parseFloat(s))
    .filter((r) => Number.isFinite(r) && VALID_RATINGS.includes(r));
  const excludeRatings = ratingDim.exclude
    .map((s) => Number.parseFloat(s))
    .filter((r) => Number.isFinite(r) && VALID_RATINGS.includes(r));

  const genreDim = parseDimension(asString(params.genre));
  // Runtime buckets — CSV of RUNTIME_BUCKETS ids, validated against
  // the known set so a tampered ?runtime=foo drops to "no filter."
  const runtimeDim = parseDimension(asString(params.runtime));
  const runtimeBuckets = runtimeDim.include.filter((b) =>
    VALID_RUNTIME_BUCKETS.includes(b),
  );
  const excludeRuntimeBuckets = runtimeDim.exclude.filter((b) =>
    VALID_RUNTIME_BUCKETS.includes(b),
  );
  const releaseYearMin = parseReleaseYear(asString(params.releaseYearMin));
  const releaseYearMax = parseReleaseYear(asString(params.releaseYearMax));

  // WatchedYears and watchedWindow are mutually exclusive per the
  // discriminated-union spec — if both are present, watchedYears
  // wins (more specific signal). watchedYear URL param is split into
  // include/exclude via the leading-"!" encoding like every other rail
  // (`?watchedYear=2026,2024,!2023`), so the stats rail's exclude cycle
  // reaches the predicate; name stays singular for symmetry with the
  // `rating`/`genre` param names. Exclusion (excludeWatchedYears) is an
  // independent per-review gate, NOT part of the watchedYears/watchedWindow
  // union — it composes with an include set, the window, or neither.
  const watchedYearDim = parseDimension(asString(params.watchedYear));
  const watchedYearsRaw = watchedYearDim.include
    .map((s) => Number.parseInt(s, 10))
    .filter((y) => Number.isInteger(y) && y > 0);
  const excludeWatchedYears = watchedYearDim.exclude
    .map((s) => Number.parseInt(s, 10))
    .filter((y) => Number.isInteger(y) && y > 0);
  const watchedWindowRaw = asString(params.watchedWindow);

  // Free-text / director search (?q=, ?director=). Each active only at
  // length ≥ 2 so a single typed character is a no-op (no jarring
  // filter, no premature noindex). Mirrors MIN_QUERY_LENGTH. ?title= is
  // the param's old name, from when the search read titles only; it is
  // still read so links written before the rename keep working, and ?q=
  // wins when a URL carries both.
  const searchQuery = (asString(params.q) || asString(params.title))?.trim();
  const directorQuery = asString(params.director)?.trim();

  // Wave B entity facets — CSV of entity slugs, each split into
  // include/exclude. No allowlist validation: an unknown/tampered slug
  // simply matches nothing in applyFilters (the corpus constraint),
  // exactly like the genre/network facets today.
  const actorDim = parseDimension(asString(params.actor));
  const writerDim = parseDimension(asString(params.writer));
  const studioDim = parseDimension(asString(params.studio));
  const conglomerateDim = parseDimension(asString(params.conglomerate));
  const languageDim = parseDimension(asString(params.language));
  const countryDim = parseDimension(asString(params.country));
  const releaseTypeDim = parseDimension(asString(params.releaseType));
  const budgetTierDim = parseDimension(asString(params.budgetTier));
  const decadeDim = parseDimension(asString(params.decade));
  const collectionDim = parseDimension(asString(params.collection));

  const base: Omit<FilmFilters, "watchedYears" | "watchedWindow"> = {};
  // Include side.
  // ?watch=first|rewatch. Anything else (a typo, a tampered value) is
  // no filter, like every other param here.
  const watchRaw = asString(params.watch);
  if (watchRaw && (WATCH_KINDS as readonly string[]).includes(watchRaw)) {
    base.watch = watchRaw as WatchKind;
  }
  if (ratings.length > 0) base.ratings = ratings;
  if (genreDim.include.length > 0) base.genres = genreDim.include;
  if (runtimeBuckets.length > 0) base.runtimeBuckets = runtimeBuckets;
  if (releaseYearMin !== undefined) base.releaseYearMin = releaseYearMin;
  if (releaseYearMax !== undefined) base.releaseYearMax = releaseYearMax;
  if (searchQuery && searchQuery.length >= 2) base.searchQuery = searchQuery;
  if (directorQuery && directorQuery.length >= 2) {
    base.directorQuery = directorQuery;
  }
  if (actorDim.include.length > 0) base.actors = actorDim.include;
  if (writerDim.include.length > 0) base.writers = writerDim.include;
  if (studioDim.include.length > 0) base.studios = studioDim.include;
  if (conglomerateDim.include.length > 0) base.conglomerates = conglomerateDim.include;
  if (languageDim.include.length > 0) base.languages = languageDim.include;
  if (countryDim.include.length > 0) base.countries = countryDim.include;
  if (releaseTypeDim.include.length > 0) base.releaseTypes = releaseTypeDim.include;
  if (budgetTierDim.include.length > 0) base.budgetTiers = budgetTierDim.include;
  if (decadeDim.include.length > 0) base.decades = decadeDim.include;
  if (collectionDim.include.length > 0) base.collections = collectionDim.include;
  // Exclude side (STATS-FILTERS §2 — AND NOT). Only set when non-empty so
  // the predicate stays minimal and reviews URLs (no "!") are unaffected.
  if (excludeRatings.length > 0) base.excludeRatings = excludeRatings;
  if (excludeWatchedYears.length > 0) base.excludeWatchedYears = excludeWatchedYears;
  if (genreDim.exclude.length > 0) base.excludeGenres = genreDim.exclude;
  if (excludeRuntimeBuckets.length > 0) base.excludeRuntimeBuckets = excludeRuntimeBuckets;
  if (actorDim.exclude.length > 0) base.excludeActors = actorDim.exclude;
  if (writerDim.exclude.length > 0) base.excludeWriters = writerDim.exclude;
  if (studioDim.exclude.length > 0) base.excludeStudios = studioDim.exclude;
  if (conglomerateDim.exclude.length > 0) base.excludeConglomerates = conglomerateDim.exclude;
  if (languageDim.exclude.length > 0) base.excludeLanguages = languageDim.exclude;
  if (countryDim.exclude.length > 0) base.excludeCountries = countryDim.exclude;
  if (releaseTypeDim.exclude.length > 0) base.excludeReleaseTypes = releaseTypeDim.exclude;
  if (budgetTierDim.exclude.length > 0) base.excludeBudgetTiers = budgetTierDim.exclude;
  if (decadeDim.exclude.length > 0) base.excludeDecades = decadeDim.exclude;
  if (collectionDim.exclude.length > 0) base.excludeCollections = collectionDim.exclude;

  if (watchedYearsRaw.length > 0) {
    return { ...base, watchedYears: watchedYearsRaw };
  }
  if (watchedWindowRaw === "12mo") {
    return { ...base, watchedWindow: "12mo" };
  }
  return base;
}

/** Parse the sort URL param into a FilmSort, defaulting to the
 *  watch-chronological default when missing or invalid. */
export function parseFilmSort(
  params: Record<string, string | string[] | undefined>,
): FilmSort {
  const raw = asString(params.sort);
  if (raw && (VALID_SORTS as string[]).includes(raw)) {
    return raw as FilmSort;
  }
  return DEFAULT_FILM_SORT;
}

// ─── Parse helpers ────────────────────────────────────────────────

/**
 * Coerce a Next.js searchParams value (string | string[] | undefined)
 * to a single string. Multi-value params return their first entry —
 * matches the convention the route handlers use for ?key=a&key=b
 * URLs (we treat the first value as authoritative).
 *
 * Exported so /films/page.tsx, /films/genre/[slug]/page.tsx, and
 * any future film-cluster route can share one definition rather
 * than each maintaining its own.
 */
export function asString(v: string | string[] | undefined): string | undefined {
  if (Array.isArray(v)) return v[0];
  return v;
}

function parseCsvNumbers(raw: string | undefined): number[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => Number.parseFloat(s.trim()))
    .filter((n) => Number.isFinite(n));
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Like parsePositiveInt but clamps to a release-year-shaped range
 * so URL tampering with `?releaseYearMin=99999` can't push the
 * filter into nonsense territory. Anchored loosely: TMDB's catalog
 * starts in 1880-something but Malcolm's logged films don't pre-
 * date the 1900s, and we allow a small forward window for upcoming
 * releases that already have TMDB entries.
 *
 * Max bound is computed per-call (not at module load) so a Vercel
 * warm instance spanning the year boundary doesn't silently reject
 * valid future years — a process started in December 2026 would
 * otherwise still treat 2032 as out-of-range when it runs in 2027.
 */
// Catalog floor — TMDB has entries earlier than 1900 (silent-era
// films from the 1880s/1890s) but Malcolm's Letterboxd diary doesn't
// reach back that far, so 1900 is a comfortable lower bound for
// URL-tampering rejection without trimming any real watch history.
const RELEASE_YEAR_MIN_BOUND = 1900;

function parseReleaseYear(raw: string | undefined): number | undefined {
  const n = parsePositiveInt(raw);
  if (n === undefined) return undefined;
  const maxBound = new Date().getUTCFullYear() + 5;
  if (n < RELEASE_YEAR_MIN_BOUND || n > maxBound) return undefined;
  return n;
}

// ─── Pagination ──────────────────────────────────────────────────

/**
 * 1-indexed pagination. Clamps requested page to [1, totalPages] so
 * `?page=999` doesn't crash downstream. Returns the clamped page so
 * the caller can sync URL state if desired.
 */
export function paginate<T>(
  items: T[],
  page: number,
  pageSize: number,
): {
  current: T[];
  totalPages: number;
  totalResults: number;
  page: number;
} {
  const totalResults = items.length;
  const totalPages = Math.max(1, Math.ceil(totalResults / pageSize));
  const clampedPage = Math.min(Math.max(1, page), totalPages);
  const start = (clampedPage - 1) * pageSize;
  return {
    current: items.slice(start, start + pageSize),
    totalPages,
    totalResults,
    page: clampedPage,
  };
}

// ─── Display formatters ──────────────────────────────────────────

/**
 * "★★★½" for 3.5; "★★★★★" for 5; `null` for unrated. Half-star
 * uses ½ glyph. Returns `null` (not `""`) for the unrated case so
 * the convention matches `<StarRating>` — both render nothing in
 * the DOM rather than producing an empty text node.
 */
export function formatRating(rating: number | null): string | null {
  if (rating === null) return null;
  const full = Math.floor(rating);
  const half = rating - full >= 0.5;
  return "★".repeat(full) + (half ? "½" : "");
}

/** "2h 15m" / "95m" / "" for null. */
export function formatRuntime(minutes: number | null): string {
  if (minutes === null) return "";
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * "Apr 30, 2026" for an ISO date.
 *
 * Forces `timeZone: "UTC"` so a date-only ISO string ("2026-04-30")
 * renders the same calendar date regardless of server timezone.
 * Without this, a UTC-or-behind server (anywhere west of GMT)
 * would format "2026-04-30" as "Apr 29, 2026" because JS parses
 * date-only strings as UTC midnight and then `toLocaleDateString`
 * converts to local. Stays consistent with `yearFromIso` below
 * which also uses UTC.
 */
export function formatWatchedDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "2024" for an ISO date — used when a release year alone is enough context. */
export function yearFromIso(iso: string): number {
  return new Date(iso).getUTCFullYear();
}
