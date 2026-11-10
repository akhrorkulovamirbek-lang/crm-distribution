const STORAGE_KEY = "crm.theme";

/** Flips between the light and the dark theme and remembers the choice on this device. The theme
 * is an attribute on <html> read by the CSS variables — no component needs to re-render. */
export function toggleTheme(): void {
  const root = document.documentElement;
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  if (next === "dark") root.dataset.theme = "dark";
  else delete root.dataset.theme;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // private mode: the theme still switches, it just won't be remembered
  }
}
