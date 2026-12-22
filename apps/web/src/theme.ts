/**
 * Fluent-2-Theme mit Moqli-Markenpalette (aus dem Icon-Violett abgeleitet).
 * Hell und dunkel folgen der Systemeinstellung oder der Wahl im Ansicht-Menü; eigene Komponenten nutzen dieselben Tokens über styles.css.
 */
import { useSyncExternalStore } from "react";
import { createDarkTheme, createLightTheme, type BrandVariants, type Theme } from "@fluentui/react-components";

export const moqliBrand: BrandVariants = {
  10: "#0b0a24", 20: "#16163d", 30: "#222157", 40: "#2d2d70", 50: "#39388a", 60: "#4444a3", 70: "#504fbd", 80: "#5b5bd6",
  90: "#6e6edb", 100: "#8282e0", 110: "#9595e5", 120: "#a8a8eb", 130: "#bbbbf0", 140: "#cfcff5", 150: "#e2e2fa", 160: "#f5f5ff",
};

export const lightTheme: Theme = createLightTheme(moqliBrand);

export const darkTheme: Theme = {
  ...createDarkTheme(moqliBrand),
  // Auf dunklem Grund braucht Markentext hellere Stufen (Fluent-Empfehlung)
  colorBrandForeground1: moqliBrand[110],
  colorBrandForeground2: moqliBrand[120],
  colorBrandForegroundLink: moqliBrand[110],
  colorBrandForegroundLinkHover: moqliBrand[120],
};

const query = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : undefined;

/** Darstellung: dem System folgen oder fest hell bzw. dunkel (je Browser gespeichert) */
export type ThemePref = "system" | "light" | "dark";
const KEY = "moqli.theme";
const listeners = new Set<() => void>();
export function themePref(): ThemePref {
  try { const v = localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : "system"; } catch { return "system"; }
}
export function setThemePref(p: ThemePref) {
  try { if (p === "system") localStorage.removeItem(KEY); else localStorage.setItem(KEY, p); } catch { /* ohne Speicher */ }
  for (const l of listeners) l();
}
export const THEME_LABEL: Record<ThemePref, string> = { system: "Wie System", light: "Hell", dark: "Dunkel" };

/** Gerade dunkel? (Einstellung, sonst System) – für Code außerhalb von React */
export function isDark(): boolean {
  const p = themePref();
  return p === "system" ? (query?.matches ?? false) : p === "dark";
}

/** Hell/dunkel nach Einstellung, sonst nach System */
export function useDarkMode(): boolean {
  return useSyncExternalStore(
    (cb) => { query?.addEventListener("change", cb); listeners.add(cb); return () => { query?.removeEventListener("change", cb); listeners.delete(cb); }; },
    isDark,
  );
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, themePref);
}
