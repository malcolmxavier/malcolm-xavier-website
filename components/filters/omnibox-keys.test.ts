// Keyboard rules for the reviews search box, including the
// "Search these results for “…”" row that leads the list.

import { describe, expect, it } from "vitest";
import { omniboxKeyAction } from "./omnibox-keys";

// Three suggestions plus the search-within row in slot 0.
const withRow = { optionCount: 4, showWithin: true };
// Query too short for the row: suggestions only (and there are none).
const noRow = { optionCount: 0, showWithin: false };

describe("omniboxKeyAction", () => {
  it("Enter with nothing highlighted searches within the results", () => {
    expect(omniboxKeyAction("Enter", { active: -1, ...withRow })).toEqual({
      type: "searchWithin",
    });
  });

  it("Enter with nothing highlighted and no row does nothing", () => {
    expect(omniboxKeyAction("Enter", { active: -1, ...noRow })).toEqual({
      type: "none",
    });
  });

  it("the row is the first stop for the Down arrow", () => {
    expect(omniboxKeyAction("ArrowDown", { active: -1, ...withRow })).toEqual({
      type: "move",
      active: 0,
    });
  });

  it("Enter on the highlighted row picks slot 0", () => {
    expect(omniboxKeyAction("Enter", { active: 0, ...withRow })).toEqual({
      type: "choose",
      index: 0,
    });
  });

  it("Enter on a suggestion picks that suggestion's slot", () => {
    expect(omniboxKeyAction("Enter", { active: 2, ...withRow })).toEqual({
      type: "choose",
      index: 2,
    });
  });

  it("arrows wrap across the row and the suggestions", () => {
    expect(omniboxKeyAction("ArrowDown", { active: 3, ...withRow })).toEqual({
      type: "move",
      active: 0,
    });
    expect(omniboxKeyAction("ArrowUp", { active: 0, ...withRow })).toEqual({
      type: "move",
      active: 3,
    });
    expect(omniboxKeyAction("ArrowUp", { active: -1, ...withRow })).toEqual({
      type: "move",
      active: 3,
    });
  });

  it("Escape closes the list", () => {
    expect(omniboxKeyAction("Escape", { active: 1, ...withRow })).toEqual({
      type: "close",
    });
  });

  it("ignores other keys", () => {
    expect(omniboxKeyAction("a", { active: 1, ...withRow })).toEqual({
      type: "none",
    });
  });
});
