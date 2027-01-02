// ─────────────────────────────────────────────────────────────────
// catalog-search — which fields the reviews grids' free-text search
// (?q=, "Search these results for …") reads, per section, and the one
// match step every grid route runs before applyFilters.
//
// The field set mirrors the omnibox exactly, no more and no less:
//   • Films: title, director, actor, writer, studio, studio group,
//     language, and country (FILM_FACET_SEARCH in entity-typeahead.ts).
//   • Television: title, actor, creator, network, network group,
//     language, and country (SHOW_FACET_SEARCH plus the network group).
// Every name comes from the same helpers the filters and the suggestion
// lists use (filmFacetValues / showFacetValues / primaryNetwork), so a
// name the omnibox suggests is a name this search can find.
//
// One deliberate omission: "Independent / other" is the fallback bucket
// a studio or network group falls into when nothing maps, not a name
// anybody types looking for it. Searching "other" would otherwise return
// every independent film alongside "Mother" and "Brother".
//
// SERVER-ONLY, like fuzzy-search.ts: the enrichment (cast, writers…)
// never reaches the client.
// ─────────────────────────────────────────────────────────────────

import "server-only";
import {
  catalogMatchIds,
  combineMatchSets,
  hybridMatchIds,
  type SearchRecord,
} from "./fuzzy-search";
import {
  filmFacetValues,
  type Film,
  type FilmFilters,
} from "./letterboxd-utils";
import {
  showFacetValues,
  type Show,
  type ShowFilters,
} from "./serializd-utils";
import { primaryNetwork } from "./stats/network-canon";

/** The fallback group label, excluded from free-text search (see above). */
const FALLBACK_GROUP = "Independent / other";

/** Drop the fallback bucket from a list of group names. */
function realGroups(names: string[]): string[] {
  return names.filter((n) => n !== FALLBACK_GROUP);
}

/** What the free-text search reads off one film. */
export function filmSearchRecord(film: Film): SearchRecord {
  const fv = filmFacetValues(film);
  return {
    id: film.id,
    title: film.title,
    names: [
      ...fv.directors,
      ...fv.actors,
      ...fv.writers,
      ...fv.studios,
      ...realGroups(fv.conglomerates),
      ...fv.languages,
      ...fv.countries,
    ],
  };
}

/** What the free-text search reads off one show. */
export function showSearchRecord(show: Show): SearchRecord {
  const fv = showFacetValues(show);
  const network = primaryNetwork(show.tmdb?.networks ?? []);
  return {
    id: show.id,
    title: show.name,
    names: [
      ...fv.actors,
      ...fv.creators,
      ...(network ? [network] : []),
      ...realGroups(fv.conglomerates),
      ...fv.languages,
      ...fv.countries,
    ],
  };
}

/**
 * The film id set a grid's search params allow, or null when no search
 * is active. Combines the free-text query (any field) with the older
 * director-only query (?director=, set by picking a Director suggestion)
 * as an AND, so both narrow together.
 */
export function filmSearchMatchIds(
  films: Film[],
  filters: FilmFilters,
): Set<string> | null {
  const queryMatch = catalogMatchIds(films, filters.searchQuery, filmSearchRecord);
  const directorMatch = hybridMatchIds(
    films,
    filters.directorQuery,
    ["tmdb.director"],
    (f) => f.id,
  );
  return combineMatchSets(queryMatch, directorMatch);
}

/**
 * The show id set a grid's search params allow, or null when no search is
 * active. Matched over the unique shows (not cards), so a show with three
 * season cards counts once; applyCompletedCardFilters then drops the
 * cards whose show isn't in the set.
 */
export function showSearchMatchIds(
  shows: Show[],
  filters: ShowFilters,
): Set<string> | null {
  return catalogMatchIds(shows, filters.searchQuery, showSearchRecord);
}
