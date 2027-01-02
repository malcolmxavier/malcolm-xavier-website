// The title half of "Search these results": the grid's search query (?q=,
// or the legacy ?title= these fixtures use) still matches titles the way
// the title filter always did—case- and accent-insensitive, composing with
// every other active filter—on films and on television. The other fields
// the query now reads are covered in catalog-search.test.ts.

import { describe, expect, it } from "vitest";
import { combineMatchSets, hybridMatchIds } from "./fuzzy-search";
import {
  applyFilters,
  parseFilmFilters,
  type Film,
} from "./letterboxd-utils";
import {
  applyCompletedCardFilters,
  parseShowFilters,
  type CompletedCard,
  type Review,
  type Show,
} from "./serializd-utils";

// ─── Minimal fixtures (cast through unknown; only the fields the title
//     match and the genre / year / card-kind predicates read). ──────────

function mkFilm(id: string, title: string, genres: string[], year: number): Film {
  return {
    id,
    title,
    releaseYear: year,
    latestWatchedDate: "2026-01-01",
    firstWatchedDate: "2026-01-01",
    latestReviewDate: "2026-01-01",
    firstReviewDate: "2026-01-01",
    primaryRating: null,
    reviews: [],
    tmdb: { id: 1, genres, runtime: null },
    ratingSet: [],
    watchedYearSet: [],
  } as unknown as Film;
}

const films = [
  mkFilm("amelie", "Amélie", ["Comedy", "Romance"], 2001),
  mkFilm("dune1", "Dune", ["Science Fiction"], 2021),
  mkFilm("dune2", "Dune: Part Two", ["Science Fiction"], 2024),
  mkFilm("dune84", "DUNE", ["Science Fiction"], 1984),
  mkFilm("her", "Her", ["Drama", "Romance"], 2013),
];

const filmIds = (query: string, extra: Record<string, string> = {}) => {
  const filters = parseFilmFilters({ title: query, ...extra });
  const match = combineMatchSets(
    hybridMatchIds(films, filters.searchQuery, ["title"], (f) => f.id),
    null,
  );
  return applyFilters(films, filters, undefined, match)
    .map((a) => a.film.id)
    .sort();
};

describe("film title search", () => {
  it("ignores accents in either direction", () => {
    expect(filmIds("amelie")).toEqual(["amelie"]);
    expect(filmIds("Amélie")).toEqual(["amelie"]);
  });

  it("ignores case", () => {
    expect(filmIds("dune")).toEqual(["dune1", "dune2", "dune84"]);
    expect(filmIds("DuNe")).toEqual(["dune1", "dune2", "dune84"]);
  });

  it("narrows within other filters instead of replacing them", () => {
    // Release-year floor plus title: the 1984 DUNE drops out.
    const filters = { ...parseFilmFilters({ title: "dune" }), releaseYearMin: 2000 };
    const match = hybridMatchIds(films, filters.searchQuery, ["title"], (f) => f.id);
    expect(
      applyFilters(films, filters, undefined, match).map((a) => a.film.id).sort(),
    ).toEqual(["dune1", "dune2"]);
  });

  it("composes with a genre filter", () => {
    expect(filmIds("ame", { genre: "romance" })).toEqual(["amelie"]);
    expect(filmIds("dune", { genre: "romance" })).toEqual([]);
  });

  it("treats a one-character query as no search", () => {
    expect(parseFilmFilters({ title: "d" }).searchQuery).toBeUndefined();
    expect(filmIds("d")).toHaveLength(films.length);
  });
});

// ─── Television ──────────────────────────────────────────────────────

function mkCard(
  id: string,
  name: string,
  genres: string[],
  cardKind: "show" | "season",
): CompletedCard {
  const review = {
    id: `${id}-${cardKind}`,
    level: cardKind,
    rating: 4,
    reviewDate: "2026-01-01",
    watchedDate: "2026-01-01",
  } as unknown as Review;
  const show = {
    id,
    name,
    premiereYear: 2020,
    reviews: [review],
    isMiniseries: false,
    tmdb: { networks: [], type: "Scripted", genres },
  } as unknown as Show;
  return {
    show,
    review,
    cardKind,
    seasonNumber: cardKind === "season" ? 1 : null,
  };
}

const cards = [
  mkCard("elite", "Élite", ["Drama"], "show"),
  mkCard("elite", "Élite", ["Drama"], "season"),
  mkCard("bear", "The Bear", ["Comedy", "Drama"], "show"),
  mkCard("bear", "The Bear", ["Comedy", "Drama"], "season"),
  mkCard("bluey", "Bluey", ["Animation"], "show"),
];
// The title match runs over unique shows, as the pages do.
const shows = [...new Map(cards.map((c) => [c.show.id, c.show])).values()];

const cardKeys = (query: string, extra: Record<string, string> = {}) => {
  const filters = parseShowFilters({ title: query, ...extra });
  const match = hybridMatchIds(shows, filters.searchQuery, ["name"], (s) => s.id);
  return applyCompletedCardFilters(cards, filters, undefined, match)
    .map((c) => `${c.show.id}:${c.cardKind}`)
    .sort();
};

describe("television title search", () => {
  it("ignores accents and case", () => {
    expect(cardKeys("ELITE")).toEqual(["elite:season", "elite:show"]);
    expect(cardKeys("élite")).toEqual(["elite:season", "elite:show"]);
  });

  it("composes with the card-kind scope", () => {
    const filters = { ...parseShowFilters({ title: "bear" }), cardKind: "season" as const };
    const match = hybridMatchIds(shows, filters.searchQuery, ["name"], (s) => s.id);
    expect(
      applyCompletedCardFilters(cards, filters, undefined, match).map(
        (c) => `${c.show.id}:${c.cardKind}`,
      ),
    ).toEqual(["bear:season"]);
  });

  it("composes with a genre filter", () => {
    const filters = { ...parseShowFilters({ title: "be" }), genres: ["Comedy"] };
    const match = hybridMatchIds(shows, filters.searchQuery, ["name"], (s) => s.id);
    expect(
      applyCompletedCardFilters(cards, filters, undefined, match)
        .map((c) => c.show.id)
        .sort(),
    ).toEqual(["bear", "bear"]);
  });

  it("treats a one-character query as no search", () => {
    expect(parseShowFilters({ title: "b" }).searchQuery).toBeUndefined();
    expect(cardKeys("b")).toHaveLength(cards.length);
  });
});
