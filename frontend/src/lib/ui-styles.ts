import type { CSSProperties } from "react";

/** The inline style objects the older pages share. They mirror the `.btn` / `.input` / `.card`
 * classes in globals.css (new screens use the classes directly); colours and radii come from the
 * design tokens — nothing here names a literal colour. */

export const cellStyle: CSSProperties = { padding: "12px 16px" };

export const labelStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  fontSize: 13,
  fontWeight: 500,
  color: "var(--text-2)",
};

export const inputStyle: CSSProperties = {
  height: 40,
  padding: "0 12px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--border-input)",
  background: "var(--surface)",
  color: "var(--text)",
  fontSize: 14,
  fontWeight: 400,
};

const buttonBase: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  height: 40,
  padding: "0 16px",
  borderRadius: "var(--radius)",
  fontSize: 14,
  fontWeight: 600,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

export const primaryButtonStyle: CSSProperties = {
  ...buttonBase,
  border: "1px solid var(--accent)",
  background: "var(--accent)",
  color: "var(--on-accent)",
};

export const secondaryButtonStyle: CSSProperties = {
  ...buttonBase,
  border: "1px solid var(--border-input)",
  background: "var(--surface)",
  color: "var(--text)",
};

/** A button that sits inside a table row or next to a line of text. */
export const compactButtonStyle: CSSProperties = {
  ...secondaryButtonStyle,
  height: 34,
  padding: "0 12px",
  fontSize: 13,
};

export const formRowStyle: CSSProperties = {
  display: "flex",
  gap: 12,
  alignItems: "flex-end",
  flexWrap: "wrap",
  marginBottom: 16,
  padding: 20,
  background: "var(--surface)",
  border: "1px solid var(--border-strong)",
  borderRadius: "var(--radius-lg)",
};

export const infoLineStyle: CSSProperties = { fontSize: 14, color: "var(--text-muted)", marginBottom: 2 };
