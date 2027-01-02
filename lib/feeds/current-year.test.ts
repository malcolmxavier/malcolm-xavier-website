// Tests for current-year.ts — the year flips at midnight in Los Angeles,
// never at midnight UTC (which is 4 pm Pacific in winter).

import { describe, expect, it } from "vitest";
import { currentLocalMonth, currentLocalYear } from "./current-year";

describe("currentLocalYear", () => {
  it("is still the old year one minute before Pacific midnight", () => {
    // Dec 31 23:59 PST = Jan 1 07:59 UTC.
    expect(currentLocalYear(new Date("2027-01-01T07:59:00Z"))).toBe(2026);
  });

  it("flips to the new year at Pacific midnight", () => {
    // Jan 1 00:00 PST = Jan 1 08:00 UTC.
    expect(currentLocalYear(new Date("2027-01-01T08:00:00Z"))).toBe(2027);
  });

  it("does not flip at UTC midnight (4:30 pm Pacific on Dec 31)", () => {
    // Dec 31 16:30 PST = Jan 1 00:30 UTC: already 2027 in UTC.
    expect(currentLocalYear(new Date("2027-01-01T00:30:00Z"))).toBe(2026);
  });

  it("defaults to the present moment", () => {
    const before = currentLocalYear(new Date());
    expect(currentLocalYear()).toBe(before);
  });
});

describe("currentLocalMonth", () => {
  it("is still December at 4:30 pm Pacific on Dec 31 (January in UTC)", () => {
    expect(currentLocalMonth(new Date("2027-01-01T00:30:00Z"))).toBe(11);
  });

  it("is January from Pacific midnight", () => {
    expect(currentLocalMonth(new Date("2027-01-01T08:00:00Z"))).toBe(0);
  });
});
