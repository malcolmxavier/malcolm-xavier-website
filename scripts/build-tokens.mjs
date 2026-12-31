// scripts/build-tokens.mjs
//
// Reads the Tokens Studio multi-file export at tokens/ and emits
// app/globals.css. The generated CSS is grouped by tier:
//
//   1. Tailwind import + @theme block (wires our tokens into Tailwind 4 utilities)
//   2. Brand primitives (color ramps, font-family, font-weight, scale)
//   3. Default alias for non-sub-brand pages (Landing/Resume/About/Contact/CV)
//   4. Per-sub-brand aliases at [data-subbrand="X"]
//   5. Mapped/light at :root, Mapped/dark at [data-theme="dark"]
//   6. Responsive type scale via media queries
//
// Run:  npm run tokens:build

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const TOKENS_DIR = join(ROOT, "tokens");
const OUTPUT = join(ROOT, "app", "globals.css");

// ─────────────────────────────────────────────────────────────────────
// 1. Load all token sets in metadata-declared order
// ─────────────────────────────────────────────────────────────────────

// Schema for the Tokens Studio multi-file export's metadata file.
// We only validate the shape we depend on — adding new metadata
// fields upstream won't fail the build.
const MetadataSchema = z.object({
  tokenSetOrder: z.array(z.string()).min(1),
});

// A single token leaf has $value (primitive or {ref}) and $type. We
// don't enforce $type per leaf (it varies by token kind), but we do
// require $value to exist if $value is the discriminator.
const TokenLeafSchema = z.object({
  $value: z.union([z.string(), z.number()]),
  $type: z.string().optional(),
});

// Validate metadata up-front — fail loud if the export is malformed
// rather than silently emitting garbage CSS that breaks at runtime.
const metadata = MetadataSchema.parse(
  JSON.parse(readFileSync(join(TOKENS_DIR, "$metadata.json"), "utf-8")),
);
const setOrder = metadata.tokenSetOrder;

const sets = {};
for (const name of setOrder) {
  const filePath = join(TOKENS_DIR, `${name}.json`);
  if (!existsSync(filePath)) {
    console.warn(`  (skipping missing set: ${name})`);
    sets[name] = {};
    continue;
  }
  sets[name] = JSON.parse(readFileSync(filePath, "utf-8"));
}

// ─────────────────────────────────────────────────────────────────────
// 2. Helpers — walk, lookup, resolve, format
// ─────────────────────────────────────────────────────────────────────

// Yield [pathSegments, tokenObject] for every leaf token in a tree.
function* walkLeaves(obj, path = []) {
  if (!obj || typeof obj !== "object") return;
  if ("$value" in obj) {
    yield [path, obj];
    return;
  }
  for (const [key, value] of Object.entries(obj)) {
    if (key.startsWith("$")) continue;
    yield* walkLeaves(value, [...path, key]);
  }
}

// Find a token in a single set by dot-separated reference path.
function findInSet(set, refPath) {
  let cur = set;
  for (const seg of refPath) {
    if (!cur || typeof cur !== "object") return null;
    cur = cur[seg];
  }
  return cur && "$value" in cur ? cur : null;
}

// Track unresolved references so the script can fail at the end
// rather than silently emitting broken `var(...)` chains. Same key
// appearing multiple times only counts once.
const unresolvedRefs = new Set();

// Resolve a $value across a chain of token sets (most-specific last).
// Returns the final primitive (string or number).
function resolveValue(value, scopeChain) {
  if (typeof value !== "string" || !value.startsWith("{")) return value;
  const refPath = value.slice(1, -1).split(".");
  for (let i = scopeChain.length - 1; i >= 0; i--) {
    const found = findInSet(sets[scopeChain[i]], refPath);
    if (found) return resolveValue(found.$value, scopeChain);
  }
  unresolvedRefs.add(`${value} in [${scopeChain.join(", ")}]`);
  return value;
}

// Convert path segments to a CSS variable name.
// ["green", "500"] → "--green-500"
// ["font-family", "DM Sans"] → "--font-family-dm-sans"
// ["text", "action-hover"] → "--text-action-hover"
function cssVar(path) {
  return (
    "--" +
    path
      .map((seg) =>
        String(seg).toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, ""),
      )
      .join("-")
  );
}

// Map Brand-layer font-family token names to the Next.js font CSS
// variables (set by next/font/google in app/layout.tsx). When the
// parser emits a Brand-level font-family token, it points to the
// hashed Next.js variable rather than the bare font name — otherwise
// the browser would look for a system font called "DM Sans" (which
// doesn't exist on most machines) instead of using the loaded font.
const NEXT_FONT_MAP = {
  "DM Sans": "var(--font-dm-sans)",
  "Roboto Slab": "var(--font-roboto-slab)",
  "Roboto Mono": "var(--font-roboto-mono)",
  "Instrument Serif": "var(--font-instrument-serif)",
};

// Format a resolved value for CSS output.
function format(value, type) {
  if (type === "number") return `${value}px`;
  if (type === "text") {
    // Font-family names — map to Next.js variables when known.
    if (NEXT_FONT_MAP[value]) return NEXT_FONT_MAP[value];
    return /\s/.test(value) ? `"${value}"` : value;
  }
  return String(value);
}

// For alias-tier color tokens that reference a Brand color, prefer
// emitting `var(--brand-name)` over the resolved hex. This keeps the
// CSS cascade live so theme/sub-brand swaps work via custom-property
// inheritance instead of hard-coded values.
function emitAliasValue(token, scopeChain) {
  const v = token.$value;
  if (typeof v === "string" && v.startsWith("{")) {
    const refPath = v.slice(1, -1).split(".");
    return `var(${cssVar(refPath)})`;
  }
  return format(resolveValue(v, scopeChain), token.$type);
}

// ─────────────────────────────────────────────────────────────────────
// 3. Build CSS
// ─────────────────────────────────────────────────────────────────────

const out = [];

// Build a stable, informative header. Lists every source token set in
// metadata-declared order so a casual reader of globals.css knows
// where to make changes. The timestamp lives below the source list
// so source-list changes (e.g., a new sub-brand) are diff-visible
// even when the timestamp moves. Closes l-globals-css-no-build-stamp
// from the 2026-04-29 /full-review.
out.push("/* ──────────────────────────────────────────────────────────");
out.push("   Generated from tokens/ — do NOT edit by hand.");
out.push("   Source: Tokens Studio multi-file export.");
out.push("   Sources (in metadata-declared order):");
for (const name of setOrder) {
  out.push(`     - ${name}.json`);
}
out.push(`   Built:        ${new Date().toISOString()}`);
out.push("   Regenerate:   npm run tokens:build");
out.push("   ────────────────────────────────────────────────────────── */");
out.push("");
out.push('@import "tailwindcss";');
out.push("");

// ─── Brand: primitive tokens ────────────────────────────────────────
out.push("/* ─── Brand: primitive tokens (color ramps, fonts, scale) ─── */");
out.push(":root {");
const brandSet = "Brand/Mode 1";
for (const [path, token] of walkLeaves(sets[brandSet])) {
  // Brand tokens are always primitives (no refs to resolve).
  const value = format(token.$value, token.$type);
  out.push(`  ${cssVar(path)}: ${value};`);
}
out.push("}");
out.push("");

// ─── Default alias (non-sub-brand pages: Landing/Resume/About/Contact/CV) ─
// Synthesized: primary/neutral both bind to grey; status colors use
// conventional families (red/green/yellow/blue).
out.push("/* ─── Default alias (Landing/Resume/About/Contact/CV) ─────── */");
out.push(":root {");
const defaultBindings = {
  primary: "grey",
  neutral: "grey",
  error: "red",
  success: "green",
  warning: "yellow",
  information: "blue",
};
for (const [semantic, brand] of Object.entries(defaultBindings)) {
  for (const stop of ["50", "100", "200", "300", "400", "500", "600", "700", "800"]) {
    out.push(`  --${semantic}-${stop}: var(--${brand}-${stop});`);
  }
  out.push(`  --${semantic}-default: var(--${brand}-500);`);
}
// --neutral-white / --neutral-black anchor the semantic mappings at
// :root (--text-body, --text-heading, --surface-page, etc.). Sub-brand
// alias blocks define them via Alias/<subbrand>.json, but the recruiter
// cluster has no alias file, so without these two lines the semantic
// chain invalidates silently on Landing/Resume/About/Contact/CV — pages
// rendered correctly only by browser canvas defaults. Per-sub-brand
// values still win via cascade.
out.push(`  --neutral-white: var(--foundation-white);`);
out.push(`  --neutral-black: var(--foundation-black);`);
// Default fonts for the recruiter cluster (Landing/Resume/About/Contact/CV):
//   - Display (primary): Instrument Serif — editorial, high-contrast, calm
//   - Body (secondary):  DM Sans — clean, scannable, recruiter-familiar
//   - Mono:              Roboto Mono — kicker/dateline/status
// Sub-brand pages override --font-primary and --font-secondary via the
// per-sub-brand alias blocks below to Roboto Mono + Roboto Slab.
out.push(`  --font-primary: var(--font-instrument-serif), Georgia, serif;`);
out.push(`  --font-secondary: var(--font-dm-sans), system-ui, sans-serif;`);
out.push(`  --font-mono: var(--font-roboto-mono), ui-monospace, monospace;`);
out.push("}");
out.push("");

// ─── Per-sub-brand aliases ─────────────────────────────────────────
out.push("/* ─── Per-sub-brand aliases ──────────────────────────────── */");
const aliasSets = setOrder.filter((s) => s.startsWith("Alias/"));
for (const setName of aliasSets) {
  const subbrand = setName.split("/")[1];
  out.push(`[data-subbrand="${subbrand}"] {`);
  for (const [path, token] of walkLeaves(sets[setName])) {
    out.push(`  ${cssVar(path)}: ${emitAliasValue(token, [brandSet, setName])};`);
  }
  out.push("}");
  out.push("");
}

// ─── Mapped: light (default) and dark ───────────────────────────────
out.push("/* ─── Mapped: semantic UI tokens (text/surface/border/icon) ─ */");
function emitMapped(setName, selector) {
  out.push(`${selector} {`);
  for (const [path, token] of walkLeaves(sets[setName])) {
    // Mapped values reference alias tokens (e.g. {primary.default}).
    // We want CSS-var indirection so the active alias at any [data-subbrand]
    // can swap them at runtime — same emitAliasValue logic.
    out.push(`  ${cssVar(path)}: ${emitAliasValue(token, [brandSet, setName])};`);
  }
  out.push("}");
  out.push("");
}
emitMapped("Mapped/light", ":root");
emitMapped("Mapped/dark", '[data-theme="dark"]');

// ─── AA-safe override for the recruiter cluster's action chain ─────
// Recruiter pages have --primary-default = --grey-500 (#cdd1cd). Any
// text token chained off --primary-default (--text-action, footer
// links, MusicShell active states) renders at ~1.5:1 on white, far
// below WCAG 4.5:1. We override the action chain in light mode only —
// dark recruiter (#cdd1cd on #000 ≈ 11:1) already passes — and let
// sub-brand pages re-thread through their own --primary-default below
// so accent colors stay sub-brand-correct.
//
// Specificity: `:root:not([data-theme="dark"])` is (0,1,1), which
// beats the Mapped/light :root rule (0,1,0) emitted above.
out.push("/* ─── AA-safe action chain on the recruiter cluster ───────── */");
out.push(":root:not([data-theme=\"dark\"]) {");
out.push("  --text-action: var(--grey-800);");
out.push("  --text-action-hover: var(--foundation-black);");
out.push("  --icon-action: var(--grey-800);");
out.push("  --icon-action-hover: var(--foundation-black);");
out.push("  --border-action: var(--grey-800);");
out.push("  --border-action-hover: var(--foundation-black);");
out.push("}");
out.push("");
// Sub-brand pages re-bind the action chain to their own --primary-default
// (which the per-sub-brand alias blocks overwrite to a saturated brand
// color). Without this, the literal grey-800 set above would inherit
// into sub-brand subtrees and kill accent links.
//
// Hover destination is --primary-700, not --primary-600. The 500 → 600
// step is too small a luminance delta in light mode — both stops are
// dark saturated values with comparable lightness, so the hover state
// reads as inert against the rest state. (Caught by a parallel a11y +
// design review on /music in 2026-04-29: rest-to-hover ratio came in
// at 1.32:1 against an informal 3:1 perceivability target. WCAG
// passing on absolute contrast, but the state-change signal was lost
// to the eye.) Two stops down — 500 → 700 — covers enough luminance
// range that the shift registers, while still sitting inside the
// brand-saturated band so the hover stays on-voice.
out.push("[data-subbrand] {");
out.push("  --text-action: var(--primary-default);");
out.push("  --text-action-hover: var(--primary-700);");
out.push("  --icon-action: var(--primary-default);");
out.push("  --icon-action-hover: var(--primary-700);");
out.push("  --border-action: var(--primary-default);");
out.push("  --border-action-hover: var(--primary-700);");
out.push("}");
out.push("");
// Light-mode film cluster: --primary-default for film resolves to
// --orange-500 (#ef941e), which renders at 2.35:1 on white and fails
// SC 1.4.11 Non-Text Contrast (3:1). The original fix bumped one stop
// to --primary-600 — but --orange-600 (#bf7618) is only 3.61:1 on
// white, NOT the 4.6:1 the old comment claimed. That clears the 3:1
// non-text floor but FAILS SC 1.4.3 (4.5:1) for the action chain's
// TEXT uses: the accent <Kicker>s and the filled filter chips (white
// text on an --text-action fill). So bump TWO stops to --primary-700
// (--orange-700 #8f5912 = 5.82:1 on white), which clears both 1.4.11
// and 1.4.3. The brand orange (--orange-500) stays canonical for large
// surfaces (hero accents); only the action chain shifts, slightly
// darker. Hover goes to --primary-800 to keep a perceivable rest→hover
// delta now that rest is already 700. Dark mode is unaffected — the
// rule below maps action tokens to --primary-300 (--orange-300 #f5bf78
// = 12.6:1 on black). Re-fix 2026-06-04 (orange-600 text contrast).
out.push("[data-subbrand=\"film\"] {");
out.push("  --text-action: var(--primary-700);");
out.push("  --text-action-hover: var(--primary-800);");
out.push("  --icon-action: var(--primary-700);");
out.push("  --icon-action-hover: var(--primary-800);");
out.push("  --border-action: var(--primary-700);");
out.push("  --border-action-hover: var(--primary-800);");
out.push("}");
out.push("");
// Dark-mode counterpart for sub-brand pages. --primary-default is
// the 500 stop, which fails AA on black for several sub-brands —
// purple-500 on #000 = 2.7:1 (caught by axe on /music's kicker
// during the 2026-04-28 audit), blue-500 = 2.4:1 — so we rebind
// every action-chain token that binds to --primary-* to the 300
// stop in dark mode, where every sub-brand color clears 4.5:1.
// Hover and focus bump to 200 (always >9:1 on black) so the
// focused state has MORE contrast than the resting state.
//
// Fan-out (the 2026-04-28 follow-up audit flagged --border-focus
// at 1.58:1 in dark+music; the same pattern catches --text-action-
// focus and --icon-focus, which both bind to --primary-700 in dark
// and produce identical 1.58:1 fails for SC 1.4.11. All three
// focus tokens move to --primary-200 here):
//
//   action chain — hover/focus state matters for keyboard users
//     --text-action / --icon-action / --border-action  → primary-300
//     --text-action-hover / --icon-action-hover /
//       --border-action-hover                          → primary-200
//     --text-action-focus / --icon-focus / --border-focus
//                                                      → primary-200
//
// Specificity (0,2,0) beats the (0,1,0) [data-subbrand] rule
// above. next-themes writes data-theme only to <html>; data-
// subbrand only ever appears on subtree wrappers, so the two
// never co-occur on the same element. Single descendant selector
// is sufficient.
out.push("[data-theme=\"dark\"] [data-subbrand] {");
out.push("  --text-action: var(--primary-300);");
out.push("  --text-action-hover: var(--primary-200);");
out.push("  --text-action-focus: var(--primary-200);");
out.push("  --icon-action: var(--primary-300);");
out.push("  --icon-action-hover: var(--primary-200);");
out.push("  --icon-focus: var(--primary-200);");
out.push("  --border-action: var(--primary-300);");
out.push("  --border-action-hover: var(--primary-200);");
out.push("  --border-focus: var(--primary-300);");
out.push("}");
out.push("");

// ─── Responsive type scale ─────────────────────────────────────────
out.push("/* ─── Responsive type scale (h1-h6, p-lg/md/sm/xs) ─────────── */");
// Desktop is the default at :root; tablet & mobile override via @media.
function emitResponsive(setName, selector) {
  out.push(`${selector} {`);
  for (const [path, token] of walkLeaves(sets[setName])) {
    // Skip device-size — it's a Figma frame value, not useful as a CSS var.
    if (path[0] === "device-size") continue;
    out.push(
      `  ${cssVar(path)}: ${format(resolveValue(token.$value, [brandSet, setName]), token.$type)};`,
    );
  }
  out.push("}");
  out.push("");
}
emitResponsive("Responsive/desktop", ":root");
out.push("@media (max-width: 1024px) {");
out.push("  /* Tablet overrides */");
emitResponsive("Responsive/tablet", "  :root");
out.push("}");
out.push("");
out.push("@media (max-width: 640px) {");
out.push("  /* Mobile overrides */");
emitResponsive("Responsive/mobile", "  :root");
out.push("}");
out.push("");

// ─── Tailwind 4 @theme: expose select tokens as utility classes ─────
// This makes `bg-primary-500`, `text-text-body`, `font-display`, etc.
// available as Tailwind utilities.
out.push("/* ─── Tailwind 4 theme bridge ─────────────────────────────── */");
out.push("@theme inline {");
// Color families (so bg-green-500, text-orange-700, etc. work)
const families = ["green", "blue", "grey", "orange", "pink", "purple", "red", "yellow"];
for (const fam of families) {
  for (const stop of ["50", "100", "200", "300", "400", "500", "600", "700", "800"]) {
    out.push(`  --color-${fam}-${stop}: var(--${fam}-${stop});`);
  }
}
// Semantic palettes (bg-primary-500, etc.)
const semantic = ["primary", "neutral", "error", "success", "warning", "information"];
for (const s of semantic) {
  for (const stop of ["50", "100", "200", "300", "400", "500", "600", "700", "800"]) {
    out.push(`  --color-${s}-${stop}: var(--${s}-${stop});`);
  }
  out.push(`  --color-${s}-default: var(--${s}-default);`);
}
// Surface / text / border / icon (semantic UI roles)
out.push(`  --color-bg-page: var(--surface-page);`);
out.push(`  --color-bg-default: var(--surface-default);`);
out.push(`  --color-text-body: var(--text-body);`);
out.push(`  --color-text-heading: var(--text-heading);`);
out.push(`  --color-text-caption: var(--text-caption);`);
out.push(`  --color-text-action: var(--text-action);`);
out.push(`  --color-border-default: var(--border-default);`);
// Fonts
out.push(`  --font-sans: var(--font-secondary);`);
out.push(`  --font-display: var(--font-primary);`);
out.push(`  --font-mono: var(--font-mono);`);
// Breakpoints. These are Tailwind's own default values, restated here
// on purpose: until now the scale was inherited invisibly from the
// framework, so anything that needed a width had no declared ladder to
// reach for and reached for an arbitrary variant instead. Declaring
// them makes the scale part of this design system — a number to look
// up rather than a number to invent, and one place to change if the
// ladder ever moves.
//
// They are not sourced from tokens/ because the Figma export has no
// breakpoint set to source them from. If one is ever added, this block
// is where it lands.
out.push("");
out.push("  /* Breakpoint ladder — see scripts/build-tokens.mjs */");
for (const [name, value] of [
  ["sm", "40rem"],   //  640px
  ["md", "48rem"],   //  768px
  ["lg", "64rem"],   // 1024px
  ["xl", "80rem"],   // 1280px
  ["2xl", "96rem"],  // 1536px
]) {
  out.push(`  --breakpoint-${name}: ${value};`);
}

// The page's content width. One number for the whole site: every
// surface — the header, the footer, a culture index, a case study —
// lines its left edge up against this and nothing else. It lives in
// Tailwind's `--container-*` namespace so it is reachable as a real
// utility (`max-w-page`) from any className, which is the point. The
// last time a width was needed with nothing declared to reach for,
// the answer was `max-w-[78rem]` in one file and `max-w-[64rem]` in
// three others, and the site grew four content widths nobody chose.
//
// 104rem/1664px is the Booth's well (96rem) plus both of its gutters
// (2 x 4rem), so a Container's *content* lands exactly where a Booth
// band's content lands, and the header, the footer, and the page share
// one left edge on every route. It was 80rem until 2026-09-12, which
// was what most of the site had already grown by hand; the Booth was
// the first surface wide enough to disagree with it. A per-route
// override was built first and worked, and the cost was that the
// wordmark stepped outward on arrival and back on the way out — a
// visible shift at the boundary, which was worse than the width.
//
// Widening this cannot lengthen a line of prose, because prose is
// capped by one of the two measures below rather than by the well.
// What moves when this moves is composition — grids, headers, and
// what sits beside what — never legibility.
//
// (This note used to say the type components "cap themselves at their
// own measure (60ch, mostly)". That was an accurate description of a
// defect. A paragraph that clamps itself cannot be composed and makes
// a page ragged from the inside; MEASURE.md §2 has the reasoning, and
// retiring those self-clamps is on its checklist.)
//
// It is deliberately not declared as one of the breakpoints above: a
// breakpoint is when the layout changes and a content width is how
// wide the column gets. The day one of them moves the other should not
// have to follow.
out.push("");
out.push("  /* Page content width — see scripts/build-tokens.mjs */");
out.push("  --container-page: 104rem; /* 1664px */");

// ─── Measure ───────────────────────────────────────────────────────
// How wide a line of TEXT is allowed to get, as opposed to how wide
// the page is. MEASURE.md at the repo root is the rule; these are the
// two values it names, and a width written anywhere else as a literal
// is the bug rather than the fix.
//
// The unit is ch and not rem on purpose. One ch is the width of the
// font's zero glyph, so a ch clamp holds the CHARACTER COUNT roughly
// constant when the typeface changes — and this site swaps typefaces
// between the recruiter-facing pages and the sub-brand pages. A rem
// clamp would silently lengthen or shorten the line across that
// boundary.
//
// --measure-read is for continuous prose read start to finish. 60ch
// renders about 68-72 actual characters, because the average character
// is narrower than the zero glyph — which is why this value and the
// "65 characters" and "60-75ch" notes elsewhere in the codebase were
// never actually in disagreement.
//
// --measure-header is for the eyebrow/headline/deck group, which is
// NOT a reading column: it is a couple of sentences at large type,
// read once, taken in as a unit with the headline. Clamped to the
// reading measure it stops a third of the way across while the
// headline runs to its own width, and the header reads as ragged.
// PROVISIONAL — set by reasoning rather than by looking, and wants a
// check on screen at 1280/1440/1664 before it counts as settled.
// --column-essay is the width of the whole essay article, and it is the
// one width here written in rem rather than ch ON PURPOSE.
//
// The others cap a single block of text, so a character count is exactly
// the right unit. This caps a COLUMN containing a 52px title, 19px body
// copy, and 16px notes all at once, and "sixty characters" has three
// different answers inside it - ch resolves against each element's own
// font size, so one value on the wrapper would mean something different
// for every child. A column width is page geometry for the things
// stacked in it; the measure inside it is still governed by ch.
//
// It was a bare 40rem at the call site until 2026-09-28, then 46rem, now
// 52rem - and the two steps had different reasons.
//
// 46rem was the rest of the site moving onto a 104rem well and leaving
// these pages looking tighter than everything around them.
//
// 52rem is what the column earned by absorbing the page's furniture. The
// plan for the space beside a centred essay was a rail carrying the
// pillar, the reading time and a way back; all three ended up IN the
// column instead - the back link above the header, the reading time in
// the dateline, the neighbour cards below - so nothing is waiting for
// that margin any more and the text can have it.
//
// 52rem is about 87 characters at the body size. That is the practical
// ceiling rather than a comfortable middle: past roughly 90 the eye
// starts losing its place on the carriage return, which is the whole
// reason a measure exists. Do not widen this again without moving the
// body type up with it.
//
// One value, no responsive step, unlike the type scale above. Below about
// a 940px viewport the gutters constrain the column harder than 52rem
// does, so a tablet override would be inert. The article stays CENTRED rather than aligning
// left on the rail, which is the one place a reading column on this site
// is allowed to differ from ProjectContainer: he likes it centred, and a
// page that is nothing but one column has no second edge to line up
// with.

// --measure-scan is the other named exception: text that is SCANNED rather
// than read start to finish, which today means /resume. A reading measure
// exists to stop the eye losing its place on the carriage return of line
// forty, and nobody does that on a two-line resume bullet - so the thing it
// buys is not in play, while the thing it costs is.
//
// The cost was measured rather than argued, on 2026-09-28 across the 41
// bullets the page then rendered: median 87 characters, mean 98. At 70ch
// 13 of them fit on one line; at the reading measure, 4 did. So the page
// kept a wider line than prose, and 70ch was the value.
//
// On 2026-12-31 the same reasoning was carried one step further: if the
// point is getting bullets onto one line, nothing is gained by stopping
// short of the column. At 70ch the bullets ended about 140px before the
// summary above them, which fills the column, so the right edge of the
// page was ragged by design. The value is now `none`: scanned text fills
// the column like the summary and case-study prose. At 1280px that moved
// the page from 28 of 40 lines on one line to the count recorded in
// MEASURE.md section 4.
//
// It stays a token rather than four deleted declarations for two reasons.
// The four sites (work context, work bullet, education context, education
// detail) keep one switch. And two of them render through <Body>, which
// clamps itself to 60ch, so they need an explicit override to reach the
// column at all.

// --measure-panel is a named exception under MEASURE.md section 4, not a
// third general state. A dashboard panel's lede spans the full width of
// the stats grid, and at the reading measure it left a starved column
// of whitespace beside it on wide layouts — so this is deliberately
// wider than prose and still well short of the frame. It exists as a
// token because the same 52ch was written by hand in two files, with
// the reasoning recorded in only one of them, which is exactly how the
// eleven unreconciled literals happened in the first place.
out.push("");
out.push("  /* Text measure — see MEASURE.md */");
out.push("  --measure-read: 60ch;");
out.push("  --measure-header: 90ch;");
out.push("  --measure-panel: 52ch;");
out.push("  --measure-scan: none;");
out.push("  --column-essay: 52rem;");
out.push("}");
out.push("");

// ─── The Booth ─────────────────────────────────────────────────────
// The Booth is the one product surface on this site with a face of its
// own. It is not a sub-brand: the culture verticals get their colour
// treatment through [data-subbrand], and borrowing that here would say
// the Booth is another vertical rather than a product. So it gets two
// variables and no alias file.
//
// The accent is the site's own secondary green, not a new colour. Its
// job is to separate the Booth chip from the theme toggle beside it in
// the nav — same height, same radius, same border, same tracked mono,
// and until now the only thing telling them apart was an arrow the
// chip had not earned. The stop differs by theme because contrast
// does: green-800 carries 7.3:1 on white and green-400 carries 15.4:1
// on black, both well clear of the 4.5:1 these need as small text.
// Hover moves one stop further from the background rather than toward
// a different hue, so the hover reads as the same colour pressed.
//
// Two faces, because the Booth's brand is a pairing rather than a
// font. --font-booth is the label face and --font-booth-display is the
// marquee. Neither is --font-mono or --font-primary: the Booth is
// where this site says it is looking at a different thing, and a face
// is the quietest way to say that. Both are loaded in app/layout.tsx.
//
// The site's chrome only ever sees the label face — the nav chip is
// one word at 12px — so the display face costs nothing on any route
// but /booth, where the page remaps the two role variables onto these
// inside a .booth-brand scope (app/components.css).
out.push("/* ─── The Booth ───────────────────────────────────────────── */");
out.push(":root {");
out.push("  --font-booth: var(--font-anonymous-pro), ui-monospace, monospace;");
out.push("  --font-booth-display: var(--font-big-shoulders), system-ui, sans-serif;");
out.push("  --booth-accent: var(--green-800);");
out.push("  --booth-accent-hover: var(--green-700);");
out.push("}");
out.push('[data-theme="dark"] {');
out.push("  --booth-accent: var(--green-400);");
out.push("  --booth-accent-hover: var(--green-300);");
out.push("}");
out.push("");

// ─── Base body styles ──────────────────────────────────────────────
out.push("/* ─── Base ────────────────────────────────────────────────── */");
out.push("html, body { margin: 0; padding: 0; }");
out.push("* { box-sizing: border-box; }");
out.push("body {");
out.push("  font-family: var(--font-secondary), system-ui, sans-serif;");
out.push("  background: var(--surface-page);");
out.push("  color: var(--text-body);");
out.push("  min-height: 100vh;");
out.push("}");
out.push("");

// Bail before writing if any token references couldn't be resolved.
// A broken `{ref}` would emit as a literal "var(--..)" pointing at a
// non-existent custom property, which renders as `transparent` /
// `currentColor` and silently degrades the design. Better to fail
// the build than to ship broken styles.
if (unresolvedRefs.size > 0) {
  console.error(
    `\n✗ build-tokens: ${unresolvedRefs.size} unresolved reference(s):`,
  );
  for (const ref of unresolvedRefs) console.error(`  • ${ref}`);
  process.exit(1);
}

// Skip-on-no-change: regenerating globals.css on every npm run build
// (the prebuild hook) would dirty the working tree with a fresh
// timestamp even when tokens are unchanged. Compare new vs existing
// content with the timestamp masked out — only write if something
// real actually changed.
const newContent = out.join("\n");
const stripTimestamp = (s) => s.replace(/^   Built:.*$/m, "   Built:        <stripped>");
let existingContent = "";
try {
  existingContent = readFileSync(OUTPUT, "utf-8");
} catch {
  // First run — file doesn't exist yet; write through.
}
if (
  existingContent &&
  stripTimestamp(existingContent) === stripTimestamp(newContent)
) {
  console.log(`✓ Tokens unchanged; ${OUTPUT} kept as-is.`);
} else {
  writeFileSync(OUTPUT, newContent);
  console.log(`✓ Wrote ${OUTPUT} (${out.length} lines)`);
}
