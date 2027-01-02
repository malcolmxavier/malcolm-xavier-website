// ─────────────────────────────────────────────────────────────────
// ReviewLensStrip — the "Start here" row of curated lenses above the
// reviews grid. Each lens is a one-tap chip that applies a bundle of
// filter/sort params (a named view). Reuses the shared Chip for visual
// consistency with the filter rails; the active lens reads pressed. A
// lens marked unavailable renders as inert text in the same shape.
//
// Presentational only — the shell computes the active lens id from the
// URL and handles applying / clearing on select.
// ─────────────────────────────────────────────────────────────────

"use client";

import { useId } from "react";
import { Kicker } from "@/components/typography/Kicker";
import { Chip } from "./Chip";
import { chipBaseStyle } from "./filter-styles";
import type { ReviewLens } from "@/lib/feeds/review-lenses";

export type ReviewLensStripProps = {
  lenses: ReviewLens[];
  /** Id of the lens whose params exactly match the current URL, or null. */
  activeId: string | null;
  onSelect: (lens: ReviewLens) => void;
  /** Cluster chip transition class — "film-filter-chip" / "show-filter-chip". */
  chipClassName: string;
};

export function ReviewLensStrip({
  lenses,
  activeId,
  onSelect,
  chipClassName,
}: ReviewLensStripProps) {
  // Name the group by its visible "Start here" Kicker (aria-labelledby) so the
  // accessible name matches what sighted users see, rather than a separate
  // aria-label string AT users would hear instead (SC 1.3.1 / 2.4.6). useId
  // runs before the early return below to keep hook order stable.
  const headingId = `${useId()}-lenses`;
  if (lenses.length === 0) return null;
  return (
    <div role="group" aria-labelledby={headingId}>
      <Kicker id={headingId}>Start here</Kicker>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 6,
          marginTop: "var(--scale-200)", // kicker-to-row gap; --scale-200 = 8px
        }}
      >
        {lenses.map((lens) =>
          lens.available ? (
            <Chip
              key={lens.id}
              isActive={lens.id === activeId}
              onClick={() => onSelect(lens)}
              ariaLabel={lens.description}
              chipClassName={chipClassName}
            >
              {lens.label}
            </Chip>
          ) : (
            // An unavailable lens (e.g. "Best of 2027" before anything is
            // logged in 2027) keeps its place in the row but is plain
            // text, not a button: nothing to focus, nothing to press, and
            // a screen reader hears the label plus why it's inert instead
            // of a control that leads nowhere. Dashed and dimmed so it
            // doesn't read as a chip you can tap.
            <span
              key={lens.id}
              style={{
                ...chipBaseStyle,
                cursor: "default",
                borderStyle: "dashed",
                borderColor: "var(--border-disabled)",
                color: "var(--text-disabled)",
              }}
            >
              {lens.label}
              <span className="sr-only">
                {` (${lens.description})`}
              </span>
            </span>
          ),
        )}
      </div>
    </div>
  );
}
