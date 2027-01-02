// ─────────────────────────────────────────────────────────────────
// Keyboard rules for the reviews search box (SearchOmnibox), pulled out
// as a plain function so they can be tested without a browser.
//
// The list is numbered as one flat sequence of options. When the
// "Search these results for “…”" row is showing it is option 0 and the
// suggestions follow it; otherwise the suggestions start at 0.
//
//   • Down / Up move the highlight, wrapping at either end.
//   • Enter on a highlighted option picks it.
//   • Enter with nothing highlighted searches within the results, when
//     that row is showing; otherwise Enter does nothing here (the field
//     has no form to submit).
//   • Escape closes the list and clears the highlight.
// ─────────────────────────────────────────────────────────────────

export type OmniboxKeyState = {
  /** Highlighted option, or -1 for none. */
  active: number;
  /** Options in the list, the search-within row included. */
  optionCount: number;
  /** Whether the "Search these results" row is showing (option 0). */
  showWithin: boolean;
};

export type OmniboxKeyAction =
  /** Move the highlight to `active` (and open the list if closed). */
  | { type: "move"; active: number }
  /** Pick the option at `index` in the flat numbering. */
  | { type: "choose"; index: number }
  /** Narrow the grid to titles matching the typed query. */
  | { type: "searchWithin" }
  /** Close the list. */
  | { type: "close" }
  /** Not a key this component handles; let the browser have it. */
  | { type: "none" };

export function omniboxKeyAction(
  key: string,
  { active, optionCount, showWithin }: OmniboxKeyState,
): OmniboxKeyAction {
  switch (key) {
    case "ArrowDown":
      return {
        type: "move",
        active: optionCount ? (active + 1) % optionCount : -1,
      };
    case "ArrowUp":
      return {
        type: "move",
        active: optionCount
          ? active <= 0
            ? optionCount - 1
            : active - 1
          : -1,
      };
    case "Enter":
      if (active >= 0 && active < optionCount) {
        return { type: "choose", index: active };
      }
      return showWithin ? { type: "searchWithin" } : { type: "none" };
    case "Escape":
      return { type: "close" };
    default:
      return { type: "none" };
  }
}
