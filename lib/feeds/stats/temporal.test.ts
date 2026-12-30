// Unit tests for the temporal primitives. Dates chosen so the
// expected buckets are verifiable (2024-01-01 was a Monday).

import { describe, expect, it } from "vitest";
import {
  dayOfYear,
  dayOfYearFor,
  daysInYear,
  doySeries,
  isLeapYear,
  monthEndDays,
  monthStartDays,
  monthTally,
  recentYears,
  weekdayTally,
  yearOf,
} from "./temporal";

describe("dayOfYear / yearOf", () => {
  it("computes UTC day-of-year and year", () => {
    expect(dayOfYear("2026-01-01")).toBe(1);
    expect(dayOfYear("2026-02-01")).toBe(32); // Jan has 31 days
    expect(yearOf("2026-06-11")).toBe(2026);
  });
});

describe("doySeries", () => {
  it("builds a cumulative curve per year from [1,0]", () => {
    const out = doySeries(["2025-01-03", "2025-01-01"]);
    expect(out).toEqual([
      { year: "2025", points: [[1, 0], [1, 1], [3, 2]] },
    ]);
  });
});

describe("weekdayTally", () => {
  it("tallies Monday-first", () => {
    // 2024-01-01 = Monday, 2024-01-02 = Tuesday.
    const out = weekdayTally(["2024-01-01", "2024-01-02", "2024-01-01"]);
    expect(out[0]).toEqual(["Mon", 2]);
    expect(out[1]).toEqual(["Tue", 1]);
    expect(out[6]).toEqual(["Sun", 0]);
  });
});

describe("monthTally", () => {
  it("tallies Jan-first", () => {
    const out = monthTally(["2026-03-15", "2026-03-20", "2026-12-01"]);
    expect(out[2]).toEqual(["Mar", 2]);
    expect(out[11]).toEqual(["Dec", 1]);
    expect(out[0]).toEqual(["Jan", 0]);
  });
});

describe("recentYears", () => {
  it("returns the most recent n years ascending", () => {
    const dates = ["2019-01-01", "2021-01-01", "2023-01-01", "2025-01-01"];
    expect(recentYears(dates, 3)).toEqual([2021, 2023, 2025]);
  });
});

// ─── Leap years ───────────────────────────────────────────────────
// dayOfYear counts Feb 29, so every month after February starts and ends a
// day later in a leap year. The pace chart's month-end table and ticks read
// these helpers per series year.

describe("leap-year calendar helpers", () => {
  it("knows which years are leap years", () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2025)).toBe(false);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
    expect(daysInYear(2024)).toBe(366);
    expect(daysInYear(2026)).toBe(365);
  });

  it("puts each month-end on the real last day of the month", () => {
    expect(monthEndDays(2025)).toEqual([31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365]);
    expect(monthEndDays(2024)).toEqual([31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335, 366]);
    // A leap year's Feb 29 and Dec 31 are the month-end days themselves.
    expect(monthEndDays(2024)[1]).toBe(dayOfYear("2024-02-29"));
    expect(monthEndDays(2024)[11]).toBe(dayOfYear("2024-12-31"));
    // An unknown year reads as a common year.
    expect(monthEndDays(null)).toEqual(monthEndDays(2025));
  });

  it("shifts month starts after February in a leap year", () => {
    expect(monthStartDays(2025).slice(0, 3)).toEqual([1, 32, 60]);
    expect(monthStartDays(2024).slice(0, 3)).toEqual([1, 32, 61]);
    expect(monthStartDays(2024)[2]).toBe(dayOfYear("2024-03-01"));
  });

  it("maps a calendar date into a year's day-of-year, clamping Feb 29", () => {
    expect(dayOfYearFor(2024, 2, 1)).toBe(61);
    expect(dayOfYearFor(2025, 2, 1)).toBe(60);
    expect(dayOfYearFor(2025, 1, 29)).toBe(59); // → Feb 28 in a common year
  });
});
