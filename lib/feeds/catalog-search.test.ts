// "Search these results" (?q=) narrows a reviews grid by every field the
// omnibox can search on that section, not just titles. These pin what it
// promises:
//   • each field matches (film: title, director, actor, writer, studio,
//     studio group, language, country; TV: title, actor, creator, network,
//     network group, language, country),
//   • case and accents are ignored,
//   • a short common query does not sweep in every cast list,
//   • it narrows inside the other filters (watched year, genre) instead of
//     replacing them,
//   • the old ?title= links still work,
//   • and the omnibox, scoped to a grid, never suggests something absent
//     from it.

import { describe, expect, it } from "vitest";
import { filmSearchMatchIds, showSearchMatchIds } from "./catalog-search";
import { matchesAtWordStart } from "./fuzzy-search";
import {
  applyFilters,
  parseFilmFilters,
  type Film,
} from "./letterboxd-utils";
import {
  applyCompletedCardFilters,
  buildCompletedCards,
  parseShowFilters,
  type CompletedCard,
  type Review as ShowReview,
  type Show,
} from "./serializd-utils";
import {
  filmsInScope,
  searchFilmSuggestions,
  searchShowSuggestions,
  showsInScope,
} from "./entity-typeahead";
import { getFilmsWithEnrichment, getShowsWithEnrichment } from "./review-corpus";
import {
  readSuggestScope,
  suggestScopeParams,
} from "@/components/filters/suggest-scope";
import { slugifyEntity } from "./slug";

// ─── Film fixtures ───────────────────────────────────────────────────
// Only the fields the search, genre, release-year, and watched-year
// predicates read. Cast is top-billed first, as TMDB orders it.

type FilmSpec = {
  id: string;
  title: string;
  year: number;
  genres: string[];
  watched: string; // ISO date of the one review
  director?: string;
  cast?: string[];
  writers?: string[];
  studios?: string[];
  language?: string;
  country?: string;
};

function mkFilm(spec: FilmSpec): Film {
  return {
    id: spec.id,
    title: spec.title,
    releaseYear: spec.year,
    latestWatchedDate: spec.watched,
    firstWatchedDate: spec.watched,
    latestReviewDate: spec.watched,
    firstReviewDate: spec.watched,
    primaryRating: 4,
    reviews: [
      {
        id: `${spec.id}-r`,
        rating: 4,
        watchedDate: spec.watched,
        reviewDate: spec.watched,
        rewatch: false,
      },
    ],
    tmdb: {
      id: 1,
      genres: spec.genres,
      runtime: 120,
      director: spec.director ?? null,
    },
    enrichment: {
      studios: spec.studios ?? [],
      cast: (spec.cast ?? []).map((name, i) => ({ id: i, name })),
      writers: (spec.writers ?? []).map((name, i) => ({ id: i, name })),
      language: spec.language ?? null,
      country: spec.country ?? null,
    },
    ratingSet: [4],
    watchedYearSet: [Number(spec.watched.slice(0, 4))],
  } as unknown as Film;
}

const films = [
  mkFilm({
    id: "challengers",
    title: "Challengers",
    year: 2024,
    genres: ["Drama", "Romance"],
    watched: "2026-02-01",
    director: "Luca Guadagnino",
    cast: ["Zendaya", "Josh O'Connor", "Mike Faist"],
    writers: ["Justin Kuritzkes"],
    studios: ["Amazon MGM Studios"],
    language: "en",
    country: "US",
  }),
  mkFilm({
    id: "dune2",
    title: "Dune: Part Two",
    year: 2024,
    genres: ["Science Fiction"],
    watched: "2025-03-01",
    director: "Denis Villeneuve",
    cast: ["Timothée Chalamet", "Zendaya"],
    writers: ["Jon Spaihts"],
    studios: ["Legendary Pictures"],
    language: "en",
    country: "US",
  }),
  mkFilm({
    id: "amelie",
    title: "Amélie",
    year: 2001,
    genres: ["Comedy", "Romance"],
    watched: "2026-04-01",
    director: "Jean-Pierre Jeunet",
    cast: ["Audrey Tautou", "Mathieu Kassovitz"],
    writers: ["Guillaume Laurant"],
    studios: ["UGC"],
    language: "fr",
    country: "FR",
  }),
  mkFilm({
    id: "marty",
    title: "Marty Supreme",
    year: 2025,
    genres: ["Drama", "Comedy"],
    watched: "2026-01-10",
    director: "Josh Safdie",
    cast: ["Timothée Chalamet", "Gwyneth Paltrow", "Matthew Broderick"],
    writers: ["Ronald Bronstein"],
    studios: ["A24"],
    language: "en",
    country: "US",
  }),
];

/** Film ids a grid URL would show, in id order. */
const filmGrid = (params: Record<string, string>) => {
  const filters = parseFilmFilters(params);
  return applyFilters(films, filters, undefined, filmSearchMatchIds(films, filters))
    .map((a) => a.film.id)
    .sort();
};

describe("film search matches every omnibox field", () => {
  it("title", () => {
    expect(filmGrid({ q: "dune" })).toEqual(["dune2"]);
  });
  it("director", () => {
    expect(filmGrid({ q: "villeneuve" })).toEqual(["dune2"]);
  });
  it("actor", () => {
    expect(filmGrid({ q: "zendaya" })).toEqual(["challengers", "dune2"]);
  });
  it("writer", () => {
    expect(filmGrid({ q: "kuritzkes" })).toEqual(["challengers"]);
  });
  it("studio", () => {
    expect(filmGrid({ q: "a24" })).toEqual(["marty"]);
  });
  it("studio group", () => {
    // Amazon MGM Studios rolls up to the Amazon group.
    expect(filmGrid({ q: "amazon" })).toEqual(["challengers"]);
  });
  it("language and country", () => {
    expect(filmGrid({ q: "french" })).toEqual(["amelie"]);
    expect(filmGrid({ q: "france" })).toEqual(["amelie"]);
  });
  it("does not search the fallback studio group", () => {
    // UGC maps to no group, so it falls into "Independent / other"; the
    // bucket label is not a name, so "other" finds nothing here.
    expect(filmGrid({ q: "independent" })).toEqual([]);
  });
});

describe("film search precision and normalization", () => {
  it("ignores case and accents in either direction", () => {
    expect(filmGrid({ q: "ZENDAYA" })).toEqual(["challengers", "dune2"]);
    expect(filmGrid({ q: "amelie" })).toEqual(["amelie"]);
    expect(filmGrid({ q: "timothee" })).toEqual(["dune2", "marty"]);
    expect(filmGrid({ q: "Timothée" })).toEqual(["dune2", "marty"]);
  });

  it("matches names at the start of a word, not inside one", () => {
    // "the" sits inside Mathieu and Matthew; neither counts. No title or
    // name starts a word with it, so the grid is empty rather than full.
    expect(filmGrid({ q: "the" })).toEqual([]);
    expect(filmGrid({ q: "thew" })).toEqual([]);
    // A misspelled name is not rescued by the fuzzy fallback, which reads
    // titles only (it would otherwise find "thew" inside Matthew again).
    expect(filmGrid({ q: "zendya" })).toEqual([]);
    // A misspelled title still is.
    expect(filmGrid({ q: "challengrs" })).toEqual(["challengers"]);
    // A surname is a word start.
    expect(filmGrid({ q: "broderick" })).toEqual(["marty"]);
    expect(matchesAtWordStart("josh o'connor", "connor")).toBe(true);
    expect(matchesAtWordStart("matthew broderick", "the")).toBe(false);
  });

  it("still matches inside a title, as the title search always did", () => {
    expect(filmGrid({ q: "preme" })).toEqual(["marty"]);
  });

  it("treats a one-character query as no search", () => {
    expect(parseFilmFilters({ q: "z" }).searchQuery).toBeUndefined();
    expect(filmGrid({ q: "z" })).toHaveLength(films.length);
  });
});

describe("film search composes with the other filters", () => {
  it("narrows inside a watched year", () => {
    // Zendaya is in two films, only one of them watched in 2026.
    expect(filmGrid({ q: "zendaya", watchedYear: "2026" })).toEqual([
      "challengers",
    ]);
  });
  it("narrows inside a genre", () => {
    expect(filmGrid({ q: "chalamet", genre: "comedy" })).toEqual(["marty"]);
    expect(filmGrid({ q: "zendaya", genre: "comedy" })).toEqual([]);
  });
  it("ANDs with the director-only query", () => {
    expect(filmGrid({ q: "zendaya", director: "guadagnino" })).toEqual([
      "challengers",
    ]);
  });
});

describe("legacy ?title= links", () => {
  it("read as the general query", () => {
    expect(parseFilmFilters({ title: "zendaya" }).searchQuery).toBe("zendaya");
    expect(filmGrid({ title: "zendaya" })).toEqual(["challengers", "dune2"]);
    expect(parseShowFilters({ title: "bear" }).searchQuery).toBe("bear");
  });
  it("lose to ?q= when a URL carries both", () => {
    expect(parseFilmFilters({ q: "dune", title: "amelie" }).searchQuery).toBe(
      "dune",
    );
  });
});

// ─── Television fixtures ─────────────────────────────────────────────

type ShowSpec = {
  id: string;
  name: string;
  genres: string[];
  watched: string;
  networks: string[];
  cast?: string[];
  creators?: string[];
  language?: string;
  country?: string;
};

function mkShow(spec: ShowSpec): Show {
  const review = {
    id: `${spec.id}-r`,
    level: "show",
    rating: 4,
    reviewDate: spec.watched,
    watchedDate: spec.watched,
    text: "A review.",
  } as unknown as ShowReview;
  return {
    id: spec.id,
    name: spec.name,
    slug: spec.id,
    premiereYear: 2022,
    reviews: [review],
    isMiniseries: false,
    inProgressSeasonNumbers: [],
    watchedYearSet: [Number(spec.watched.slice(0, 4))],
    tmdb: { networks: spec.networks, type: "Scripted", genres: spec.genres },
    enrichment: {
      cast: (spec.cast ?? []).map((name, i) => ({ id: i, name, eps: 10 })),
      creators: (spec.creators ?? []).map((name, i) => ({ id: i, name })),
      language: spec.language ?? null,
      country: spec.country ?? null,
    },
  } as unknown as Show;
}

const shows = [
  mkShow({
    id: "bear",
    name: "The Bear",
    genres: ["Comedy", "Drama"],
    watched: "2026-06-01",
    networks: ["FX"],
    cast: ["Jeremy Allen White", "Ayo Edebiri"],
    creators: ["Christopher Storer"],
    language: "en",
    country: "US",
  }),
  mkShow({
    id: "euphoria",
    name: "Euphoria",
    genres: ["Drama"],
    watched: "2025-02-01",
    networks: ["HBO"],
    cast: ["Zendaya", "Hunter Schafer"],
    creators: ["Sam Levinson"],
    language: "en",
    country: "US",
  }),
  mkShow({
    id: "elite",
    name: "Élite",
    genres: ["Drama"],
    watched: "2026-03-01",
    networks: ["Netflix"],
    cast: ["Itzan Escamilla"],
    creators: ["Carlos Montero"],
    language: "es",
    country: "ES",
  }),
];

// One show card per fixture show, built by hand so the test doesn't
// depend on the level/prose rules inside buildCompletedCards.
const cards: CompletedCard[] = shows.map((show) => ({
  show,
  review: show.reviews[0],
  cardKind: "show",
  seasonNumber: null,
}));

const showGrid = (params: Record<string, string>) => {
  const filters = parseShowFilters(params);
  return applyCompletedCardFilters(
    cards,
    filters,
    undefined,
    showSearchMatchIds(shows, filters),
  )
    .map((c) => c.show.id)
    .sort();
};

describe("television search matches every omnibox field", () => {
  it("title, ignoring accents", () => {
    expect(showGrid({ q: "bear" })).toEqual(["bear"]);
    expect(showGrid({ q: "elite" })).toEqual(["elite"]);
  });
  it("actor", () => {
    expect(showGrid({ q: "edebiri" })).toEqual(["bear"]);
  });
  it("creator", () => {
    expect(showGrid({ q: "levinson" })).toEqual(["euphoria"]);
  });
  it("network", () => {
    expect(showGrid({ q: "netflix" })).toEqual(["elite"]);
  });
  it("network group", () => {
    // FX rolls up to Disney.
    expect(showGrid({ q: "disney" })).toEqual(["bear"]);
  });
  it("language and country", () => {
    expect(showGrid({ q: "spanish" })).toEqual(["elite"]);
    expect(showGrid({ q: "spain" })).toEqual(["elite"]);
  });
  it("composes with a watched year and a genre", () => {
    expect(showGrid({ q: "drama", watchedYear: "2026" })).toEqual([]);
    // Genre is not a searchable field, so "drama" finds nothing; "united"
    // (United States) finds two shows, one of them watched in 2026.
    expect(showGrid({ q: "united" })).toEqual(["bear", "euphoria"]);
    expect(showGrid({ q: "united", watchedYear: "2026" })).toEqual(["bear"]);
    expect(showGrid({ q: "english", genre: "Comedy" })).toEqual(["bear"]);
  });
  it("keeps a short common query off the cast lists", () => {
    // "the" is a word in "The Bear" (a title hit) but only ever sits
    // inside a cast or creator name, so Euphoria and Élite stay out.
    expect(showGrid({ q: "the" })).toEqual(["bear"]);
  });
});

// ─── Scoped suggestions ──────────────────────────────────────────────

describe("suggest-scope encoding", () => {
  it("drops paging, sort, and back-nav markers and round-trips the rest", () => {
    const encoded = suggestScopeParams(
      "watchedYear=2026&page=3&sort=rating-desc&from=x&q=zen",
      { key: "directors", value: "greta-gerwig" },
    );
    const read = readSuggestScope(new URLSearchParams(encoded), ["directors"]);
    expect(read).toEqual({
      params: { watchedYear: "2026", q: "zen" },
      pin: { key: "directors", value: "greta-gerwig" },
    });
  });
  it("is empty for the whole catalog, and reads back as no scope", () => {
    expect(suggestScopeParams("page=2")).toBe("");
    expect(readSuggestScope(new URLSearchParams(""), [])).toBeNull();
  });
  it("ignores a pin on a key no route pins", () => {
    const read = readSuggestScope(
      new URLSearchParams("pin=ratings:5&scope=genre%3Ddrama"),
      ["directors"],
    );
    expect(read).toEqual({ params: { genre: "drama" }, pin: undefined });
  });
});

describe("scoped suggestions never offer a value absent from the grid", () => {
  it("fixture: the grid's films are the only source", () => {
    const scope = { params: { watchedYear: "2026" } };
    expect(filmsInScope(films, scope).map((f) => f.id).sort()).toEqual([
      "amelie",
      "challengers",
      "marty",
    ]);
    const pinned = { params: {}, pin: { key: "directors", value: "josh-safdie" } };
    expect(filmsInScope(films, pinned).map((f) => f.id)).toEqual(["marty"]);
  });

  // Against the real catalog: every facet suggestion for a 2026 grid must,
  // when applied on top of that grid, leave at least one film. This is the
  // property the owner asked for ("picking one never empties the grid").
  it("films: every suggestion under watchedYear=2026 keeps the grid non-empty", () => {
    const { films: corpus } = getFilmsWithEnrichment();
    const scope = { params: { watchedYear: "2026" } };
    const inScope = new Set(filmsInScope(corpus, scope).map((f) => f.id));
    for (const needle of ["ch", "an", "ma", "st", "zendaya"]) {
      for (const s of searchFilmSuggestions(needle, scope)) {
        if (!s.param || !s.value) continue; // titles navigate away
        const filters = parseFilmFilters({ watchedYear: "2026", [s.param]: s.value });
        const hits = applyFilters(
          corpus,
          filters,
          undefined,
          filmSearchMatchIds(corpus, filters),
        );
        expect(hits.length, `${s.kind}: ${s.label}`).toBeGreaterThan(0);
        expect(hits.every((a) => inScope.has(a.film.id))).toBe(true);
      }
      for (const s of searchFilmSuggestions(needle, scope)) {
        if (s.kind !== "Title") continue;
        const slug = s.href?.split("/").pop();
        expect(
          [...inScope].length > 0 &&
            corpus.some(
              (f) =>
                inScope.has(f.id) && `${f.letterboxdSlug}-${f.releaseYear}` === slug,
            ),
          s.label,
        ).toBe(true);
      }
    }
  });

  it("films: unscoped suggestions still reach the whole catalog", () => {
    // Somebody never watched in 2026 is offered without a scope and not
    // with one, which is the difference scoping makes.
    const { films: corpus } = getFilmsWithEnrichment();
    const scope = { params: { watchedYear: "2026" } };
    const inScope = new Set(filmsInScope(corpus, scope).map((f) => f.id));
    const outside = corpus.find((f) => !inScope.has(f.id) && f.tmdb?.director);
    expect(outside).toBeDefined();
    const director = outside!.tmdb!.director!;
    const inside2026 = corpus.some(
      (f) => inScope.has(f.id) && f.tmdb?.director === director,
    );
    const label = (list: ReturnType<typeof searchFilmSuggestions>) =>
      list.filter((s) => s.kind === "Director").map((s) => s.label);
    expect(label(searchFilmSuggestions(director))).toContain(director);
    if (!inside2026) {
      expect(label(searchFilmSuggestions(director, scope))).not.toContain(director);
    }
  });

  it("television: every suggestion under watchedYear=2026 keeps the grid non-empty", () => {
    const { shows: corpus } = getShowsWithEnrichment();
    const allCards = buildCompletedCards(corpus);
    const scope = { params: { watchedYear: "2026" } };
    const inScope = new Set(showsInScope(corpus, scope).map((s) => s.id));
    for (const needle of ["ch", "an", "ma", "hb", "net"]) {
      for (const s of searchShowSuggestions(needle, scope)) {
        if (!s.param || !s.value) continue;
        const filters = parseShowFilters({ watchedYear: "2026", [s.param]: s.value });
        const hits = applyCompletedCardFilters(
          allCards,
          filters,
          undefined,
          showSearchMatchIds(corpus, filters),
        );
        expect(hits.length, `${s.kind}: ${s.label}`).toBeGreaterThan(0);
        expect(hits.every((c) => inScope.has(c.show.id))).toBe(true);
      }
    }
  });
});

// ─── The real catalog: the owner's two named cases ───────────────────

describe("real catalog", () => {
  it("“zendaya” narrows 2026 films to the ones she is credited in", () => {
    const { films: corpus } = getFilmsWithEnrichment();
    const viaSearch = parseFilmFilters({ watchedYear: "2026", q: "zendaya" });
    const viaFacet = parseFilmFilters({
      watchedYear: "2026",
      actor: slugifyEntity("Zendaya"),
    });
    const searched = applyFilters(
      corpus,
      viaSearch,
      undefined,
      filmSearchMatchIds(corpus, viaSearch),
    ).map((a) => a.film.id);
    const faceted = applyFilters(corpus, viaFacet).map((a) => a.film.id);
    expect(searched.length).toBeGreaterThan(0);
    expect(searched.sort()).toEqual(faceted.sort());
  });

  it("“a24” narrows to A24 films", () => {
    const { films: corpus } = getFilmsWithEnrichment();
    const viaSearch = parseFilmFilters({ q: "a24" });
    const searched = new Set(
      applyFilters(corpus, viaSearch, undefined, filmSearchMatchIds(corpus, viaSearch)).map(
        (a) => a.film.id,
      ),
    );
    const faceted = applyFilters(corpus, parseFilmFilters({ studio: "a24" })).map(
      (a) => a.film.id,
    );
    expect(faceted.length).toBeGreaterThan(0);
    // Every A24 film is found; anything extra must carry "A24" in its title.
    for (const id of faceted) expect(searched.has(id)).toBe(true);
    for (const id of searched) {
      if (faceted.includes(id)) continue;
      const f = corpus.find((x) => x.id === id)!;
      expect(f.title.toLowerCase()).toContain("a24");
    }
  });
});
