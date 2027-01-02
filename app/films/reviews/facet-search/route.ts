// Search endpoint for the /films/reviews omnibox. Returns grouped
// suggestions (titles + actor/writer/studio/director) for a typed query.
// Reads the bundled snapshot only — no live calls. Dynamic because the
// response varies by ?q=; force-dynamic so it's never statically cached
// with a single query's results.
//
// Optional ?scope= and ?pin= describe the grid on screen (see
// components/filters/suggest-scope.ts); with them, only titles and facet
// values present in that grid are suggested.
import {
  FILM_SUGGEST_PIN_KEYS,
  searchFilmSuggestions,
} from "@/lib/feeds/entity-typeahead";
import { readSuggestScope } from "@/components/filters/suggest-scope";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = params.get("q") ?? "";
  const scope = readSuggestScope(params, FILM_SUGGEST_PIN_KEYS);
  return Response.json({ results: searchFilmSuggestions(q, scope) });
}
