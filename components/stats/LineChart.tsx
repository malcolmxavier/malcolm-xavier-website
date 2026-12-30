// ─────────────────────────────────────────────────────────────────
// LineChart — multi-series cumulative line (logging pace by day-of-year).
//
// One polyline per series (a year, or "Films"/"Seasons" on Connected)
// over a Jan–Dec x-axis, with month gridlines. Ported from the sketch's
// lineChart(). Multi-series, so lines use the categorical palette.
//
// Pure SVG, server-rendered (the points are computed upstream). The
// <svg> is role="img" with an aria-label summarizing the chart; a
// visible legend names each series' color.
// ─────────────────────────────────────────────────────────────────

import type { CSSProperties } from "react";
import { paletteColor } from "./palette";
import { LegendSwatches } from "./Legend";
import { LinePointer } from "./LinePointer";
import {
  daysInYear,
  isLeapYear,
  monthEndDays,
  monthStartDays,
} from "@/lib/feeds/stats/temporal";

/** One line. `points` are [day-of-year, cumulative value]. `year` is the
    calendar year the days belong to; when omitted it's read from a
    four-digit `label` (the pace charts label each series by its year), and
    a series with neither is treated as a common (365-day) year. */
export type LineSeries = { label: string; points: [number, number][]; year?: number };

const MONTH_INITIALS = "JFMAMJJASOND".split("");

// Full-ish month names for the visually-hidden data table below (the
// a11y-tree fallback). A cumulative series is monotonic, so its value at
// each month-end is the running pace, month by month.
const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** The calendar year a series' days are counted in, or null if unknown. */
function seriesYear(s: LineSeries): number | null {
  if (s.year != null) return s.year;
  return /^\d{4}$/.test(s.label) ? Number(s.label) : null;
}

/** Cumulative value of a series as of `day` — the last point on or before
    it (0 if the series hasn't started). Points are day-ascending, so we
    take the last qualifying value and stop once we pass `day`. */
function cumulativeAtDay(points: [number, number][], day: number): number {
  let value = 0;
  for (const [d, v] of points) {
    if (d <= day) value = v;
    else break;
  }
  return value;
}

export function LineChart({
  series,
  ariaLabel,
  /** Per-series colours; defaults to the categorical palette. The
      Connected page passes the film/TV brand hues. */
  colors,
  /** Suffix on the scrubber's per-series value (e.g. "%" for share). */
  valueSuffix,
  /** Per-series deep-link, surfaced on the legend (the lines stay visual). */
  hrefFor,
}: {
  series: LineSeries[];
  ariaLabel: string;
  colors?: string[];
  valueSuffix?: string;
  hrefFor?: (label: string) => string | undefined;
}) {
  const colorAt = (i: number) => colors?.[i] ?? paletteColor(i);
  const W = 560;
  const H = 210;
  const ml = 30;
  const mr = 8;
  const mt = 8;
  const mb = 22;
  const iw = W - ml - mr;
  const ih = H - mt - mb;
  const maxY = Math.max(1, ...series.flatMap((s) => s.points.map((p) => p[1])));
  // Leap years. Days are day-of-year, and a leap year has 366 of them
  // (Mar 1 is day 61, not 60). Each line is drawn on its OWN year's
  // length, so a given date sits at the same place across the plot for
  // every year—Dec 31 always lands on the right edge. The month ticks
  // follow the leap status of the years shown: a leap calendar when every
  // year on the chart is a leap year (e.g. filtered to 2024), a common one
  // otherwise. Mixed, the two calendars differ by under a pixel.
  const years = series.map(seriesYear);
  const allLeap = years.length > 0 && years.every((yr) => yr != null && isLeapYear(yr));
  const axisYear = allLeap ? (years[0] as number) : null;
  const axisLen = allLeap ? 366 : 365;
  const xFrac = (d: number, len: number) => ml + ((d - 1) / len) * iw;
  const xOf = (s: LineSeries) => {
    const yr = seriesYear(s);
    const len = yr != null ? daysInYear(yr) : 365;
    return (d: number) => xFrac(d, len);
  };
  const y = (v: number) => mt + ih - (v / maxY) * ih;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {/* The SVG carries the visual; a client scrubber over it resolves
          the exact day under the pointer and shows every series'
          cumulative total there — day-level, and touch-friendly. It maps
          back into the SVG's own coordinate space, so it tracks the chart
          at any rendered width. */}
      <div style={{ position: "relative" }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={svgStyle}
        role="img"
        aria-label={ariaLabel}
        shapeRendering="geometricPrecision"
      >
        {/* Month gridlines + axis labels. */}
        {monthStartDays(axisYear).map((d, i) => {
          const px = xFrac(d, axisLen);
          return (
            <g key={i}>
              <line
                x1={px}
                y1={mt}
                x2={px}
                y2={mt + ih}
                stroke="var(--chart-grid)"
                strokeWidth={1}
              />
              <text x={px} y={H - 7} style={axisTextStyle} textAnchor="middle">
                {MONTH_INITIALS[i]}
              </text>
            </g>
          );
        })}
        {/* Y-axis floor + ceiling ticks. */}
        <text x={2} y={y(0)} style={axisTextStyle}>
          0
        </text>
        <text x={2} y={y(maxY) + 7} style={axisTextStyle}>
          {maxY}
        </text>
        {/* One polyline per series. A cumulative line is a staircase of
            up-steps, so round joins + caps soften every corner — the fix
            for the jagged "pixelated" look — without smoothing away the
            cadence (flat = quiet, steep = a binge). Slightly thinner than
            before so overlapping years read as distinct lines. */}
        {series.map((s, i) => {
          const x = xOf(s);
          return (
          <polyline
            key={s.label}
            points={s.points.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ")}
            fill="none"
            stroke={colorAt(i)}
            strokeWidth={1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          );
        })}
      </svg>
        <LinePointer
          series={series.map((s, i) => ({
            label: s.label,
            points: s.points,
            year: seriesYear(s),
            color: colorAt(i),
          }))}
          axisYear={axisYear}
          W={W}
          H={H}
          ml={ml}
          mr={mr}
          mt={mt}
          mb={mb}
          maxY={maxY}
          valueSuffix={valueSuffix}
        />
      </div>
      <LegendSwatches
        items={series.map((s, i) => ({
          label: s.label,
          color: colorAt(i),
          href: hrefFor?.(s.label),
        }))}
      />
      {/* The day scrubber is pointer-only (aria-hidden), so keyboard,
          screen-reader, and agentic-browser users can't read values off it.
          This visually-hidden table gives them the chart's actual payload —
          each series' cumulative total at every month-end, so the *pace*
          (fast climb vs. flat stretch) is legible, not just the endpoint.
          The December column is the final total. Mirrors the sr-only table
          pattern in StackedBars (SC 1.1.1 / 2.1.1). */}
      <table className="sr-only">
        <caption>{ariaLabel} — cumulative total at the end of each month.</caption>
        <thead>
          <tr>
            <th scope="col">Series</th>
            {MONTH_NAMES.map((m) => (
              <th key={m} scope="col">
                {m}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {series.map((s) => (
            <tr key={s.label}>
              <th scope="row">{s.label}</th>
              {/* Month-ends in this series' own year, so a leap year's
                  Feb column includes Feb 29 and every later column ends
                  on the real last day of its month. */}
              {monthEndDays(seriesYear(s)).map((day, i) => (
                <td key={i}>
                  {Math.round(cumulativeAtDay(s.points, day))}
                  {valueSuffix}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const svgStyle: CSSProperties = {
  width: "100%",
  height: "auto",
  display: "block",
};

const axisTextStyle: CSSProperties = {
  fontSize: 9,
  fill: "var(--text-caption)",
  fontFamily: "var(--font-mono)",
};
