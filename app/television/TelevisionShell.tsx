// ─────────────────────────────────────────────────────────────────
// TelevisionShell — client wrapper for the /television grid + filter UI.
//
// Mirrors FilmsShell's architecture: filter sidebar on md+ (sticky),
// fly-in drawer on <md, chip rail above grid for active filters,
// pagination preserved across filter changes. Filter state lives in
// URL params — every control change calls router.replace, which
// re-runs page.tsx, which runs applyCompletedCardFilters and passes
// a new card slice down.
//
// URL params owned here:
//   ?rating=4,4.5,5     — per-review rating multiselect
//   ?genre=Drama,Comedy — per-show genre multiselect
//   ?watchedYear=2026,2024  per-review watched-year multi-select (CSV)
//   ?sort=...           — sort dimension (omitted = default)
//   ?page=N             — current page (reset to 1 on any filter change)
//
// Phase 1 scope: parity with /films minus the rolling 12-month
// window + mode-switch toast (those compose two mutually-exclusive
// modes and the TV cluster doesn't need that complexity until the
// "Past 12 months" affordance lands). Adding them later is a
// straightforward port from FilmsShell.
// ─────────────────────────────────────────────────────────────────

"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { track } from "@vercel/analytics";
import { Stack } from "@/components/layout/Stack";
import { Headline } from "@/components/typography/Headline";
import { Kicker } from "@/components/typography/Kicker";
import { InfoToast } from "@/components/primitives/InfoToast";
import { Pagination } from "@/components/primitives/Pagination";
import { SegmentedButton } from "@/components/primitives/SegmentedButton";
import { ANALYTICS_EVENTS } from "@/lib/analytics";
import type {
  CompletedCard,
  ShowFilters,
  ShowSort,
} from "@/lib/feeds/serializd-utils";
import { slugifyEntity, type FacetGroup } from "@/lib/feeds/slug";
import { ClusterGridNav } from "@/components/feeds/ClusterGridNav";
import { useScrollRestoration } from "@/components/feeds/useScrollRestoration";
import { ShowCard } from "./ShowCard";
// Shared filter primitives (extracted from the verbatim copies that used
// to live in both shells). The local Chip/FilterRow/DismissableChip
// wrappers below bind this cluster's chip class + id prefix so the many
// call sites stay unchanged. SearchInput + deslugify carry no
// cluster-specific prop, so they're used directly.
import { Chip as SharedChip, type ChipProps } from "@/components/filters/Chip";
import {
  DismissableChip as SharedDismissableChip,
  type DismissableChipProps,
} from "@/components/filters/DismissableChip";
import {
  FilterRow as SharedFilterRow,
  type FilterRowProps,
} from "@/components/filters/FilterRow";
import { deslugify } from "@/components/filters/deslugify";
import { FacetAccordion } from "@/components/filters/FacetAccordion";
import { SearchOmnibox } from "@/components/filters/SearchOmnibox";
import { SelectField } from "@/components/filters/SelectField";
import type { Suggestion } from "@/components/filters/omnibox-types";
import { suggestScopeParams } from "@/components/filters/suggest-scope";
import { ReviewLensStrip } from "@/components/filters/ReviewLensStrip";
import {
  TV_REVIEW_NOUN,
  resultCountAnnouncement,
  resultCountLabel,
} from "@/components/filters/result-count";
import { REVIEW_GRID_CLASS } from "@/components/feeds/review-grid";
import { reviewLenses, type ReviewLens } from "@/lib/feeds/review-lenses";
import { currentLocalYear } from "@/lib/feeds/current-year";

const RATING_VALUES = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5] as const;

// Most-recently-watched (default) → year/rating/name dimensions.
// Past tense throughout so vocabulary matches the filter chips
// ("Watched", "Rated"). Mirrors /films's SORT_OPTIONS posture.
const SORT_OPTIONS: { value: ShowSort; label: string }[] = [
  { value: "latest-activity-desc", label: "Most recently watched" },
  { value: "latest-activity-asc", label: "Earliest watched" },
  { value: "rating-desc", label: "Highest rated" },
  { value: "rating-asc", label: "Lowest rated" },
  { value: "premiere-year-desc", label: "Newest premiered" },
  { value: "premiere-year-asc", label: "Oldest premiered" },
  { value: "show-name-asc", label: "A → Z" },
];

const DRAWER_ID = "television-filter-drawer";

type Props = {
  cards: CompletedCard[];
  totalPages: number;
  currentPage: number;
  totalResults: number;
  filters: ShowFilters;
  sort: ShowSort;
  /** Genres in the snapshot as [name, count] tuples, alphabetical. The
   *  chip shows the name only; counts ride along for rail curation +
   *  omnibox search, not for display. */
  availableGenres: [string, number][];
  /** Canonical primary networks as [name, count] tuples, alphabetical
   *  (floored to the rail via curatedTvRailNetworks). */
  availableNetworks: [string, number][];
  /** TMDB series types as [name, count] tuples, alphabetical. */
  availableTypes: [string, number][];
  /** Watched years in the snapshot, sorted desc. */
  availableWatchedYears: number[];
  /** Wave B low-cardinality facet groups (language, country, network
   *  group, decade) — labelled chip rails whose values are entity slugs.
   *  Same vocabulary the stats tiles deep-link with. */
  entityFacets: FacetGroup[];
  /** Genre pinned by the route (when mounted from /television/
   *  genre/<slug>). Drives query-string seeding so multi-filter
   *  combos retarget back to /television. */
  routeGenre?: string;
  /** Wave B facet route pin (network/type are name-based; creator, actor,
   *  language, country, decade are slug-based) — seeded into the query on
   *  every nav so the facet survives the hand-off to /television/reviews.
   *  network and type carry canonical names as their value; the rest carry
   *  slugs. (TV has no param-less facet, unlike film's director.) */
  routePin?: { param: string; value: string };
  /** slug → canonical name for the route's pinned facet (actor, creator),
   *  so its active chip shows the real name even off the sidebar rails. */
  entityNameHints?: Record<string, string>;
  /**
   * Source listing URL (relative, including any active query
   * params) — passed down to each ShowCard so the detail page
   * can compute filter-aware adjacent-show neighbors. Computed
   * by the parent page from its own URL state. When undefined,
   * detail pages fall back to latestActivityDate ordering.
   */
  originHref?: string;
  /**
   * In-progress show count. Surfaces as a parenthetical on the
   * "Watching" tab of the All/Watching toggle so the user can
   * tell at a glance how much is on the other view. Falsy /
   * zero hides the count.
   */
  watchingCount: number;
  /**
   * Pre-filter completed-card count for the "All" tab parity
   * count — i.e. allCards.length at the page level before
   * applyCompletedCardFilters runs. Same posture as watchingCount
   * (hidden when zero).
   */
  allCount: number;
  /** Whether the cluster has published lists — drives the grid-nav's
   *  Lists tab (the TV nav renders on every listing route, so all three
   *  shell mounts pass this). */
  showLists?: boolean;
  /** Optional node rendered as the first row INSIDE the sticky grid-header
   *  band, above the nav/chips — so it pins with them. The TV reviews page
   *  passes its "catalog" stat-bar (Seasons · Shows · Episodes) here. */
  gridHeaderLead?: ReactNode;
};

export function TelevisionShell({
  cards,
  totalPages,
  currentPage,
  totalResults,
  allCount,
  showLists,
  gridHeaderLead,
  filters,
  sort,
  availableGenres,
  availableNetworks,
  availableTypes,
  availableWatchedYears,
  entityFacets,
  routeGenre,
  routePin,
  entityNameHints,
  originHref,
  watchingCount,
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Restore the exact scroll position when returning from a detail page
  // (the back-link push doesn't get native scroll restoration).
  useScrollRestoration();

  // slug → canonical name for facets picked via the omnibox this session,
  // so the active-filter chip shows the real name after router.replace
  // re-renders from the URL slug (see FilmsShell for the full rationale).
  const [pickerHints, setPickerHints] = useState<Record<string, string>>({});

  const [drawerOpen, setDrawerOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Transient toast for the watched-date mode-switch — set on
  // destructive transitions between rolling-window and discrete-
  // year modes (the two are mutually exclusive per the
  // discriminated-union shape of WatchedDateFilter). aria-live
  // lets SR users hear the announcement; the auto-clear timer
  // mirrors /films's 4s window. Closes the parallel of
  // films-watched-mode-switch-silent-destruction.
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 4000);
    return () => clearTimeout(t);
  }, [toastMessage]);

  // Drawer-open side effects — focus management, scroll lock,
  // Esc dismissal, inert on the global <nav>, and a Tab focus-
  // trap that keeps keyboard focus cycling inside the drawer.
  // role="dialog" aria-modal="true" hints to AT users that the
  // dialog is modal but doesn't actually trap keyboard focus —
  // that's the JS responsibility below. The existing
  // inert={drawerOpen} on the desktop layout wrapper covers the
  // filter sidebar / grid subtree, and the navEl.setAttribute
  // covers the global Nav, but the listing hero / catalog Kicker
  // siblings of TelevisionShell stay
  // focusable — without the Tab trap, Tab from the last drawer
  // focusable (the "Show results" button) escapes there.
  // Cleanup restores tab order. Same convention applied to
  // FilmsShell so the two clusters' drawers behave identically
  // for keyboard + AT users.
  useEffect(() => {
    if (!drawerOpen) return;
    closeButtonRef.current?.focus();
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const navEl = document.querySelector("nav");
    navEl?.setAttribute("inert", "");
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setDrawerOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (e.key !== "Tab") return;
      const dialog = document.getElementById(DRAWER_ID);
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        // Shift+Tab from first focusable (or focus already
        // outside the dialog) → cycle to last.
        if (active === first || !dialog.contains(active as Node)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        // Tab from last focusable (or focus already outside)
        // → cycle to first.
        if (active === last || !dialog.contains(active as Node)) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = originalOverflow;
      navEl?.removeAttribute("inert");
    };
  }, [drawerOpen]);

  // String-form memo dep so a fresh ReadonlyURLSearchParams reference
  // doesn't bust the memo when the URL hasn't changed. Same trick as
  // FilmsShell.
  const searchParamsString = searchParams.toString();
  const preserveParams = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of searchParams.entries()) {
      if (k === "page" || k === "ref" || k === "from") continue;
      out[k] = v;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParamsString]);

  function navigate(updates: Record<string, string | undefined>) {
    const params = new URLSearchParams(searchParams.toString());
    if (routeGenre && !params.has("genre")) {
      params.set("genre", routeGenre);
    }
    // Carry a Wave B facet route's pin forward (see routePin prop docs).
    if (routePin && !params.has(routePin.param)) {
      params.set(routePin.param, routePin.value);
    }
    for (const [k, v] of Object.entries(updates)) {
      if (v === undefined || v === "") {
        params.delete(k);
      } else {
        params.set(k, v);
      }
    }
    const onlyPage = Object.keys(updates).every((k) => k === "page");
    if (!onlyPage) params.delete("page");
    // Fire SHOW_FILTER_APPLIED for non-page navigations so the
    // dashboard reports which filter dimensions earn their UI
    // real-estate. dimension is derived from the keys touched —
    // mirrors FilmsShell's pickFilterDimension shape (with
    // cardKind added since TV has the Show/Season segmented
    // control Films doesn't). Page-only navigations don't fire
    // (pagination clicks are not filter changes; they get their
    // own event when PAGINATION_CLICK lands at the primitive).
    if (!onlyPage) {
      const dimension = pickFilterDimension(Object.keys(updates));
      if (dimension) {
        track(ANALYTICS_EVENTS.SHOW_FILTER_APPLIED, { dimension });
      }
    }
    // Multi-filter combos from a genre route land on the corpus grid
    // at /television/reviews (the cluster root /television is now the
    // editorial landing). The non-genre branch uses pathname, already
    // /television/reviews when mounted there.
    const targetBase =
      routeGenre || routePin ? "/television/reviews" : pathname;
    const qs = params.toString();
    router.replace(qs ? `${targetBase}?${qs}` : targetBase, {
      scroll: false,
    });
  }

  function toggleRating(rating: number) {
    const current = filters.ratings ?? [];
    const next = current.includes(rating)
      ? current.filter((r) => r !== rating)
      : [...current, rating].sort((a, b) => a - b);
    navigate({ rating: next.length > 0 ? next.join(",") : undefined });
  }

  function toggleGenre(genre: string) {
    const current = filters.genres ?? [];
    const next = current.includes(genre)
      ? current.filter((g) => g !== genre)
      : [...current, genre];
    navigate({ genre: next.length > 0 ? next.join(",") : undefined });
  }

  function toggleNetwork(network: string) {
    const current = filters.networks ?? [];
    const next = current.includes(network)
      ? current.filter((n) => n !== network)
      : [...current, network];
    navigate({ network: next.length > 0 ? next.join(",") : undefined });
  }

  function toggleType(type: string) {
    const current = filters.types ?? [];
    const next = current.includes(type)
      ? current.filter((t) => t !== type)
      : [...current, type];
    navigate({ type: next.length > 0 ? next.join(",") : undefined });
  }

  // Generic toggle for every Wave B entity facet (language, country,
  // network group, decade). Chip value is an entity slug; `key` is the
  // ShowFilters array, `param` the URL param. OR within a facet.
  function toggleEntityFacet(param: string, key: string, slug: string) {
    const current =
      ((filters as Record<string, unknown>)[key] as string[] | undefined) ?? [];
    const next = current.includes(slug)
      ? current.filter((s) => s !== slug)
      : [...current, slug];
    navigate({ [param]: next.length > 0 ? next.join(",") : undefined });
  }

  function toggleWatchedYear(year: number) {
    // Mode-switch handling: when the user is currently in
    // rolling-window mode and clicks a year chip, the year click
    // is destructive (it clears the window). Set a transient
    // toast so the silent state loss surfaces, then switch
    // modes. Otherwise toggle the year in/out of the array.
    if (filters.watchedWindow !== undefined) {
      setToastMessage(
        "Specific year filters cannot be used with the relative past 12 months filter",
      );
      navigate({
        watchedYear: String(year),
        watchedWindow: undefined,
      });
      return;
    }
    const current = filters.watchedYears ?? [];
    const next = current.includes(year)
      ? current.filter((y) => y !== year)
      : [...current, year].sort((a, b) => b - a);
    navigate({
      watchedYear: next.length > 0 ? next.join(",") : undefined,
    });
  }

  function setWatched12Mo() {
    // Tapping past-12-months while specific years are selected
    // destroys the year set. Surface the destructive transition
    // before flipping modes.
    if (filters.watchedYears && filters.watchedYears.length > 0) {
      setToastMessage(
        "The relative past 12 months filter cannot be used with specific year filters",
      );
    }
    navigate({
      watchedYear: undefined,
      watchedWindow: "12mo",
    });
  }

  function clearWatchedDate() {
    navigate({
      watchedYear: undefined,
      watchedWindow: undefined,
    });
  }

  /**
   * Set the card-kind scope. "both" clears the filter so the URL
   * stays shareable without a redundant `?cardKind=both` param;
   * "show" / "season" narrow the grid to that level. The landing's
   * StatsBand chart has its own scope toggle, which is intentionally
   * NOT synced to this grid filter — the grid-vs-chart split is
   * preserved per the ShowFilters.cardKind comment in serializd-utils.
   */
  function setCardKind(value: "both" | "show" | "season") {
    navigate({ cardKind: value === "both" ? undefined : value });
  }

  function handleSortChange(value: ShowSort) {
    navigate({
      sort: value === "latest-activity-desc" ? undefined : value,
    });
  }

  // Free-text search (?q=). Value arrives already trimmed; "" clears the
  // param. navigate() handles empty→delete + page reset + analytics
  // ("search" dimension via pickFilterDimension). The legacy ?title= name
  // is always dropped on write, so an old link's search is replaced rather
  // than left behind as a second, hidden query.
  function handleQueryChange(value: string) {
    navigate({ q: value || undefined, title: undefined });
  }

  // "Search these results" from the omnibox: narrow the grid to shows whose
  // title, cast, creators, network, language, or country match the typed
  // words. It rides the ?q= param behind the "Search: “…”" chip, so every
  // other filter, the sort, and the lens stay.
  function handleSearchWithin(query: string) {
    handleQueryChange(query);
  }

  // The grid on screen, as the omnibox's suggestion request carries it:
  // the live filters (minus paging and sort) plus a genre or facet route's
  // pin, seeded exactly as navigate() seeds it. Suggestions drawn from this
  // set can never empty the grid when picked.
  const suggestScope = useMemo(() => {
    const p = new URLSearchParams(searchParamsString);
    if (routeGenre && !p.has("genre")) p.set("genre", routeGenre);
    if (routePin && !p.has(routePin.param)) p.set(routePin.param, routePin.value);
    return suggestScopeParams(p.toString());
  }, [searchParamsString, routeGenre, routePin]);

  // Route an omnibox selection: a Title jumps to its detail page; an
  // actor / creator slug facet is added to its filter array (add-only).
  function handleOmniboxSelect(s: Suggestion) {
    if (s.href) {
      router.push(s.href);
      return;
    }
    if (s.param && s.facetKey && s.value) {
      const current =
        ((filters as Record<string, unknown>)[s.facetKey] as
          | string[]
          | undefined) ?? [];
      if (!current.includes(s.value)) {
        toggleEntityFacet(s.param, s.facetKey, s.value);
      }
      setPickerHints((h) => ({ ...h, [s.value as string]: s.label }));
    }
  }

  function clearAll() {
    router.replace(pathname, { scroll: false });
  }

  const activeFilterCount = countActiveFilters(filters);
  const sortIsDefault = sort === "latest-activity-desc";
  const anyControlChangedFromDefault = activeFilterCount > 0 || !sortIsDefault;

  // Result count. The grid is "narrowed" when any filter, facet route, or
  // title search is active (a sort change alone reorders, it doesn't
  // narrow), or when fewer reviews show than the catalog holds for any
  // other reason. Narrowed, the header says "Showing 40 of 1,234
  // reviews"—the same unit as the "All (N)" tab, one card per show or
  // season review; otherwise it says nothing, because that tab already
  // gives the total.
  const narrowed = activeFilterCount > 0 || totalResults < allCount;
  const countLabel = resultCountLabel(totalResults, allCount, TV_REVIEW_NOUN);

  // Curated lenses ("Start here") — see FilmsShell for the model. A lens
  // is active when the URL's filter params exactly match its bundle;
  // re-tapping the active lens clears back to the default view.
  // "Best of {year}" goes inert when the owner's current year (Los
  // Angeles) has nothing logged yet—see FilmsShell.
  const reviewLensList = reviewLenses(
    "television",
    currentLocalYear(),
    availableWatchedYears,
  );
  const lensSignature = (params: Record<string, string>) =>
    Object.entries(params)
      .map(([k, v]) => `${k}=${v}`)
      .sort()
      .join("&");
  const currentLensSignature = (() => {
    const cur = new URLSearchParams(searchParams.toString());
    for (const k of ["page", "ref", "from"]) cur.delete(k);
    return [...cur.entries()]
      .map(([k, v]) => `${k}=${v}`)
      .sort()
      .join("&");
  })();
  const activeLensId =
    reviewLensList.find((l) => lensSignature(l.params) === currentLensSignature)
      ?.id ?? null;
  function applyLens(lens: ReviewLens) {
    // Belt and braces: the strip renders an unavailable lens as inert
    // text, so this should never be reached, but it must never navigate.
    if (!lens.available) return;
    if (activeLensId === lens.id) {
      router.replace(pathname, { scroll: false });
      return;
    }
    const p = new URLSearchParams(lens.params);
    router.replace(`${pathname}?${p.toString()}`, { scroll: false });
  }

  const sharedFilterContentProps = {
    filters,
    sort,
    availableGenres,
    availableNetworks,
    availableTypes,
    availableWatchedYears,
    entityFacets,
    anyControlChangedFromDefault,
    onToggleRating: toggleRating,
    onToggleGenre: toggleGenre,
    onToggleNetwork: toggleNetwork,
    onToggleType: toggleType,
    onToggleWatchedYear: toggleWatchedYear,
    onSetWatched12Mo: setWatched12Mo,
    onClearWatchedDate: clearWatchedDate,
    onToggleEntityFacet: toggleEntityFacet,
    onSortChange: handleSortChange,
    onOmniboxSelect: handleOmniboxSelect,
    onSearchWithin: handleSearchWithin,
    suggestScope,
    onSetCardKind: setCardKind,
    onClearAll: clearAll,
  };
  const sidebarFilterContent = (
    <FilterContent
      {...sharedFilterContentProps}
      showClearAll={false}
      // Desktop sidebar stays fully expanded (sticky, own scroll).
      collapsibleSecondary={false}
    />
  );
  const drawerFilterContent = (
    <FilterContent {...sharedFilterContentProps} collapsibleSecondary={true} />
  );

  return (
    <>
      {/* ─── Single result-count live region ─────────────────────
          One sr-only live region at the Shell root carries the
          announcement for AT, regardless of viewport. The two
          visible result-count surfaces below (mobile trigger row,
          sticky grid header on md+) duplicate the text for
          sighted users but no longer carry aria-live themselves
          — across a viewport-resize the prior pair could
          double-announce as both rendered briefly during the
          transition (SC 4.1.3 timing risk). */}
      <div role="status" aria-live="polite" className="sr-only">
        {resultCountAnnouncement(
          totalResults,
          allCount,
          narrowed,
          TV_REVIEW_NOUN,
        )}
      </div>

      {/* ─── Mobile trigger row (md:hidden) ─────────────────── */}
      <div
        className="flex items-center justify-between gap-4 md:hidden"
        style={{ marginBottom: 16 }}
      >
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-expanded={drawerOpen}
          aria-controls={DRAWER_ID}
          style={triggerButtonStyle}
          className="focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          Filters
          {activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
        </button>
        {/* Mobile home of the result count (the sticky header's copy
            is hidden below md). Same wording, same only-when-narrowed
            rule. */}
        {narrowed ? <span style={resultCountStyle}>{countLabel}</span> : null}
      </div>

      {/* ─── Mobile drawer ─────────────────────────────────── */}
      {drawerOpen ? (
        <div
          id={DRAWER_ID}
          role="dialog"
          aria-modal="true"
          aria-labelledby="television-filter-drawer-title"
          className="md:hidden"
          style={drawerOverlayStyle}
        >
          <header style={drawerHeaderStyle}>
            <h2 id="television-filter-drawer-title" style={drawerTitleStyle}>
              Filters
            </h2>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                triggerRef.current?.focus();
              }}
              aria-label="Close filters"
              style={drawerCloseButtonStyle}
              className="focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <span aria-hidden="true">✕</span>
            </button>
          </header>
          <div style={drawerBodyStyle}>{drawerFilterContent}</div>
          <div style={drawerFooterStyle}>
            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                triggerRef.current?.focus();
              }}
              style={drawerShowResultsButtonStyle}
              className="hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              Show {totalResults.toLocaleString()}{" "}
              {resultNoun(filters.cardKind, totalResults)}
            </button>
          </div>
        </div>
      ) : null}

      {/* ─── Desktop/tablet layout (md+) ─────────────────────── */}
      <div
        className="md:grid md:gap-8 md:grid-cols-[280px_1fr] lg:gap-10 lg:grid-cols-[320px_1fr]"
        inert={drawerOpen}
      >
        <aside
          aria-label="Filter and sort"
          className="hidden md:block"
          style={{
            position: "sticky",
            top: "5rem",
            maxHeight: "calc(100vh - 6rem)",
            overflowY: "auto",
            alignSelf: "start",
          }}
        >
          {sidebarFilterContent}
        </aside>

        <div>
          <Headline level={2} className="sr-only">
            Television reviews
          </Headline>
          {/* Sticky grid header (md+): wraps the nav, lens chips, and
              active-filter rail so all three pin below the site nav
              while results scroll under. id="grid" + scroll-margin-top
              is the anchor target the toggle's hrefs append (#grid) —
              moved to the wrapper so it's present even on facet routes.
              Mobile (< 768px): plain block flow, sticky suppressed. */}
          <div
            id="grid"
            className="reviews-grid-header"
            style={{ scrollMarginTop: "5rem" }}
          >
          {/* Catalog stat-bar (Seasons · Shows · Episodes) — pins as the
              top row of the band so the three-level counts stay in view. */}
          {gridHeaderLead ? (
            <div style={{ marginBottom: 16 }}>{gridHeaderLead}</div>
          ) : null}
          {/* All / Watching toggle — sits above the grid so the
              user can switch views without leaving the listing
              context. The "All" link inherits originHref so any
              active filters carry forward; "Watching" hops to
              the in-progress route. */}
          <div style={{ marginBottom: 16 }}>
            <ClusterGridNav
              cluster="television"
              active="all"
              watchingCount={watchingCount}
              allCount={allCount}
              showLists={showLists}
              allHref={originHref ?? "/television/reviews"}
              from={routeGenre ? "genre" : "listing"}
            />
          </div>
          {/* Curated lenses — main reviews page only (genre/facet routes
              are already a filtered view). */}
          {!routeGenre && !routePin ? (
            <div style={{ marginBottom: 16 }}>
              <ReviewLensStrip
                lenses={reviewLensList}
                activeId={activeLensId}
                onSelect={applyLens}
                chipClassName="show-filter-chip"
              />
            </div>
          ) : null}
          {/* Result count (md+). Sits directly above the chips that
              explain it, inside the sticky band, so it stays in view
              while the grid scrolls. Mobile shows it in the trigger
              row instead. */}
          {narrowed ? (
            <p
              className="hidden md:block"
              style={{ ...resultCountStyle, margin: "0 0 8px" }}
            >
              {countLabel}
            </p>
          ) : null}
          {anyControlChangedFromDefault || toastMessage ? (
            // marginBottom omitted: wrapper's padding-bottom:12px
            // handles the gap above the border-bottom divider.
            <div>
              <ActiveFilterChips
                filters={filters}
                sort={sort}
                entityFacets={entityFacets}
                onRemoveRating={toggleRating}
                onRemoveGenre={toggleGenre}
                onRemoveNetwork={toggleNetwork}
                onRemoveType={toggleType}
                onRemoveWatchedYear={toggleWatchedYear}
                onClearWatchedWindow={clearWatchedDate}
                onResetCardKind={() => setCardKind("both")}
                onRemoveQuery={() => handleQueryChange("")}
                onRemoveEntityFacet={toggleEntityFacet}
                onResetSort={() => handleSortChange("latest-activity-desc")}
                onClearAll={clearAll}
                entityNameHints={{ ...entityNameHints, ...pickerHints }}
              />
              {/* Inline mode-switch toast — sits below the chip
                  rail on md+ so a destructive transition stays
                  visible without shifting the grid. The mobile
                  variant is fixed-positioned inside InfoToast and
                  ignores this DOM placement. */}
              <InfoToast
                message={toastMessage}
                mobileBottomOffset={drawerOpen ? 96 : 24}
              />
            </div>
          ) : null}
          </div>
          {cards.length > 0 ? (
            <ul
              role="list"
              // Fixed 2/3/4/6 column ramp (never 5) so a full page of
              // 24 always ends on a complete row—see review-grid.ts.
              className={REVIEW_GRID_CLASS}
              style={{
                listStyle: "none",
                padding: 0,
                margin: 0,
              }}
            >
              {cards.map((card) => (
                <li key={`${card.show.id}#${card.review.id}`}>
                  <ShowCard card={card} originHref={originHref} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState onClearAll={clearAll} />
          )}
          <div style={{ marginTop: "var(--scale-700)" }}>
            <Pagination
              currentPage={currentPage}
              totalPages={totalPages}
              basePath={pathname}
              pageParam="page"
              preserveParams={preserveParams}
              ariaLabel="Television review pages"
              surface={
                routeGenre
                  ? "television-genre"
                  : routePin
                    ? "television-facet"
                    : "television"
              }
            />
          </div>
        </div>
      </div>
    </>
  );
}

// ─── Sub-components ───────────────────────────────────────────────

function FilterContent({
  filters,
  sort,
  availableGenres,
  availableNetworks,
  availableTypes,
  availableWatchedYears,
  entityFacets,
  anyControlChangedFromDefault,
  onToggleRating,
  onToggleGenre,
  onToggleNetwork,
  onToggleType,
  onToggleWatchedYear,
  onSetWatched12Mo,
  onClearWatchedDate,
  onToggleEntityFacet,
  onSortChange,
  onOmniboxSelect,
  onSearchWithin,
  suggestScope,
  onSetCardKind,
  onClearAll,
  showClearAll = true,
  collapsibleSecondary,
}: {
  filters: ShowFilters;
  sort: ShowSort;
  availableGenres: [string, number][];
  availableNetworks: [string, number][];
  availableTypes: [string, number][];
  availableWatchedYears: number[];
  entityFacets: FacetGroup[];
  anyControlChangedFromDefault: boolean;
  onToggleRating: (r: number) => void;
  onToggleGenre: (g: string) => void;
  onToggleNetwork: (n: string) => void;
  onToggleType: (t: string) => void;
  onToggleWatchedYear: (y: number) => void;
  /** Set the rolling 12-month window mode. Mutually exclusive
   *  with watchedYears — see the toggleWatchedYear /
   *  setWatched12Mo handlers in TelevisionShell. */
  onSetWatched12Mo: () => void;
  /** Clear both watchedYears and watchedWindow so the dimension
   *  reads as "all time." */
  onClearWatchedDate: () => void;
  onToggleEntityFacet: (param: string, key: string, slug: string) => void;
  onSortChange: (v: ShowSort) => void;
  /** Route an omnibox suggestion (title jump / actor or creator facet). */
  onOmniboxSelect: (s: Suggestion) => void;
  /** Narrow the grid to shows matching the omnibox query on any field (?q=). */
  onSearchWithin: (query: string) => void;
  /** The current grid, encoded for the omnibox's suggestion request (see
   *  suggestScopeParams), so it only suggests what is on screen. */
  suggestScope: string;
  /** Set the card-kind scope. "both" clears the filter; "show" /
   *  "season" narrows the grid. Three-state segmented control
   *  rather than two checkboxes so the mutually-exclusive nature
   *  of the scope is obvious from the UI. */
  onSetCardKind: (v: "both" | "show" | "season") => void;
  onClearAll: () => void;
  /** Hide inline "Clear all" button when the chip rail above the
   *  grid carries the bulk-clear affordance. */
  showClearAll?: boolean;
  /** When true (mobile drawer), the Wave-B facet rails collapse behind
   *  a "More filters" disclosure; false (desktop sidebar) renders them
   *  inline. */
  collapsibleSecondary: boolean;
}) {
  const cardKind = filters.cardKind ?? "both";
  return (
    <Stack gap="500">
      {/* Search leads the rail — one omnibox suggesting titles (jump to
          the review) and the high-cardinality facets (actor, creator →
          apply a filter) the rails don't surface. */}
      <SearchOmnibox
        endpoint="/television/reviews/facet-search"
        label="Search"
        placeholder="Titles, actors, creators, networks…"
        ariaLabel="Search television by title, actor, creator, or network"
        onSelect={onOmniboxSelect}
        onSearchWithin={onSearchWithin}
        scope={suggestScope}
      />

      <div>
        <Kicker>Sort</Kicker>
        <SelectField
          value={sort}
          onChange={(e) => {
            const match = SORT_OPTIONS.find((o) => o.value === e.target.value);
            if (match) onSortChange(match.value);
          }}
          aria-label="Sort television by"
          wrapStyle={{ marginTop: 8 }}
        >
          {SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </SelectField>
      </div>

      {/* Card-kind scope — segmented control. Default label "All"
          reads as the unfiltered state (matches surrounding "all
          reviews" vocabulary); "Shows" and "Seasons" narrow. The
          internal cardKind value stays "both" — only the user-
          facing label is "All", so existing shared URLs with
          ?cardKind=both still resolve. Same visual language as
          the landing StatsBand's mode toggle so the two read as
          siblings even though they're independent (grid scope vs.
          chart scope; see ShowFilters.cardKind comment in
          serializd-utils). */}
      <div role="group" aria-labelledby="tv-shell-card-scope-label">
        <Kicker id="tv-shell-card-scope-label">Scope</Kicker>
        <div
          style={{
            display: "flex",
            gap: 4,
            marginTop: 8,
            padding: 4,
            background: "var(--surface-default)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--border-radius-sm)",
          }}
        >
          <SegmentedButton
            active={cardKind === "both"}
            onClick={() => onSetCardKind("both")}
          >
            All
          </SegmentedButton>
          <SegmentedButton
            active={cardKind === "show"}
            onClick={() => onSetCardKind("show")}
          >
            Shows
          </SegmentedButton>
          <SegmentedButton
            active={cardKind === "season"}
            onClick={() => onSetCardKind("season")}
          >
            Seasons
          </SegmentedButton>
        </div>
      </div>

      <FilterRow label="Rating">
        {RATING_VALUES.map((r) => (
          <Chip
            key={r}
            isActive={(filters.ratings ?? []).includes(r)}
            onClick={() => onToggleRating(r)}
            ariaLabel={`Filter to ${r} star${r === 1 ? "" : "s"}`}
          >
            {r}★
          </Chip>
        ))}
      </FilterRow>

      <FilterRow label="Watched">
        {/* Singletons first — All time clears the dimension; Past
            12 months sets the rolling window. Either click clears
            the year multi-select; the toggleWatchedYear /
            setWatched12Mo handlers fire a toast on the
            destructive transition so the silent state loss is
            visible. */}
        <Chip
          isActive={
            (filters.watchedYears ?? []).length === 0 &&
            filters.watchedWindow === undefined
          }
          onClick={onClearWatchedDate}
          ariaLabel="All time"
        >
          All time
        </Chip>
        <Chip
          isActive={filters.watchedWindow === "12mo"}
          onClick={onSetWatched12Mo}
          ariaLabel="Filter watched-date to past 12 months"
        >
          Past 12 months
        </Chip>
        {availableWatchedYears.map((y) => (
          <Chip
            key={y}
            isActive={(filters.watchedYears ?? []).includes(y)}
            onClick={() => onToggleWatchedYear(y)}
            ariaLabel={`Filter watched-date to ${y}`}
          >
            {y}
          </Chip>
        ))}
      </FilterRow>

      {availableGenres.length > 0 ? (
        <FilterRow label="Genre">
          {availableGenres.map(([g]) => (
            <Chip
              key={g}
              isActive={(filters.genres ?? []).includes(g)}
              onClick={() => onToggleGenre(g)}
              ariaLabel={`Filter to ${g}`}
            >
              {g}
            </Chip>
          ))}
        </FilterRow>
      ) : null}

      {availableNetworks.length > 0 ? (
        <FilterRow label="Network">
          {availableNetworks.map(([n]) => (
            <Chip
              key={n}
              isActive={(filters.networks ?? []).includes(n)}
              onClick={() => onToggleNetwork(n)}
              ariaLabel={`Filter to ${n}`}
            >
              {n}
            </Chip>
          ))}
        </FilterRow>
      ) : null}

      {availableTypes.length > 0 ? (
        <FilterRow label="Type">
          {availableTypes.map(([t]) => (
            <Chip
              key={t}
              isActive={(filters.types ?? []).includes(t)}
              onClick={() => onToggleType(t)}
              ariaLabel={`Filter to ${t}`}
            >
              {t}
            </Chip>
          ))}
        </FilterRow>
      ) : null}

      {/* Wave B low-cardinality facets — one chip rail per group
          (language, country, network group, decade). Chip value is an
          entity slug; OR within a facet. Same vocabulary as the stats
          tiles, so a tile deep-link selects the same chip here. On mobile
          (collapsibleSecondary) they tuck behind a "More filters"
          disclosure; on desktop the accordion renders them inline. */}
      <FacetAccordion label="More filters" collapsible={collapsibleSecondary}>
        {entityFacets.map((fg) => {
          if (fg.options.length === 0) return null;
          const active =
            ((filters as Record<string, unknown>)[fg.key] as
              | string[]
              | undefined) ?? [];
          return (
            <FilterRow key={fg.param} label={fg.label}>
              {fg.options.map(([name]) => {
                const slug = slugifyEntity(name);
                return (
                  <Chip
                    key={slug}
                    isActive={active.includes(slug)}
                    onClick={() => onToggleEntityFacet(fg.param, fg.key, slug)}
                    ariaLabel={`Filter to ${name}`}
                  >
                    {name}
                  </Chip>
                );
              })}
            </FilterRow>
          );
        })}
      </FacetAccordion>

      {/* Drawer-only "Clear all" (the desktop sidebar leaves it to the
          chip rail above the grid). The result count used to sit here
          too; it now lives once, in the grid header and the mobile
          trigger row, so the drawer's "Show N reviews" button carries it. */}
      {showClearAll && anyControlChangedFromDefault ? (
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            paddingTop: 8,
            borderTop: "1px solid var(--border-default)",
          }}
        >
          <button
            type="button"
            onClick={onClearAll}
            style={clearAllButtonStyle}
            aria-label="Clear all filters and reset sort"
            className="focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            Clear all
          </button>
        </div>
      ) : null}
    </Stack>
  );
}

// Television cluster bindings for the shared filter leaves — inject the
// "television" id namespace and the show-filter-chip transition class so
// the call sites below stay unchanged.
function FilterRow(props: Omit<FilterRowProps, "idPrefix">) {
  return <SharedFilterRow {...props} idPrefix="television" />;
}

function Chip(props: Omit<ChipProps, "chipClassName">) {
  return <SharedChip {...props} chipClassName="show-filter-chip" />;
}

function ActiveFilterChips({
  filters,
  sort,
  entityFacets,
  onRemoveRating,
  onRemoveGenre,
  onRemoveNetwork,
  onRemoveType,
  onRemoveWatchedYear,
  onClearWatchedWindow,
  onResetCardKind,
  onRemoveQuery,
  onRemoveEntityFacet,
  onResetSort,
  onClearAll,
  entityNameHints,
}: {
  filters: ShowFilters;
  sort: ShowSort;
  entityFacets: FacetGroup[];
  onRemoveRating: (r: number) => void;
  onRemoveGenre: (g: string) => void;
  onRemoveNetwork: (n: string) => void;
  onRemoveType: (t: string) => void;
  onRemoveWatchedYear: (y: number) => void;
  onClearWatchedWindow: () => void;
  onResetCardKind: () => void;
  /** Drop the free-text search (?q=). */
  onRemoveQuery: () => void;
  onRemoveEntityFacet: (param: string, key: string, slug: string) => void;
  onResetSort: () => void;
  onClearAll: () => void;
  /** slug → canonical name for route/deep-link facets not in the rails
   *  (actor, creator), so their chip shows the real name. */
  entityNameHints?: Record<string, string>;
}) {
  const ratings = filters.ratings ?? [];
  const genres = filters.genres ?? [];
  const networks = filters.networks ?? [];
  const types = filters.types ?? [];
  const watchedYears = filters.watchedYears ?? [];
  const sortIsDefault = sort === "latest-activity-desc";
  const cardKindActive = filters.cardKind !== undefined;

  // Active Wave B entity-facet selections → dismissable descriptors,
  // across EVERY slug-based facet (not just the sidebar rails), so a
  // route-pinned or deep-linked actor/creator shows a chip too. Name
  // resolves: route hint → rail option list → de-slugified fallback.
  // (network + type are name-based and chipped separately below.)
  const railOptions = new Map(entityFacets.map((fg) => [fg.key, fg.options]));
  const entityActive = TV_CHIP_FACETS.flatMap(({ key, param, label }) => {
    const selected = (filters[key] as string[] | undefined) ?? [];
    return selected.map((slug) => ({
      param,
      key,
      label,
      slug,
      name:
        entityNameHints?.[slug] ??
        railOptions.get(key)?.find(([n]) => slugifyEntity(n) === slug)?.[0] ??
        deslugify(slug),
    }));
  });

  const watchedWindowActive = filters.watchedWindow !== undefined;
  const dismissableCount =
    ratings.length +
    genres.length +
    networks.length +
    types.length +
    watchedYears.length +
    entityActive.length +
    (cardKindActive ? 1 : 0) +
    (watchedWindowActive ? 1 : 0) +
    (filters.searchQuery ? 1 : 0) +
    (sortIsDefault ? 0 : 1);

  if (dismissableCount === 0) return null;

  return (
    <div
      role="group"
      aria-label="Active filters"
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
      }}
    >
      {filters.searchQuery ? (
        <DismissableChip
          label={`Search: “${filters.searchQuery}”`}
          ariaLabel={`Clear search for ${filters.searchQuery}`}
          onDismiss={onRemoveQuery}
        />
      ) : null}
      {ratings.map((r) => (
        <DismissableChip
          key={`rating-${r}`}
          label={`${r}★`}
          ariaLabel={`Remove ${r}-star filter`}
          onDismiss={() => onRemoveRating(r)}
        />
      ))}
      {genres.map((g) => (
        <DismissableChip
          key={`genre-${g}`}
          label={g}
          ariaLabel={`Remove ${g} filter`}
          onDismiss={() => onRemoveGenre(g)}
        />
      ))}
      {networks.map((n) => (
        <DismissableChip
          key={`network-${n}`}
          label={n}
          ariaLabel={`Remove ${n} network filter`}
          onDismiss={() => onRemoveNetwork(n)}
        />
      ))}
      {types.map((t) => (
        <DismissableChip
          key={`type-${t}`}
          label={t}
          ariaLabel={`Remove ${t} type filter`}
          onDismiss={() => onRemoveType(t)}
        />
      ))}
      {watchedYears.map((y) => (
        <DismissableChip
          key={`year-${y}`}
          label={String(y)}
          ariaLabel={`Remove ${y} watched-year filter`}
          onDismiss={() => onRemoveWatchedYear(y)}
        />
      ))}
      {watchedWindowActive ? (
        <DismissableChip
          label="Past 12 months"
          ariaLabel="Remove past-12-months filter"
          onDismiss={onClearWatchedWindow}
        />
      ) : null}
      {entityActive.map((e) => (
        <DismissableChip
          key={`${e.param}-${e.slug}`}
          label={`${e.label}: ${e.name}`}
          ariaLabel={`Remove ${e.name} ${e.label} filter`}
          onDismiss={() => onRemoveEntityFacet(e.param, e.key, e.slug)}
        />
      ))}
      {cardKindActive ? (
        <DismissableChip
          label={filters.cardKind === "show" ? "Shows only" : "Seasons only"}
          ariaLabel="Reset scope to both shows and seasons"
          onDismiss={onResetCardKind}
        />
      ) : null}
      {!sortIsDefault ? (
        <DismissableChip
          label={`Sort: ${labelForSort(sort)}`}
          ariaLabel="Reset sort to most recent activity"
          onDismiss={onResetSort}
        />
      ) : null}
      {dismissableCount >= 2 ? (
        <button
          type="button"
          onClick={onClearAll}
          style={clearAllButtonStyle}
          aria-label="Clear all filters and reset sort"
          className="focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          Clear all
        </button>
      ) : null}
    </div>
  );
}

/** Debounced search box for the reviews grid. Owns local input state
 *  for responsive typing and pushes the trimmed value to the URL ~300ms
 *  after the last keystroke. Re-syncs from `value` on external changes
 *  (chip dismiss, Clear all). Rendered in both the sidebar and the
 *  drawer. Mirrors FilmsShell's SearchInput (TV searches title only —
 *  the Serializd snapshot has no director field). */
function DismissableChip(props: Omit<DismissableChipProps, "chipClassName">) {
  return <SharedDismissableChip {...props} chipClassName="show-filter-chip" />;
}

function labelForSort(sort: ShowSort): string {
  return SORT_OPTIONS.find((o) => o.value === sort)?.label ?? sort;
}

function EmptyState({ onClearAll }: { onClearAll: () => void }) {
  return (
    <div
      style={{
        padding: "var(--scale-800)",
        border: "1px dashed var(--border-default)",
        borderRadius: "var(--border-radius-md)",
        textAlign: "center",
      }}
    >
      <p
        style={{
          fontFamily: "var(--font-secondary)",
          fontSize: "var(--p-md-font-size)",
          color: "var(--text-body)",
          margin: 0,
        }}
      >
        Nothing here matches. Try clearing a filter or two.
      </p>
      <button
        type="button"
        onClick={onClearAll}
        className="focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ marginTop: 12, ...clearAllButtonStyle }}
      >
        Clear all filters
      </button>
    </div>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────

function countActiveFilters(filters: ShowFilters): number {
  let n = 0;
  if (filters.ratings && filters.ratings.length > 0) n++;
  if (filters.genres && filters.genres.length > 0) n++;
  if (filters.networks && filters.networks.length > 0) n++;
  if (filters.types && filters.types.length > 0) n++;
  if (
    (filters.watchedYears && filters.watchedYears.length > 0) ||
    filters.watchedWindow !== undefined
  ) {
    n++;
  }
  if (filters.cardKind !== undefined) n++;
  if (filters.searchQuery) n++;
  // Each active Wave B facet counts as one slot.
  for (const key of [
    "actors",
    "creators",
    "conglomerates",
    "languages",
    "countries",
    "decades",
  ] as const) {
    const v = filters[key];
    if (v && v.length > 0) n++;
  }
  return n;
}

// Slug-based Wave B facets that earn a dismissable chip. network + type are
// name-based and chipped separately (their WS3 handlers); these are the
// rest, so a route-pinned actor/creator shows a chip like the rail facets.
const TV_CHIP_FACETS: {
  key: keyof ShowFilters;
  param: string;
  label: string;
}[] = [
  { key: "actors", param: "actor", label: "Actor" },
  { key: "creators", param: "creator", label: "Creator" },
  { key: "conglomerates", param: "conglomerate", label: "Network group" },
  { key: "languages", param: "language", label: "Language" },
  { key: "countries", param: "country", label: "Country" },
  { key: "decades", param: "decade", label: "Decade" },
];

/**
 * Singular/plural noun for the result count, scoped to the active
 * cardKind filter. Reads as one coherent unit:
 *   • undefined / both → "review" / "reviews"
 *   • "show"           → "show review" / "show reviews"
 *   • "season"         → "season review" / "season reviews"
 *
 * The grammar mirrors how Malcolm would describe the slice in
 * conversation — "I have 11 show reviews" reads more naturally
 * than "I have 11 cards."
 */
function resultNoun(cardKind: ShowFilters["cardKind"], count: number): string {
  const singular =
    cardKind === "show"
      ? "show review"
      : cardKind === "season"
        ? "season review"
        : "review";
  return count === 1 ? singular : `${singular}s`;
}

/**
 * Map the URL keys touched in a navigate() call to a single
 * SHOW_FILTER_APPLIED dimension label. Mirrors FilmsShell's
 * pickFilterDimension contract so cross-cluster comparisons stay
 * clean — same vocabulary on both sides ("rating", "genre",
 * "watched", "sort"). TV adds "cardKind" for the Show/Season
 * segmented control films doesn't have.
 *
 * watchedYear and watchedWindow collapse into one "watched"
 * dimension since they're mutually exclusive (the
 * setWatched12Mo / toggleWatchedYear handlers always clear the
 * other side). Returns null when the navigate is a side-effect
 * like a pure pagination click so the caller can skip firing.
 *
 * First-match precedence: when multiple keys are touched in one
 * navigate() call (e.g. a hypothetical "apply preset" button
 * that sets rating AND genre simultaneously), only the first
 * branch above wins and that single dimension fires. This is
 * intentional — the precedence mirrors FilmsShell's contract,
 * keeps the dashboard's per-dimension funnel data clean
 * (one event per user action), and avoids over-counting on
 * compound interactions. Current call sites never compound;
 * if a future preset / multi-action surface lands and needs
 * compound dimension reporting, refactor to return string[]
 * and update both clusters in lockstep.
 */
function pickFilterDimension(keys: string[]): string | null {
  if (keys.includes("rating")) return "rating";
  if (keys.includes("genre")) return "genre";
  if (keys.includes("network")) return "network";
  if (keys.includes("type")) return "type";
  if (keys.includes("watchedYear") || keys.includes("watchedWindow"))
    return "watched";
  if (keys.includes("cardKind")) return "cardKind";
  if (keys.includes("q") || keys.includes("title")) return "search";
  if (keys.includes("sort")) return "sort";
  // Wave B entity facets — report the param name as the dimension.
  for (const k of [
    "actor",
    "creator",
    "conglomerate",
    "language",
    "country",
    "decade",
  ]) {
    if (keys.includes(k)) return k;
  }
  return null;
}

// ─── Inline styles ────────────────────────────────────────────────

const triggerButtonStyle: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 12,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  padding: "8px 16px",
  borderRadius: "var(--border-radius-sm)",
  border: "1px solid var(--border-interactive)",
  background: "var(--surface-page)",
  color: "var(--text-body)",
  cursor: "pointer",
  outlineColor: "var(--border-focus)",
};

const resultCountStyle: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 12,
  color: "var(--text-caption)",
  letterSpacing: "0.04em",
};

const clearAllButtonStyle: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 12,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "var(--text-action)",
  background: "none",
  border: "none",
  padding: 0,
  cursor: "pointer",
  textDecoration: "underline",
  outlineColor: "var(--border-focus)",
};

const drawerOverlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 50,
  background: "var(--surface-page)",
  display: "flex",
  flexDirection: "column",
};

const drawerHeaderStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "16px 20px",
  borderBottom: "1px solid var(--border-default)",
  background: "var(--surface-page)",
};

const drawerTitleStyle: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: "var(--p-sm-font-size)",
  lineHeight: 1.4,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--text-caption)",
  margin: 0,
};

const drawerCloseButtonStyle: CSSProperties = {
  width: 40,
  height: 40,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: "var(--border-radius-sm)",
  border: "1px solid var(--border-interactive)",
  background: "var(--surface-page)",
  color: "var(--text-body)",
  cursor: "pointer",
  fontSize: 16,
  outlineColor: "var(--border-focus)",
};

const drawerBodyStyle: CSSProperties = {
  flex: 1,
  overflowY: "auto",
  padding: "20px",
};

const drawerFooterStyle: CSSProperties = {
  flexShrink: 0,
  padding: "16px 20px",
  borderTop: "1px solid var(--border-default)",
  background: "var(--surface-page)",
};

const drawerShowResultsButtonStyle: CSSProperties = {
  width: "100%",
  fontFamily: "var(--font-mono)",
  fontSize: 13,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  padding: "12px 16px",
  borderRadius: "var(--border-radius-sm)",
  border: "1px solid var(--text-action)",
  background: "var(--text-action)",
  color: "var(--surface-page)",
  cursor: "pointer",
  outlineColor: "var(--border-focus)",
};
