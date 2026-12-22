/**
 * Einheiten im Dev Mode (Welle 14.1): Maße, Abstände und Schriftgrößen in px, rem, pt oder dp.
 * Designeinheiten sind px bei 1x; pt (iOS) und dp (Android) entsprechen ihnen 1:1 (wie in Figma),
 * rem teilt durch die einstellbare Basis (Standard 16). Im erzeugten CSS/React-Code wird bei rem jede
 * px-Angabe umgerechnet; pt und dp sind keine Web-Einheiten – dort bleibt das CSS bei px (SwiftUI rechnet
 * ohnehin in pt, Compose in dp).
 */
export const DEV_UNITS = ["px", "rem", "pt", "dp"] as const;
export type DevUnit = (typeof DEV_UNITS)[number];
export interface UnitPrefs { unit: DevUnit; /** px je rem */ remBase: number }
export const DEFAULT_UNIT_PREFS: UnitPrefs = { unit: "px", remBase: 16 };

export const DEV_UNIT_LABEL: Record<DevUnit, string> = { px: "px", rem: "rem", pt: "pt (iOS)", dp: "dp (Android)" };

const round = (v: number, digits: number) => { const f = 10 ** digits; const r = Math.round(v * f) / f; return Object.is(r, -0) ? 0 : r; };

/** rem-Basis bereinigen: 1 bis 100 px, sonst Standard */
export function cleanRemBase(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) && n >= 1 && n <= 100 ? round(n, 2) : DEFAULT_UNIT_PREFS.remBase;
}

/** Gespeicherte Einstellung lesen (unbekanntes fällt auf den Standard) */
export function parseUnitPrefs(raw: string | null | undefined): UnitPrefs {
  try {
    const o = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    const unit = DEV_UNITS.includes(o["unit"] as DevUnit) ? o["unit"] as DevUnit : DEFAULT_UNIT_PREFS.unit;
    return { unit, remBase: cleanRemBase(o["remBase"]) };
  } catch { return { ...DEFAULT_UNIT_PREFS }; }
}

/** Wert in der gewählten Einheit (rem auf 4, sonst auf 2 Nachkommastellen) */
export function toUnit(px: number, p: UnitPrefs): number {
  return p.unit === "rem" ? round(px / p.remBase, 4) : round(px, 2);
}

/** Länge mit Einheit, z. B. „1.5rem“, „24pt“; `bare` lässt bei px die Einheit weg (wie bisher im Inspektor). */
export function formatLength(px: number, p: UnitPrefs, opts: { bare?: boolean } = {}): string {
  const v = toUnit(px, p);
  return p.unit === "px" && opts.bare ? String(v) : `${v}${p.unit}`;
}

/**
 * px-Angaben in erzeugtem Code umrechnen (nur bei rem; Tailwind-Werte in eckigen Klammern eingeschlossen).
 * Tailwind trennt Werte mit „_“ (inset_0_0_0_1px_…); 0px und Haarlinien (unter 1px, z. B. 0.5px) bleiben px.
 */
export function convertCssUnits(code: string, p: UnitPrefs): string {
  if (p.unit !== "rem") return code;
  return code.replace(/(^|[^A-Za-z0-9.#-])(-?\d*\.?\d+)px(?![A-Za-z0-9])/g, (all, pre: string, num: string) => {
    const v = Number(num);
    if (!Number.isFinite(v) || Math.abs(v) < 1) return all;
    return `${pre}${round(v / p.remBase, 4)}rem`;
  });
}
