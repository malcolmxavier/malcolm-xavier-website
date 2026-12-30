// ─────────────────────────────────────────────────────────────────
// The temporal tiles' "typical year" line (StackedBars.typicalYearLine).
//
// A year only counts as a full year when the active filter covers all of
// it. Under the rolling 12-month window, last year is in scope for a few
// days or weeks, so its handful of watches is a sliver, not a year—treating
// it as full drew a near-zero "typical" line. With no full past year in
// scope there is no typical year, so no line and no caption.
// ─────────────────────────────────────────────────────────────────

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { typicalYearLine } from "./StackedBars";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const id = (v: number) => v;

/** A 12-month × years matrix from per-year month counts. */
function matrix(...years: number[][]): number[][] {
  return MONTHS.map((_m, mi) => years.map((y) => y[mi]));
}

describe("typicalYearLine — full-year coverage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  // 2025: two seasons, both in the window's last days of December.
  const y2025 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2];
  const y2026 = [8, 9, 10, 7, 9, 11, 8, 10, 9, 12, 10, 4];

  it("draws no line when the only past year is partly covered", () => {
    const line = typicalYearLine(
      MONTHS, ["2025", "2026"], matrix(y2025, y2026), "month", id, id, [2025],
    );
    expect(line).toBeNull();
  });

  it("still treats a whole past year as full with no partial years", () => {
    const line = typicalYearLine(
      MONTHS, ["2025", "2026"], matrix(y2026, y2026), "month", id, id,
    );
    expect(line).not.toBeNull();
    expect(line!.caption).toContain("averaging full years (2025)");
  });

  it("averages only the fully covered past years when some are partial", () => {
    const line = typicalYearLine(
      MONTHS, ["2024", "2025", "2026"], matrix(y2026, y2025, y2026), "month", id, id, [2025],
    );
    expect(line).not.toBeNull();
    expect(line!.caption).toContain("averaging full years (2024)");
    // The partial year isn't reported as "thin" either—it was never a year.
    expect(line!.caption).not.toContain("2025");
  });
});
