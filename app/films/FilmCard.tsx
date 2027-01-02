// ─────────────────────────────────────────────────────────────────
// FilmCard — uniform-height card used on /films grid.
//
// Standard cinema poster aspect ratio (2:3) for the cover image.
// Title clamped to 2 lines so cards stay aligned across rows.
//
// No "use client" — shared component. SSR-friendly.
// ─────────────────────────────────────────────────────────────────

import Image from "next/image";
import NextLink from "next/link";
import { Stack } from "@/components/layout/Stack";
import { Headline } from "@/components/typography/Headline";
import { Kicker } from "@/components/typography/Kicker";
import { StarRating } from "@/components/primitives/StarRating";
import { TrackOnClick } from "@/components/analytics/TrackOnClick";
import { ANALYTICS_EVENTS } from "@/lib/analytics";
import {
  formatWatchedDate,
  type AppliedFilm,
} from "@/lib/feeds/letterboxd-utils";

/**
 * Build the detail-page href for a card.
 *
 * `?ref=internal` marks in-app navigation (the back-link reads it). When
 * the card comes from a listing, `originHref` — that listing's relative
 * URL — is encoded as `?from=` so the detail page can replay the user's
 * filter/sort context for adjacent-film navigation and the back-link.
 * No scroll anchor: film links land at the hero / top of the page. The
 * hero now carries its own value (cast and crew) and the first review
 * still peeks above the fold, so a hero landing beats jumping past it.
 */
function buildDetailHref(slug: string, originHref: string | undefined): string {
  const base = `/films/${slug}?ref=internal`;
  if (!originHref) return base;
  return `${base}&from=${encodeURIComponent(originHref)}`;
}

export function FilmCard({
  applied,
  originHref,
}: {
  applied: AppliedFilm;
  /** Source listing URL to encode as `?from=` on the detail-page link, so
   *  filter-aware adjacent-film nav + the back-link know the user's
   *  filter/sort context. Omitted → detail page falls back to
   *  chronological neighbours and the cluster-root back-link. */
  originHref?: string;
}) {
  const film = applied.film;
  const reviewCount = film.reviews.length;
  // URL slug is `<letterboxdSlug>-<releaseYear>` — human-readable
  // and SEO-friendly. Distinct from film.id (canonical TMDB id
  // post-enrichment); the data layer maps both forms to the same
  // film via getFilmBySlug, so old tmdb-<id> URLs still resolve.
  const slug = `${film.letterboxdSlug}-${film.releaseYear}`;

  // Dateline rule. Two branches in priority order:
  //   1. Per-review filter active → the qualifying watch, named for
  //      what it was: "First watched <date>" or "Rewatched <date>".
  //      The qualifying review represents the specific watch the
  //      filter matched (and its rating is the one on the card), so
  //      the dateline names that watch event directly. Without this
  //      branch a 2024 rewatch of a 2017 film matched into the 2024
  //      result set would still display "First watched 2017"—leaving
  //      the user no signal for why the card landed in the 2024
  //      results. Naming the kind of watch is also how the
  //      first-watch grid (?watch=first) says, in words rather than
  //      color, that a card shows the first-time rating: Dune: Part
  //      Two there reads 3.5★ "First watched Mar 11, 2024", though
  //      its latest rating is 4★.
  //   2. Otherwise the dateline names the film's most recent watch,
  //      because that is what the default grid order sorts on.
  //      If the most recent watch was a rewatch → "Rewatched <date>";
  //      if not, the latest watch is the first one → "First watched".
  //      An earlier rule always said "First watched <oldest date>" on
  //      a film with a rewatch, so a film rewatched this week sat at
  //      the top of the grid labelled with a date weeks older than its
  //      neighbours, and the card read as misplaced. The first-watch
  //      date is still listed on the film's own page.
  //      This also covers a film whose every entry is a rewatch (the
  //      original watch was never logged): it reads "Rewatched".
  const latestEntries = film.reviews.filter(
    (r) => r.watchedDate === film.latestWatchedDate,
  );
  const latestIsRewatch =
    latestEntries.length > 0 && latestEntries.every((r) => r.rewatch);
  let datelineLabel: string;
  let datelineDate: string;
  if (applied.perReviewFilterActive && applied.qualifyingReview) {
    datelineLabel = applied.qualifyingReview.rewatch
      ? "Rewatched"
      : "First watched";
    datelineDate = applied.qualifyingReview.watchedDate;
  } else if (latestIsRewatch) {
    datelineLabel = "Rewatched";
    datelineDate = film.latestWatchedDate;
  } else {
    datelineLabel = "First watched";
    datelineDate = film.firstWatchedDate;
  }

  return (
    <article className="h-full">
      {/* Engagement signal — measures whether filter+browse loops
          produce real reads. Wrapping the link doesn't add a click
          handler that competes with NextLink's prefetch / navigate. */}
      <TrackOnClick
        event={ANALYTICS_EVENTS.FILM_CARD_CLICK}
        eventData={{ slug, releaseYear: film.releaseYear }}
      >
      <NextLink
        // ?ref=internal marks in-app navigation (the back-link reads it);
        // ?from=<listing> (when present) carries the filter/sort context
        // for adjacent-film nav + the back-link. See buildDetailHref.
        href={buildDetailHref(slug, originHref)}
        className="film-card-link block h-full focus-visible:outline-2 focus-visible:outline-offset-4"
        style={{ outlineColor: "var(--border-focus)" }}
      >
        <Stack gap="300" className="h-full">
          {/* Poster — 2:3 aspect, fills card width. Uses
              CSS aspect-ratio so the card height is deterministic
              before the image loads. */}
          <div
            className="relative w-full overflow-hidden rounded-md"
            style={{
              aspectRatio: "2 / 3",
              background: "var(--surface-default)",
              border: "1px solid var(--border-default)",
            }}
          >
            {film.posterUrl ? (
              <Image
                src={film.posterUrl}
                alt="" /* decorative — title is in the card body */
                fill
                sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw"
                style={{ objectFit: "cover" }}
                placeholder="empty"
              />
            ) : (
              // Placeholder for the rare film without TMDB metadata.
              // Renders the title in mono on a flat surface so the
              // card still reads "this is a film I reviewed."
              <div
                className="absolute inset-0 flex items-center justify-center p-4"
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "var(--p-xs-font-size)",
                  letterSpacing: "0.04em",
                  color: "var(--text-caption)",
                  textAlign: "center",
                }}
                aria-hidden="true"
              >
                {film.title}
              </div>
            )}
            {/* Liked heart overlay — top-right corner. role="img"
                anchors the aria-label so iOS VoiceOver reads it
                reliably; without the role, VO can fall back to
                generic-span behavior and skip the label. */}
            {film.liked ? (
              <span
                role="img"
                aria-label="Liked"
                title="Liked"
                className="star-rating-fill"
                style={{
                  position: "absolute",
                  top: 8,
                  right: 8,
                  fontSize: 16,
                  // Color from .star-rating-fill — green-800 light,
                  // green-400 dark. The class beats the
                  // [data-subbrand="film"] anchor cascade (which
                  // would otherwise tint the heart orange to match
                  // the cluster link color), so the heart stays on
                  // the editorial green. "Liked" is sub-brand-
                  // agnostic identity — the heart should read the
                  // same on the card and the detail page.
                  filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.4))",
                }}
              >
                ♥
              </span>
            ) : null}
            {/* Multi-review badge — bottom-left corner. role="img"
                + aria-label resolves the a11y/growth conflict: AT
                hears "{N} reviews" inline with the card link's
                accessible name (informational, what growth wanted)
                instead of the literal Unicode glyph "clockwise
                open circle arrow" that some screen readers verbalize
                (what a11y wanted to suppress). Visual users still
                see "↻ {N}". */}
            {reviewCount > 1 ? (
              <span
                role="img"
                aria-label={`${reviewCount} reviews`}
                style={{
                  position: "absolute",
                  bottom: 8,
                  left: 8,
                  fontFamily: "var(--font-mono)",
                  fontSize: 10,
                  letterSpacing: "0.06em",
                  // Intentional fixed-dark scrim (NOT a theme token): the badge
                  // sits on the poster artwork, so it must stay dark behind the
                  // white count in both themes to keep contrast over any poster.
                  background: "rgba(0,0,0,0.65)",
                  color: "#fff",
                  padding: "3px 6px",
                  borderRadius: 3,
                }}
              >
                ↻ {reviewCount}
              </span>
            ) : null}
          </div>

          {/* Title + year */}
          <Stack gap="100">
            <Headline
              level={3}
              className="line-clamp-2"
              style={{
                fontSize: "var(--p-md-font-size)",
                lineHeight: "var(--p-md-line-height)",
                minHeight: "calc(2 * var(--p-md-line-height))",
              }}
            >
              {film.title}
            </Headline>
            <Kicker>
              {film.releaseYear}
              {film.tmdb?.director ? ` · dir. ${film.tmdb.director}` : ""}
            </Kicker>
          </Stack>

          {/* Rating + dateline */}
          <Stack gap="100">
            {/* cardRating comes from AppliedFilm — when a per-review
                filter is active it's the qualifying review's rating,
                otherwise it's film.primaryRating (most recent). The
                card and the grid position always agree on which
                review they're representing. */}
            {applied.cardRating !== null ? (
              <StarRating rating={applied.cardRating} size={14} />
            ) : null}
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 11,
                color: "var(--text-caption)",
                letterSpacing: "0.04em",
              }}
            >
              {datelineLabel} {formatWatchedDate(datelineDate)}
            </span>
          </Stack>
        </Stack>
      </NextLink>
      </TrackOnClick>
    </article>
  );
}
