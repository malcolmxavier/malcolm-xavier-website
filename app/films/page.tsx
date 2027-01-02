// ─────────────────────────────────────────────────────────────────
// /films — editorial landing (cluster front).
//
// Phase 1 of the film/TV editorial-cluster initiative: /films is no
// longer the review grid (that moved to /films/reviews). This is the
// point-of-interest landing — a taste statement, what's on rotation
// now, the hand-picked canon, and the curated lists — with the corpus
// one click away via the in-hero CTA + the sticky ClusterRail.
//
// Server component: reads the snapshot via getFilms / getFilmFavorites
// / getFilmLists. No searchParams, so this prerenders static.
//
// Copy (Display / Lede / section intros) ships as working placeholders
// for Malcolm to refine in his voice.
// ─────────────────────────────────────────────────────────────────

import type { Metadata } from "next";
import { Container } from "@/components/layout/Container";
import { Section } from "@/components/layout/Section";
import { Stack } from "@/components/layout/Stack";
import { Grid } from "@/components/layout/Grid";
import { Display } from "@/components/typography/Display";
import { Kicker } from "@/components/typography/Kicker";
import { Lede } from "@/components/typography/Lede";
import { HeroNote } from "@/components/typography/HeroNote";
import { Headline } from "@/components/typography/Headline";
import { ClusterRail } from "@/components/chrome/ClusterRail";
import {
  SectionIndex,
  type SectionIndexItem,
} from "@/components/feeds/SectionIndex";
import { PosterTile } from "@/components/feeds/PosterTile";
import { FeaturedPick } from "@/components/feeds/FeaturedPick";
import { ListCard } from "@/components/feeds/ListCard";
import { CollectionCard } from "@/components/feeds/CollectionCard";
import { SITE_URL, twitterAttribution } from "@/lib/site-config";
import {
  getFilms,
  getFilmFavorites,
  getFilmLists,
  getFilmByLetterboxdSlug,
  filmListCoverPosters,
} from "@/lib/feeds/letterboxd";
import {
  countFilmsFirstWatchedInYear,
  countRewatchesInYear,
  firstWatchRatingDistribution,
} from "@/lib/feeds/letterboxd-utils";
import { currentLocalYear } from "@/lib/feeds/current-year";
import { orderForTeaser } from "@/lib/feeds/list-taxonomy";
import { Link } from "@/components/primitives/Link";
import { ShareBar } from "@/components/share/ShareBar";
import { TrackOnClick } from "@/components/analytics/TrackOnClick";
import { ANALYTICS_EVENTS } from "@/lib/analytics";
import { ELSEWHERE } from "@/lib/elsewhere";
import { getFilmFeaturedPick } from "@/lib/feeds/featured-pick";
import { getFilmsWithEnrichment } from "@/lib/feeds/review-corpus";
import { StatsBand } from "./StatsBand";
import { getCollectionDetails } from "@/lib/feeds/enrichment";
import {
  indexableFilmCollections,
  filmsInFilmFamily,
  filmCollectionMemberSort,
} from "@/lib/feeds/facet-index";
import { slugifyEntity } from "@/lib/feeds/slug";
import type { Film } from "@/lib/feeds/letterboxd";

// How many recent watches to surface in the "Now" module — one clean
// 5-up row on desktop (matches the denser poster grid below).
const NOW_COUNT = 5;

// Letterboxd follow URL for the hero note's closing CTA — pulled from the
// ELSEWHERE registry so it stays in sync with the Footer and Contact
// page, with the canonical profile as a fallback so the CTA never breaks.
const LETTERBOXD_PROFILE_URL =
  ELSEWHERE.find((e) => e.label === "Letterboxd")?.href ??
  "https://letterboxd.com/malxavi/";

// Prerendered static, then regenerated at most once an hour (ISR). The
// page reads no request data, so without this it would be frozen at
// build time, and "{n} in {year}" would keep naming last year until the
// next deploy. An hour is the same horizon the film detail pages use,
// and it means the year flips within about an hour of Pacific midnight
// while the page stays a cached static file for every visitor.
export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Films",
  description:
    "Film as taste, not a catalogue—what Malcolm Xavier is watching now, the all-time favorites, the ranked and themed lists, and the full reviewed corpus.",
  alternates: { canonical: "/films" },
  openGraph: {
    title: "Films—Malcolm Xavier",
    description:
      "What I’m watching now, my all-time favorites, my ranked lists, and every review.",
    url: "/films",
    type: "website",
    images: ["/opengraph-image"],
  },
  twitter: {
    card: "summary_large_image",
    ...twitterAttribution,
    title: "Films—Malcolm Xavier",
    description:
      "What I’m watching now, my all-time favorites, my ranked lists, and every review.",
    images: ["/opengraph-image"],
  },
};

/** Canonical on-site detail href for a corpus film. */
function filmDetailHref(film: Film): string {
  return `/films/${film.letterboxdSlug}-${film.releaseYear}`;
}

/** Resolve up to three corpus poster URLs for a collection's cover
 *  montage — the family's member films in the hub's canonical order
 *  (release year, then title), so the montage leads with the same titles
 *  the leaf route opens with. Reads the enriched corpus, since family
 *  membership rides the enrichment delta. */
function collectionCoverPosters(films: Film[], key: string): string[] {
  return filmsInFilmFamily(films, key)
    .sort(filmCollectionMemberSort)
    .map((film) => film.posterUrl)
    .filter((url): url is string => Boolean(url))
    .slice(0, 3);
}

export default function FilmsLandingPage() {
  const { films, summary } = getFilms();
  const favorites = getFilmFavorites();
  const lists = getFilmLists();
  const recent = films.slice(0, NOW_COUNT);
  const featured = getFilmFeaturedPick();

  // Films NEW to Malcolm this calendar year—for the StatsBand's lead
  // line. Uses the same helper as the /films/stats “new this year” tile,
  // so the two numbers can never disagree: a film counts in the year of
  // its earliest first watch, and a rewatch never pulls an old film into
  // this year. Derived at request time (not from summary's
  // snapshot-frozen count) so the "{n} in {year}" figure tracks the
  // calendar rather than the last snapshot refresh. The year is the
  // owner's year in Los Angeles, not UTC's (see current-year.ts), and
  // the page revalidates hourly (below) so it flips within about an hour
  // of Pacific midnight instead of waiting for the next deploy.
  const currentYear = currentLocalYear();
  const currentYearCount = countFilmsFirstWatchedInYear(films, currentYear);
  // The year's rewatch reviews, named beside the new count, and the
  // first-watch rating bars. Both helpers are the ones the grids they
  // link to are built on, so each number equals the cards it lands on.
  const currentYearRewatches = countRewatchesInYear(films, currentYear);
  const firstWatchRatings = firstWatchRatingDistribution(films);
  // Routable franchise collections — drives the "Collections" landing teaser
  // and its link to the core /films/collections page. Reads the enriched
  // corpus (collection membership lives in the enrichment fixture).
  const { films: enrichedFilms } = getFilmsWithEnrichment();
  const collections = indexableFilmCollections(
    enrichedFilms,
    getCollectionDetails(),
    currentYear,
  );
  // Teaser cards for the landing — the biggest families first (the list
  // arrives sorted count desc), capped at three so the module entices
  // without reproducing the full hub.
  const collectionTeasers = collections.slice(0, 3);

  // Which optional modules render this request. Computed ONCE and used for
  // both the section guards below AND the "On this page" index, so the
  // wayfinding strip can never list a section that isn't on the page (or
  // omit one that is). The StatsBand is unconditional, so it's always in
  // the index.
  const hasFeatured = Boolean(featured);
  const hasNow = recent.length > 0;
  const hasCollections = collections.length > 0;
  const hasFavorites = favorites.length > 0;
  const hasLists = lists.length > 0;
  const sectionIndexItems: SectionIndexItem[] = [
    hasFeatured ? { id: "featured", label: "Featured" } : null,
    { id: "numbers", label: "Stats at a glance" },
    hasNow ? { id: "now", label: "Latest Watches" } : null,
    hasCollections ? { id: "collections", label: "Collections" } : null,
    hasFavorites ? { id: "favorites", label: "Favorites" } : null,
    hasLists ? { id: "lists", label: "Lists" } : null,
  ].filter((item): item is SectionIndexItem => item !== null);

  // Page-level JSON-LD. The landing is now a first-class editorial page
  // (not just a grid precursor), so it carries its own CollectionPage —
  // mirroring /films/reviews, which already had one. When a featured
  // pick is set, its hand-written take is emitted as a schema.org Review
  // in the SAME @graph: legitimate critic-reviews-a-creative-work markup
  // (itemReviewed is a third-party Movie, not a self-review), with a
  // real rating and NO faked aggregateRating.
  const pageUrl = `${SITE_URL}/films`;
  const person = {
    "@type": "Person",
    name: "Malcolm Xavier",
    "@id": `${SITE_URL}/#person`,
  };
  const landingJsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name: "Films",
        description:
          "Film as taste, not a catalogue—what Malcolm Xavier is watching now, the all-time favorites, the curated lists, and a standing recommendation.",
        url: pageUrl,
        inLanguage: "en-US",
        author: person,
      },
      ...(featured
        ? [
            {
              "@type": "Review",
              name: `Currently recommending: ${featured.title}`,
              url: `${SITE_URL}${featured.href}`,
              author: person,
              reviewBody: featured.take,
              itemReviewed: {
                "@type": featured.kind,
                name: featured.title,
                ...(featured.posterUrl ? { image: featured.posterUrl } : {}),
              },
              ...(featured.rating !== null
                ? {
                    reviewRating: {
                      "@type": "Rating",
                      ratingValue: featured.rating,
                      bestRating: 5,
                      worstRating: 0.5,
                    },
                  }
                : {}),
            },
          ]
        : []),
    ],
  };

  return (
    <div data-subbrand="film">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(landingJsonLd) }}
      />
      {/* ─── Hero ─────────────────────────────────────────────── */}
      <Container>
        <Section padding="lg">
          <Stack gap="500">
            {/* Masthead row: the cluster eyebrow on the left, the "On this
                page" jump strip right-aligned opposite it. Wraps (strip
                drops below the eyebrow) when there's no room on one line. */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
                flexWrap: "wrap",
                gap: "var(--scale-200) var(--scale-600)", // 8px 24px
              }}
            >
              <Kicker accent>Films</Kicker>
              <SectionIndex
                items={sectionIndexItems}
                subbrand="film"
                label="Films sections on this page"
              />
            </div>
            <Display>A catalogue of taste.</Display>
            {/* Full-width lede (the 60ch cap is dropped) so the blurb
                reads in ~2 lines and the modules below sit higher on the
                initial viewport. The scene-setter stays headline-weight;
                the "what to do here" line drops below the rail as a quiet
                HeroNote. */}
            <Lede wide>
              I watch north of 300 new-to-me films a year—dramas, thrillers, documentaries, and
              everything in between—and write up nearly all of them.
            </Lede>
            {/* Cluster sub-nav, inline in the hero. Overview is the
                current page; Reviews links to the corpus — the on-site
                action that replaces the old standalone "Browse all
                reviews" link. (The Letterboxd follow link lives on the
                Reviews page now, not here — the landing keeps recruiters
                on-site.) */}
            <ClusterRail
              base="/films"
              active="overview"
              subbrand="film"
              label="Films sections"
              className="mt-2"
            />
            {/* The follow CTA closes the note here on the landing page —
                the cluster's top-level surface — rather than on /reviews.
                ↗ marks it external per the CTA-arrow convention. */}
            <HeroNote
              action={
                <TrackOnClick
                  event={ANALYTICS_EVENTS.LETTERBOXD_CLICK}
                  eventData={{ kind: "profile-follow", surface: "films-overview-hero" }}
                >
                  <Link href={LETTERBOXD_PROFILE_URL}>
                    Follow along on Letterboxd ↗
                  </Link>
                </TrackOnClick>
              }
            >
              Explore this page for a quick overview of what I’ve watched recently, my
              recommended picks, and my favorites—click through to search through all
              my reviews or explore the data behind my taste.
            </HeroNote>
            {/* Share the films landing. Personal emphasis — this is a
                cultural surface, not recruiter-facing. */}
            <ShareBar
              path="/films"
              title="Films by Malcolm Xavier"
              emphasis="personal"
              surface="films-landing"
              campaign="films-landing"
              label="Share"
            />
          </Stack>
        </Section>
      </Container>

      <Container>
        {/* ─── Featured pick ──────────────────────────────────── */}
        {/* The one editorial, hand-curated module — leads the modules so
            it's the payoff to the hero's taste thesis before any
            feed-derived content. A bordered divider sets it off from the
            hero so the note's closing follow-CTA reads as the end of the
            lede, not the top of this section. Hidden entirely when no
            pick is set / resolvable. */}
        {featured ? (
          <Section id="featured" className="scroll-mt-28" padding="md" bordered>
            <FeaturedPick pick={featured} />
          </Section>
        ) : null}

        {/* ─── By the numbers ─────────────────────────────────── */}
        {/* Lifetime stats, relocated here from the old listing-hero
            panel. Always carries a bordered divider: it follows either
            the featured pick or (when no pick is set) the hero itself,
            and both cases want it set off rather than sitting tight. */}
        <Section id="numbers" className="scroll-mt-28" padding="md" bordered>
          <StatsBand
            summary={summary}
            firstWatchRatingDistribution={firstWatchRatings}
            currentYearCount={currentYearCount}
            currentYearRewatches={currentYearRewatches}
            currentYear={currentYear}
          />
        </Section>

        {/* ─── Now ────────────────────────────────────────────── */}
        {/* The StatsBand always precedes Now, so Now is never the first
            module — a bordered divider separates the two (it no longer
            needs the paddingTop:0 first-module treatment). */}
        {hasNow ? (
          <Section id="now" className="scroll-mt-28" padding="md" bordered>
            <Stack gap="400">
              <Kicker accent>Latest Watches</Kicker>
              <Grid cols={5} gap="500">
                {recent.map((film) => (
                  <PosterTile
                    key={film.id}
                    href={filmDetailHref(film)}
                    posterUrl={film.posterUrl}
                    title={film.title}
                    subtitle={String(film.releaseYear)}
                    rating={film.primaryRating}
                  />
                ))}
              </Grid>
            </Stack>
          </Section>
        ) : null}

        {/* ─── Collections ────────────────────────────────────── */}
        {/* Franchise families (John Wick, Alien, Mission: Impossible, …) —
            a link into the core /films/collections page. */}
        {hasCollections ? (
          <Section
            id="collections"
            className="scroll-mt-28"
            padding="md"
            bordered
          >
            <Stack gap="400">
              <Kicker accent>Collections</Kicker>
              <Lede>
                Check out my thoughts on your favorite franchises and sagas. Sorry to report
                I haven’t watched Star Wars… yet…
              </Lede>
              {/* Teaser cards: the biggest franchise families, each
                  deep-linking straight to its leaf collection route (not
                  the hub), so the click lands one step closer to the
                  reviews. Slug matches the leaf route's
                  generateStaticParams (slugifyEntity of the family name). */}
              <Grid cols={3} gap="600">
                {collectionTeasers.map((collection) => (
                  <CollectionCard
                    key={collection.key}
                    href={`/films/collections/${slugifyEntity(collection.name)}`}
                    title={collection.name}
                    count={collection.count}
                    unit="film"
                    coverPosterUrls={collectionCoverPosters(
                      enrichedFilms,
                      collection.key,
                    )}
                  />
                ))}
              </Grid>
              <p style={{ margin: 0 }}>
                <Link href="/films/collections">Explore collections →</Link>
              </p>
            </Stack>
          </Section>
        ) : null}

        {/* ─── Favorites ──────────────────────────────────────── */}
        {hasFavorites ? (
          <Section id="favorites" className="scroll-mt-28" padding="md" bordered>
            <Stack gap="400">
              <Kicker accent>Favorites</Kicker>
              <Headline level={2}>My Top 4</Headline>
              {/* 4-up: Letterboxd caps favorites at four ("Top 4"), so a
                  4-column grid fills exactly with no empty trailing slot. */}
              <Grid cols={4} gap="500">
                {favorites.map((fav) => {
                  // In-corpus favorites link to their on-site review;
                  // out-of-corpus favorites (no review yet) render
                  // display-only — the landing no longer leaks to
                  // Letterboxd (those links live on the Reviews page).
                  const corpusFilm = getFilmByLetterboxdSlug(fav.slug);
                  return (
                    <PosterTile
                      key={fav.slug}
                      href={corpusFilm ? filmDetailHref(corpusFilm) : undefined}
                      posterUrl={fav.posterUrl}
                      title={fav.title}
                      subtitle={
                        fav.releaseYear ? String(fav.releaseYear) : undefined
                      }
                    />
                  );
                })}
              </Grid>
            </Stack>
          </Section>
        ) : null}

        {/* ─── Lists ──────────────────────────────────────────── */}
        {/* Teaser only — the full year × scope × method matrix lives on
            the /films/lists hub. Show the top few (featured + newest
            editorialized cuts via the shared taxonomy order). */}
        {hasLists ? (
          <Section id="lists" className="scroll-mt-28" padding="md" bordered>
            <Stack gap="400">
              <Kicker accent>Lists</Kicker>
              <Grid cols={3} gap="600">
                {orderForTeaser(lists, (l) => l.title)
                  .slice(0, 3)
                  .map((list) => (
                    <ListCard
                      key={list.slug}
                      href={`/films/lists/${list.slug}`}
                      title={list.title}
                      count={list.filmSlugs.length}
                      description={list.description}
                      coverPosterUrls={filmListCoverPosters(list)}
                    />
                  ))}
              </Grid>
              <p style={{ margin: 0 }}>
                <Link href="/films/lists">Explore lists →</Link>
              </p>
            </Stack>
          </Section>
        ) : null}
      </Container>
    </div>
  );
}
