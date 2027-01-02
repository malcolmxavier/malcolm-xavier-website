// ─────────────────────────────────────────────────────────────────
// StatsBand — the film cluster's "by the numbers" module on /films.
//
// Relocated from the old SummaryPanel that used to ride the right rail
// of every listing hero (reviews / genre / facet). Those pages now lead
// straight into the grid; the lifetime stats live here, on the editorial
// landing, where "lifetime" is the right register (the panel never
// reflected a listing's active filter anyway, so it sat oddly on a
// filtered genre/facet page).
//
// Display-only server component. Every datum deep-links into the matching
// filtered view, mirroring the stats dashboard's clickable tiles, and each
// number equals the count of cards it lands on:
//   • each rating bar → /films/reviews?rating={k}&watch=first (the bars
//     count first-watch reviews, so they land on the first-watch grid)
//   • each top genre  → /films/genre/{slug}
//   • the top decade  → /films/decade/{slug}
//   • “N new in {year}” → /films/reviews?watch=first&watchedYear={year}
//   • “N rewatches”     → /films/reviews?watch=rewatch&watchedYear={year}
// A zero is plain text, never a link to an empty grid. The whole module
// links onward to /films/stats ("The Stats").
//
// Layout: a titled landing module (a Kicker eyebrow like its siblings),
// then a two-column band on lg+ — lead + tail facts on the left, the
// rating-distribution chart on the right — stacking on smaller screens.
//
// Accessibility: the rating chart reuses the dashboard's ColumnChart, so
// each column carries one aria-label (the bars are aria-hidden) and a
// screen reader hears one fact per bar. The module opens with its <Kicker>
// eyebrow, matching the other landing sections.
// ─────────────────────────────────────────────────────────────────

import { Fragment, type CSSProperties, type ReactNode } from "react";
import { Stack } from "@/components/layout/Stack";
import { Kicker } from "@/components/typography/Kicker";
import { Link } from "@/components/primitives/Link";
import { ColumnChart, type Column } from "@/components/stats/ColumnChart";
import { slugifyEntity } from "@/lib/feeds/slug";
import { slugifyGenre } from "@/lib/feeds/letterboxd-utils";
import type { FilmsSummary } from "@/lib/feeds/letterboxd-utils";

// Ascending left → right (0.5★ to 5★), matching Letterboxd's profile
// histogram orientation. These are the rating-distribution buckets.
const RATING_KEYS = [
  "0.5",
  "1",
  "1.5",
  "2",
  "2.5",
  "3",
  "3.5",
  "4",
  "4.5",
  "5",
] as const;

type Props = {
  summary: FilmsSummary;
  /**
   * First-watch reviews by rating (rewatches left out)—what the bars
   * chart. See firstWatchRatingDistribution in letterboxd-utils.
   */
  firstWatchRatingDistribution: Record<string, number>;
  /**
   * Films first watched in the current calendar year (rewatches don't
   * count—same number as the /films/stats “new this year” tile). Derived at request time
   * in page.tsx (not from the snapshot's frozen count) so it tracks
   * `new Date()` and stays correct across the year boundary — see the
   * page-level derivation comment for why.
   */
  currentYearCount: number;
  /**
   * Rewatch reviews logged in the current calendar year (by watch date).
   * Named beside the new count because the lifetime review total counts
   * rewatches and “new in {year}” doesn't, so this is where the gap
   * comes from. Omitted from the line when there are none, like TV's.
   */
  currentYearRewatches: number;
  /**
   * The calendar year that count is for—the owner's year in Los Angeles
   * (lib/feeds/current-year.ts), computed once in page.tsx so the label
   * and the number can never describe two different years.
   */
  currentYear: number;
};

export function StatsBand({
  summary,
  firstWatchRatingDistribution,
  currentYearCount,
  currentYearRewatches,
  currentYear,
}: Props) {
  // The average reads every review's rating (rewatches too), matching
  // the review total it sits under. The bars read first watches only.
  const avgDist = summary.ratingDistribution;
  const hasRatings = Object.values(avgDist).some((n) => n > 0);
  const avgRating = computeAverageRating(avgDist);
  const dist = firstWatchRatingDistribution;
  const totalRatings = Object.values(dist).reduce((a, b) => a + b, 0);
  const rewatchNoun = currentYearRewatches === 1 ? "rewatch" : "rewatches";
  const topGenres = topN(summary.genreDistribution, 3);
  const topDecade = topN(summary.decadeDistribution, 1)[0];
  const watchedYear = currentYear;

  // [label, value] pairs for the chart, in ascending rating order.
  const columns: Column[] = RATING_KEYS.map((k) => [k, dist[k] ?? 0]);
  // Each bucket links to that rating's first-watch grid—one card per
  // film at the rating it got the first time, the same reviews the bar
  // counts—but only when the bucket is non-empty, so we never deep-link
  // to an empty result.
  const ratingHref = (k: string) =>
    (dist[k] ?? 0) > 0 ? `/films/reviews?rating=${k}&watch=first` : undefined;
  // SR label per bar (count + share), naming what the bars count.
  const ratingAria = (label: string, value: number) => {
    const pct = totalRatings > 0 ? (value / totalRatings) * 100 : 0;
    const noun = value === 1 ? "first-watch review" : "first-watch reviews";
    return `${label} stars: ${value} ${noun} (${pct.toFixed(1)}% of first watches)`;
  };
  // Hover chip for sighted users — the same fact in a compact form.
  const ratingTip = (label: string, value: number) =>
    `${label}★ · ${value} first-watch ${value === 1 ? "review" : "reviews"}`;

  return (
    <Stack gap="400">
      <Kicker accent>Stats at a glance</Kicker>

      {/* Two-column band on lg+: facts left, chart right. items-start so
          the data summary sits at the top, level with the chart's eyebrow
          (the facts column is shorter than the chart; top-aligning keeps
          the summary tucked under the section eyebrow instead of floating
          down to the chart's baseline). Stacks to a single column below lg. */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[2fr_3fr] lg:items-start lg:gap-12">
        <Stack gap="300">
          {/* Lead stats — a counts line and an averages line, in the
              same register as /television's band. The counts line:
              every review, then the year's new films (linked to the
              first-watch grid for that year), then the year's rewatches
              (linked to the rewatch grid), each link landing on exactly
              that many cards. A zero is plain text, not a link: a link
              would land on an empty grid. Rewatches drop out of the line
              when there are none, as on /television. */}
          <div>
            <p style={leadStatsStyle}>
              <strong style={emphasizedNumberStyle}>
                {summary.totalReviews.toLocaleString()}
              </strong>{" "}
              {summary.totalReviews === 1 ? "review" : "reviews"}
              {" · "}
              {currentYearCount > 0 ? (
                <Link
                  href={`/films/reviews?watch=first&watchedYear=${watchedYear}`}
                >
                  <strong style={emphasizedNumberStyle}>
                    {currentYearCount.toLocaleString()}
                  </strong>{" "}
                  new in {watchedYear}
                </Link>
              ) : (
                <>
                  <strong style={emphasizedNumberStyle}>0</strong> new in{" "}
                  {watchedYear}
                </>
              )}
              {currentYearRewatches > 0 ? (
                <>
                  {" · "}
                  <Link
                    href={`/films/reviews?watch=rewatch&watchedYear=${watchedYear}`}
                  >
                    <strong style={emphasizedNumberStyle}>
                      {currentYearRewatches.toLocaleString()}
                    </strong>{" "}
                    {rewatchNoun}
                  </Link>
                </>
              ) : null}
            </p>
            {hasRatings ? (
              <p style={{ ...leadStatsStyle, marginTop: 4 }}>
                {"Avg "}
                <strong style={emphasizedNumberStyle}>
                  {avgRating.toFixed(2)}
                </strong>
                ★
              </p>
            ) : null}
          </div>

          {/* Tail facts — each entity links to its dedicated route. */}
          {topGenres.length > 0 ? (
            <p style={tailStatsStyle}>
              Top genres:{" "}
              {joinNodes(
                topGenres.map((g) => (
                  <Link key={g} href={`/films/genre/${slugifyGenre(g)}`}>
                    {g}
                  </Link>
                )),
              )}
            </p>
          ) : null}
          {topDecade ? (
            <p style={tailStatsStyle}>
              Most-logged decade:{" "}
              <Link href={`/films/decade/${slugifyEntity(topDecade)}`}>
                {topDecade}
              </Link>
            </p>
          ) : null}

          {/* Onward link to the full dashboard. Lives inside the summary
              column (not below the band) so the CTA stays tight under the
              facts instead of floating ~chart-height below them. */}
          <p style={{ margin: 0, marginTop: 4 }}>
            <Link href="/films/stats">See all the stats →</Link>
          </p>
        </Stack>

        <div>
          {/* Names what the bars count: first watches only. */}
          <Kicker>First-watch ratings</Kicker>
          <div style={{ marginTop: 8 }}>
            <ColumnChart
              columns={columns}
              ariaLabelFor={ratingAria}
              tipFor={ratingTip}
              hrefFor={ratingHref}
              minHeight={140}
            />
          </div>
        </div>
      </div>
    </Stack>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────

/**
 * Weighted-mean rating across all reviews. Iterates ratingDistribution
 * keys (stringified bucket centers like "0.5", "1.5", …).
 */
function computeAverageRating(ratingDist: Record<string, number>): number {
  let sum = 0;
  let count = 0;
  for (const [key, n] of Object.entries(ratingDist)) {
    const value = Number.parseFloat(key);
    if (!Number.isFinite(value)) continue;
    sum += value * n;
    count += n;
  }
  return count > 0 ? sum / count : 0;
}

/** Sort a count map by count desc and return the top n keys. */
function topN(dist: Record<string, number>, n: number): string[] {
  return Object.entries(dist)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k);
}

/**
 * Join React nodes into a natural-language list with the Oxford comma:
 * "A" / "A and B" / "A, B, and C". The prose analog of the panel's
 * formatList, but it preserves each item as a clickable <Link> rather
 * than flattening to a string.
 */
function joinNodes(nodes: ReactNode[]): ReactNode {
  if (nodes.length === 0) return null;
  if (nodes.length === 1) return nodes[0];
  if (nodes.length === 2) {
    return (
      <>
        {nodes[0]} and {nodes[1]}
      </>
    );
  }
  return (
    <>
      {nodes.slice(0, -1).map((node, i) => (
        <Fragment key={i}>{node}, </Fragment>
      ))}
      and {nodes[nodes.length - 1]}
    </>
  );
}

// ─── Inline styles (shared register with the TV StatsBand) ────────

const leadStatsStyle: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: "var(--p-sm-font-size)",
  lineHeight: "var(--p-sm-line-height)",
  color: "var(--text-body)",
  letterSpacing: "0.02em",
  margin: 0,
};

// <strong> inside the lead-stats line — slightly heavier weight lifts the
// numbers without breaking the mono cadence.
const emphasizedNumberStyle: CSSProperties = {
  fontWeight: 600,
  color: "var(--text-heading)",
};

const tailStatsStyle: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: "var(--p-sm-font-size)",
  color: "var(--text-caption)",
  letterSpacing: "0.04em",
  lineHeight: 1.5,
  margin: 0,
};
