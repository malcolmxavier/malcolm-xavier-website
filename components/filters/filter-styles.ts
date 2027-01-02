// ─────────────────────────────────────────────────────────────────
// Shared inline styles for the reviews-page filter primitives.
//
// These were duplicated verbatim in FilmsShell and TelevisionShell;
// extracted here so the two clusters can't drift. All values are
// cluster-scoped CSS custom properties (--text-action, --surface-page,
// --border-interactive, --border-focus), so a single definition renders
// correctly inside either cluster's `data-subbrand` wrapper.
// ─────────────────────────────────────────────────────────────────

import type { CSSProperties } from "react";

// chipBaseStyle uses --border-interactive (grey-700 on white = ~5:1
// light, grey-600 on black = ~4.35:1 dark). --border-default failed
// SC 1.4.11 (3:1 for non-text UI) — the border is the sole visual
// indicator distinguishing an inactive chip from the page background,
// so it has to clear AA. The transition lives on the per-cluster
// .film-filter-chip / .show-filter-chip class in components.css (paired
// with a prefers-reduced-motion override); an inline `transition` here
// would outrank the @media-wrapped Tailwind class and silently defeat
// the motion guard.
export const chipBaseStyle: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 12,
  letterSpacing: "0.04em",
  padding: "6px 12px",
  borderRadius: 999,
  border: "1px solid var(--border-interactive)",
  cursor: "pointer",
  whiteSpace: "nowrap",
  outlineColor: "var(--border-focus)",
};

// Search box — same control vocabulary as the sort <select> (mono,
// --border-interactive boundary, page surface) with text-entry padding.
// Placeholder color is set via the .reviews-search-input rule in
// components.css (::placeholder can't be expressed inline).
export const searchInputStyle: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 12,
  padding: "8px 12px",
  border: "1px solid var(--border-interactive)",
  borderRadius: "var(--border-radius-sm)",
  background: "var(--surface-page)",
  color: "var(--text-body)",
  width: "100%",
  outlineColor: "var(--border-focus)",
};

// Sort <select> — drawn by us rather than by the browser. The native
// dropdown arrow is positioned by each browser's own default rendering,
// and current macOS builds started placing it hard against the right
// border; our styling never changed, the browser's did. `appearance:
// none` removes the native arrow, and <SelectField> draws a chevron in
// its place. Left padding is 12px so the label lines up with the
// search box's text directly above it (the native control used to add
// ~4px of its own inner padding to our 8px; with appearance: none that
// disappears, so it's written out here). Right padding = the 12px
// chevron inset + 12px chevron + 8px breathing room, so the longest
// option label never runs under the arrow.
// The border stays on --border-interactive for the same SC 1.4.11
// reason as chipBaseStyle: it's the only visual boundary between the
// control and the page surface.
export const selectControlStyle: CSSProperties = {
  appearance: "none",
  WebkitAppearance: "none",
  MozAppearance: "none",
  fontFamily: "var(--font-mono)",
  fontSize: 12,
  padding: "6px 32px 6px 12px",
  border: "1px solid var(--border-interactive)",
  borderRadius: "var(--border-radius-sm)",
  background: "var(--surface-page)",
  color: "var(--text-body)",
  cursor: "pointer",
  width: "100%",
  outlineColor: "var(--border-focus)",
};

// The positioning box around the select, so the chevron can sit on top
// of it. Block-level so the select keeps its full-width layout.
export const selectWrapStyle: CSSProperties = {
  position: "relative",
  display: "block",
};

// The chevron itself: 12px, inset 12px from the right edge (mirroring
// the control's left padding), vertically centred. It strokes with
// currentColor and takes the select's text colour, so it follows light
// and dark mode and, under Windows High Contrast / forced colors, the
// forced system text colour. pointer-events: none lets a click on the
// arrow fall through to the select underneath.
export const selectChevronStyle: CSSProperties = {
  position: "absolute",
  right: 12,
  top: "50%",
  transform: "translateY(-50%)",
  width: 12,
  height: 12,
  color: "var(--text-body)",
  pointerEvents: "none",
};
