// Wording for the grid header's result count ("Showing 91 of 876 films")
// and the screen-reader announcement that accompanies it.

import { describe, expect, it } from "vitest";
import {
  FILM_NOUN,
  TV_REVIEW_NOUN,
  resultCountAnnouncement,
  resultCountLabel,
} from "./result-count";

describe("resultCountLabel", () => {
  it("says how much of the catalog is showing", () => {
    expect(resultCountLabel(91, 876, FILM_NOUN)).toBe(
      "Showing 91 of 876 films",
    );
  });

  it("keeps the noun plural for a single match out of many", () => {
    expect(resultCountLabel(1, 876, FILM_NOUN)).toBe("Showing 1 of 876 films");
  });

  it("uses the singular only when the catalog itself is one item", () => {
    expect(resultCountLabel(1, 1, FILM_NOUN)).toBe("Showing 1 of 1 film");
  });

  it("groups thousands", () => {
    expect(resultCountLabel(1204, 1530, TV_REVIEW_NOUN)).toBe(
      "Showing 1,204 of 1,530 reviews",
    );
  });

  it("reads naturally at zero", () => {
    expect(resultCountLabel(0, 876, FILM_NOUN)).toBe("Showing 0 of 876 films");
  });
});

describe("resultCountAnnouncement", () => {
  it("matches the visible line while the grid is narrowed", () => {
    expect(resultCountAnnouncement(3, 876, true, FILM_NOUN)).toBe(
      "Showing 3 of 876 films",
    );
  });

  it("says the whole catalog is back once nothing narrows it", () => {
    expect(resultCountAnnouncement(876, 876, false, FILM_NOUN)).toBe(
      "Showing all 876 films",
    );
  });
});
