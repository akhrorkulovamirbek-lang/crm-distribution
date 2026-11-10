import type { ReactNode } from "react";

export type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger";

/** A coloured pill for a status. The colour is the meaning: grey = nothing happening, blue = in
 * progress, amber = waiting on someone, green = done, red = stopped or needs attention. */
export function StatusBadge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}
