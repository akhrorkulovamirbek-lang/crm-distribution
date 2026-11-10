import type { CSSProperties } from "react";

/** The inline style objects the older pages share. They mirror the `.btn` / `.input` / `.card`
 * classes in globals.css (new screens use the classes directly); colours and radii come from the
 * design tokens — nothing here names a literal colour. */

export const cellStyle: CSSProperties = { padding: "14px 16px" };

export const labelStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  fontSize: 15,
  fontWeight: 600,
  color: "var(--text-muted)",
};

export const inputStyle: CSSProperties = {
  height: 42,
  padding: "0 14px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--border-strong)",
  background: "var(--surface)",
  color: "var(--text)",
  fontSize: 16,
  fontWeight: 400,
};

const buttonBase: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  height: 42,
  padding: "0 20px",
  borderRadius: "var(--pill)",
  fontSize: 16,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

export const primaryButtonStyle: CSSProperties = {
  ...buttonBase,
  border: "1px solid var(--accent)",
  background: "var(--accent)",
  color: "var(--on-accent)",
  fontWeight: 600,
};

export const secondaryButtonStyle: CSSProperties = {
  ...buttonBase,
  border: "1px solid var(--border-strong)",
  background: "var(--surface)",
  color: "var(--text)",
};

/** A button that sits inside a table row or next to a line of text. */
export const compactButtonStyle: CSSProperties = {
  ...secondaryButtonStyle,
  height: 32,
  padding: "0 12px",
  fontSize: 14,
};

export const formRowStyle: CSSProperties = {
  display: "flex",
  gap: 14,
  alignItems: "flex-end",
  flexWrap: "wrap",
  marginBottom: 18,
  padding: 22,
  background: "var(--surface)",
  border: "1px solid var(--border-strong)",
  borderRadius: "var(--radius-lg)",
};

export const infoLineStyle: CSSProperties = { fontSize: 15, color: "var(--text-muted)", marginBottom: 2 };
