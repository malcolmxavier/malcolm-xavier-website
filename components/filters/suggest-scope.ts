// ─────────────────────────────────────────────────────────────────
// suggest-scope — how the omnibox tells its suggestion endpoint which
// grid is on screen, so it only suggests what that grid contains.
//
// The grid is filtered on the server, and the browser holds only the
// current page of it, so the browser cannot check a suggestion against
// the whole filtered set itself. Instead the omnibox sends the grid's
// filters along with the typed text, and the endpoint re-applies them
// with the same filter code the page uses. Two parts:
//   • scope — the page's own query string (watchedYear=2026&genre=…),
//     minus paging, sort, and back-navigation markers, none of which
//     change which titles are in the grid.
//   • pin   — the one filter a genre or facet route carries in its PATH
//     rather than its query string (/films/director/<slug>), as
//     "<filterKey>:<value>".
// Both sides live here so the encoding and the decoding cannot drift.
// Pure string work with no imports: safe in the client bundle and the
// Route Handler alike.
// ─────────────────────────────────────────────────────────────────

/** A route's path-pinned filter: the FilmFilters / ShowFilters key and the
 *  single value the route pins it to. */
export type SuggestPin = { key: string; value: string };

/** URL params that never change which titles are in the grid. */
const NOT_SCOPE = new Set(["page", "sort", "ref", "from"]);

/**
 * Encode the on-screen grid as extra query params for the suggestion
 * request ("scope=…&pin=…"), or "" when the grid is the whole catalog.
 */
export function suggestScopeParams(
  searchParamsString: string,
  pin?: SuggestPin,
): string {
  const grid = new URLSearchParams(searchParamsString);
  for (const k of NOT_SCOPE) grid.delete(k);
  const out = new URLSearchParams();
  const scope = grid.toString();
  if (scope) out.set("scope", scope);
  if (pin) out.set("pin", `${pin.key}:${pin.value}`);
  return out.toString();
}

/** What the endpoint reads back: the grid's params as a plain record
 *  (the shape parseFilmFilters / parseShowFilters take) and the pin. */
export type SuggestScope = {
  params: Record<string, string>;
  pin?: SuggestPin;
};

/**
 * Decode a suggestion request's scope, or null when it carries none (the
 * request is catalog-wide, as before scoping existed). A pin whose key is
 * not in `allowedPinKeys` is ignored, so a tampered request can only ever
 * narrow by a filter a real route pins.
 */
export function readSuggestScope(
  request: URLSearchParams,
  allowedPinKeys: readonly string[],
): SuggestScope | null {
  const scopeRaw = request.get("scope");
  const pinRaw = request.get("pin");
  if (!scopeRaw && !pinRaw) return null;

  const params: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(scopeRaw ?? "")) {
    if (!NOT_SCOPE.has(k)) params[k] = v;
  }

  let pin: SuggestPin | undefined;
  if (pinRaw) {
    const at = pinRaw.indexOf(":");
    const key = at > 0 ? pinRaw.slice(0, at) : "";
    const value = at > 0 ? pinRaw.slice(at + 1) : "";
    if (allowedPinKeys.includes(key) && value) pin = { key, value };
  }
  return { params, pin };
}
