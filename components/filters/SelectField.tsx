// ─────────────────────────────────────────────────────────────────
// SelectField — a native <select> with a chevron we draw ourselves.
//
// The control is still a real <select>, so keyboard behaviour, the
// native option picker, and screen-reader semantics are untouched.
// Only the arrow changes: the browser's built-in one is switched off
// (appearance: none) and an SVG chevron is layered over the right
// edge, so the control renders the same in every browser instead of
// wherever that browser's defaults put the arrow this year.
// ─────────────────────────────────────────────────────────────────

import type { CSSProperties, SelectHTMLAttributes } from "react";
import {
  selectChevronStyle,
  selectControlStyle,
  selectWrapStyle,
} from "./filter-styles";

type SelectFieldProps = SelectHTMLAttributes<HTMLSelectElement> & {
  // Spacing for the whole field (e.g. marginTop under a Kicker) goes on
  // the wrapper, so the chevron stays centred on the control itself.
  wrapStyle?: CSSProperties;
};

export function SelectField({
  wrapStyle,
  style,
  children,
  ...selectProps
}: SelectFieldProps) {
  return (
    <div style={{ ...selectWrapStyle, ...wrapStyle }}>
      <select {...selectProps} style={{ ...selectControlStyle, ...style }}>
        {children}
      </select>
      {/* Decorative: the <select> already announces itself as a
          combo box, so the arrow adds nothing for assistive tech. */}
      <svg
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        style={selectChevronStyle}
      >
        <path d="M2.5 4.5 L6 8 L9.5 4.5" />
      </svg>
    </div>
  );
}
