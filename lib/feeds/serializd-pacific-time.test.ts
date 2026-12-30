// ─────────────────────────────────────────────────────────────────
// Television logs are dated in Pacific time.
//
// Serializd returns UTC instants; the loader rewrites them into
// Pacific wall-clock time (same "…Z" notation) so a log written late
// in the evening in Los Angeles isn't filed under the next day. These
// tests pin the conversion itself, the edge cases the owner cares
// about (late-night logs, New Year's Eve, date-picked entries), that
// the server's own time zone has no effect, and that the loader
// applies it to everything it hands the site.
// ─────────────────────────────────────────────────────────────────

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  convertShowsToPacific,
  toPacificWallClock,
} from "./serializd-pacific-time.mjs";
import { getShows, getShowBySlug } from "./serializd";
import { watchedYearSetOf } from "./serializd-utils";

describe("toPacificWallClock", () => {
  it("files a 23:30 log in winter (PST, UTC−8) under the Pacific date", () => {
    // 11:30pm Jan 15 in LA is 07:30 Jan 16 in UTC.
    expect(toPacificWallClock("2026-01-16T07:30:00Z")).toBe("2026-01-15T23:30:00Z");
  });

  it("files a 23:30 log in summer (PDT, UTC−7) under the Pacific date", () => {
    // 11:30pm Jul 15 in LA is 06:30 Jul 16 in UTC.
    expect(toPacificWallClock("2026-07-16T06:30:00Z")).toBe("2026-07-15T23:30:00Z");
  });

  it("keeps the date of a date-picked entry (stored at 12:00 UTC)", () => {
    // Serializd stores a picked date with no time as noon UTC; in
    // Pacific that is 04:00 (winter) or 05:00 (summer) the same day.
    expect(toPacificWallClock("2026-01-15T12:00:00Z")).toBe("2026-01-15T04:00:00Z");
    expect(toPacificWallClock("2026-07-15T12:00:00Z")).toBe("2026-07-15T05:00:00Z");
  });

  it("counts a 9pm New Year's Eve log in the old year", () => {
    // 9pm Dec 31 2025 in LA is 05:00 Jan 1 2026 in UTC.
    const converted = toPacificWallClock("2026-01-01T05:00:00Z");
    expect(converted).toBe("2025-12-31T21:00:00Z");
    expect(watchedYearSetOf([{ watchedDate: converted }])).toEqual([2025]);
  });

  it("writes midnight as 00, not 24", () => {
    expect(toPacificWallClock("2026-01-16T08:00:00Z")).toBe("2026-01-16T00:00:00Z");
  });

  it("leaves a missing or unparseable date alone", () => {
    expect(toPacificWallClock("")).toBe("");
    expect(toPacificWallClock(null)).toBe(null);
    expect(toPacificWallClock("not a date")).toBe("not a date");
  });
});

describe("independence from the server's time zone", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTz;
    vi.resetModules();
  });

  const samples = [
    "2026-01-16T07:30:00Z",
    "2026-07-16T06:30:00Z",
    "2026-01-15T12:00:00Z",
    "2026-01-01T05:00:00Z",
    "2026-03-08T10:30:00Z", // the morning clocks spring forward
    "2026-11-01T08:30:00Z", // the morning clocks fall back
  ];

  it("gives identical output under TZ=UTC (Vercel) and TZ=America/Los_Angeles (local dev)", async () => {
    const results: string[][] = [];
    for (const tz of ["UTC", "America/Los_Angeles", "Asia/Tokyo"]) {
      process.env.TZ = tz;
      // Re-import so the module-level formatter is built under this TZ.
      vi.resetModules();
      const mod = await import("./serializd-pacific-time.mjs");
      results.push(samples.map((s) => mod.toPacificWallClock(s)));
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });
});

describe("convertShowsToPacific", () => {
  it("rebuilds latestActivityDate from the converted review dates", () => {
    const show = {
      latestActivityDate: "2026-01-16T07:30:00Z",
      reviews: [
        { watchedDate: "2026-01-16T07:30:00Z", reviewDate: "2026-01-16T07:30:00Z" },
        { watchedDate: "2026-01-10T12:00:00Z", reviewDate: "2026-01-10T20:00:00Z" },
      ],
    };
    convertShowsToPacific([show]);
    expect(show.latestActivityDate).toBe("2026-01-15T23:30:00Z");
    expect(show.reviews[1].watchedDate).toBe("2026-01-10T04:00:00Z");
  });

  it("never converts the same object twice", () => {
    const review = { watchedDate: "2026-01-16T07:30:00Z", reviewDate: "2026-01-16T07:30:00Z" };
    const a = { latestActivityDate: "", reviews: [review] };
    const b = { latestActivityDate: "", reviews: [review] };
    convertShowsToPacific([a, a, b]);
    expect(review.watchedDate).toBe("2026-01-15T23:30:00Z");
    expect(b.latestActivityDate).toBe("2026-01-15T23:30:00Z");
  });
});

describe("the loader serves Pacific dates", () => {
  // The fixture on disk stays raw UTC; compare the loader's output
  // against a fresh parse of it.
  const raw = JSON.parse(
    readFileSync(
      path.resolve(process.cwd(), "lib/feeds/_fixtures/serializd-snapshot.json"),
      "utf-8",
    ),
  ) as {
    shows: {
      id: string;
      slug: string;
      reviews: { id: number; watchedDate: string; reviewDate: string }[];
    }[];
    showById: Record<string, { reviews: { id: number; watchedDate: string }[] }>;
  };

  it("converts every review on every show, and every showById copy", () => {
    const { shows } = getShows();
    const rawById = new Map(raw.shows.map((s) => [s.id, s]));
    for (const show of shows) {
      const rawShow = rawById.get(show.id)!;
      const rawReviews = new Map(rawShow.reviews.map((r) => [r.id, r]));
      for (const r of show.reviews) {
        const before = rawReviews.get(r.id)!;
        expect(r.watchedDate).toBe(toPacificWallClock(before.watchedDate));
        expect(r.reviewDate).toBe(toPacificWallClock(before.reviewDate));
      }
      // The legacy-id fallback reads a separate copy of the show.
      const copy = getShowBySlug(show.id);
      expect(copy?.reviews.map((r) => r.watchedDate)).toEqual(
        show.reviews.map((r) => r.watchedDate),
      );
    }
  });

  it("rebuilds latestActivityDate and the watched-year rail from Pacific dates", () => {
    for (const show of getShows().shows) {
      const latest = show.reviews.reduce(
        (max, r) => (r.reviewDate > max ? r.reviewDate : max),
        "",
      );
      if (show.reviews.length > 0) expect(show.latestActivityDate).toBe(latest);
      expect(show.watchedYearSet).toEqual(watchedYearSetOf(show.reviews));
    }
  });

  it("keeps every date-picked (12:00 UTC) entry on its own date", () => {
    const rawDates = new Map<number, string>();
    for (const s of raw.shows) for (const r of s.reviews) rawDates.set(r.id, r.watchedDate);
    let checked = 0;
    for (const show of getShows().shows) {
      for (const r of show.reviews) {
        const before = rawDates.get(r.id)!;
        if (!before.endsWith("T12:00:00Z")) continue;
        expect(r.watchedDate.slice(0, 10)).toBe(before.slice(0, 10));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
