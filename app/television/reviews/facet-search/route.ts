// Search endpoint for the /television/reviews omnibox. Returns grouped
// suggestions (titles + actor/creator/network…) for a typed query.
// Snapshot-only, no live calls. force-dynamic so it's never statically
// cached with a single query's results.
//
// Optional ?scope= and ?pin= describe the grid on screen (see
// components/filters/suggest-scope.ts); with them, only titles and facet
// values present in that grid are suggested.
import {
  SHOW_SUGGEST_PIN_KEYS,
  searchShowSuggestions,
} from "@/lib/feeds/entity-typeahead";
import { readSuggestScope } from "@/components/filters/suggest-scope";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = params.get("q") ?? "";
  const scope = readSuggestScope(params, SHOW_SUGGEST_PIN_KEYS);
  return Response.json({ results: searchShowSuggestions(q, scope) });
}
