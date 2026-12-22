/**
 * Reine Logik der Schriftwahl (FontPicker.tsx) und der Laufweite: Suchen mit Ranking, Gruppen „Zuletzt verwendet“
 * und „In dieser Datei“, zuletzt genutzte Familien je Browser, Laufweite in px oder % umrechnen und parsen.
 */
import type { TextStyle } from "@moqli/model";

export interface PickFamily { family: string; local?: boolean }

/** Zeile der Liste: Überschrift einer Gruppe oder eine Familie */
export type FontRow = { kind: "header"; label: string } | { kind: "font"; family: string; local?: boolean };

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/**
 * Trefferrang einer Familie für die Suche (kleiner = besser), `undefined` = kein Treffer:
 * 0 gleich, 1 Präfix, 2 Wortanfang („sans“ in „Open Sans“), 3 Teiltreffer, 4 Treffer ohne Leerzeichen („opensans“).
 */
export function matchRank(family: string, query: string): number | undefined {
  const q = norm(query.trim());
  if (!q) return 0;
  const f = norm(family);
  if (f === q) return 0;
  if (f.startsWith(q)) return 1;
  const at = f.indexOf(q);
  if (at > 0 && /[\s\-_./]/.test(f[at - 1]!)) return 2;
  if (at > 0) return 3;
  const qs = q.replace(/\s+/g, "");
  if (qs && f.replace(/\s+/g, "").includes(qs)) return 4;
  return undefined;
}

/** Familien zur Suche: nur Treffer, Präfix vor Wortanfang vor Teiltreffer, sonst alphabetisch */
export function filterFamilies<T extends PickFamily>(families: T[], query: string): T[] {
  if (!query.trim()) return families;
  const hits: { f: T; r: number }[] = [];
  for (const f of families) { const r = matchRank(f.family, query); if (r !== undefined) hits.push({ f, r }); }
  return hits.sort((a, b) => a.r - b.r || a.f.family.localeCompare(b.f.family)).map((h) => h.f);
}

/**
 * Zeilen der Liste. Ohne Suche: „Zuletzt verwendet“ (bis zu 8), „In dieser Datei“ (ohne die zuletzt verwendeten),
 * dann „Alle Schriften“. Familien, die es nicht gibt (fehlende Schriften), stehen in keiner Gruppe. Mit Suche: nur die
 * Treffer, ohne Gruppen.
 */
export function fontRows(families: PickFamily[], opts: { query?: string; recent?: string[]; inFile?: string[] }): FontRow[] {
  const q = opts.query ?? "";
  const row = (f: PickFamily): FontRow => ({ kind: "font", family: f.family, ...(f.local ? { local: true } : {}) });
  if (q.trim()) return filterFamilies(families, q).map(row);
  const byKey = new Map(families.map((f) => [f.family.toLowerCase(), f]));
  const pick = (names: string[] | undefined, skip: Set<string>, max = Infinity) => {
    const out: PickFamily[] = [];
    for (const n of names ?? []) {
      const k = n.toLowerCase();
      const f = byKey.get(k);
      if (!f || skip.has(k)) continue;
      skip.add(k);
      out.push(f);
      if (out.length >= max) break;
    }
    return out;
  };
  const seen = new Set<string>();
  const recent = pick(opts.recent, seen, RECENT_MAX);
  const inFile = pick(opts.inFile, seen);
  const rows: FontRow[] = [];
  if (recent.length) rows.push({ kind: "header", label: "Zuletzt verwendet" }, ...recent.map(row));
  if (inFile.length) rows.push({ kind: "header", label: "In dieser Datei" }, ...inFile.map(row));
  if (rows.length) rows.push({ kind: "header", label: "Alle Schriften" });
  rows.push(...families.map(row));
  return rows;
}

// ---- Zuletzt verwendet (je Browser) ----

export const RECENT_MAX = 8;
const RECENT_KEY = "moqli.recentFonts";

/** Familie nach vorn holen (ohne Doppel, Groß-/Kleinschreibung egal), höchstens `max` */
export function pushRecent(list: string[], family: string, max = RECENT_MAX): string[] {
  return [family, ...list.filter((f) => f.toLowerCase() !== family.toLowerCase())].slice(0, max);
}

export function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, RECENT_MAX) : [];
  } catch { return []; }
}

/** Gewählte Familie merken; liefert die neue Liste */
export function rememberFont(family: string): string[] {
  const next = pushRecent(loadRecent(), family);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ohne Speicher */ }
  return next;
}

// ---- Schnitt beim Familienwechsel ----

/** Schnitt der neuen Familie, der Gewicht und Kursiv des bisherigen am nächsten kommt */
export function bestStyle<S extends { style: string; weight: number; italic: boolean }>(styles: S[], weight: number, italic: boolean): S | undefined {
  const d = (s: S) => Math.abs(s.weight - weight) + (s.italic === italic ? 0 : 1000);
  return [...styles].sort((a, b) => d(a) - d(b))[0];
}

// ---- Laufweite ----

export type LetterSpacing = TextStyle["letterSpacing"];
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Laufweite in die andere Einheit umrechnen (über die Schriftgröße), auf zwei Stellen gerundet */
export function convertLetterSpacing(ls: LetterSpacing, unit: LetterSpacing["unit"], fontSize: number): LetterSpacing {
  if (ls.unit === unit) return ls;
  if (!(fontSize > 0)) return { value: 0, unit };
  return unit === "px" ? { value: r2((ls.value / 100) * fontSize), unit } : { value: r2((ls.value / fontSize) * 100), unit };
}

/**
 * Eingabe der Laufweite: „2px“ bzw. „2 px“ und „5%“ setzen die Einheit, eine Zahl allein behält `unit`.
 * Komma als Dezimaltrenner geht. `undefined` bei ungültiger Eingabe.
 */
export function parseLetterSpacing(text: string, unit: LetterSpacing["unit"]): LetterSpacing | undefined {
  const m = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(px|%)?$/i.exec(text.trim());
  if (!m) return undefined;
  const value = Number(m[1]!.replace(",", "."));
  if (!Number.isFinite(value)) return undefined;
  const u = m[2] ? (m[2] === "%" ? "percent" : "px") : unit;
  return { value, unit: u };
}

/** Anzeige im Feld: Zahl ohne Einheit (die Einheit steht am Umschalter) */
export const letterSpacingText = (ls: LetterSpacing) => String(r2(ls.value));

/** Figmas Vorgabewerte im Menü der Schriftgröße */
export const FONT_SIZE_PRESETS = [10, 11, 12, 13, 14, 16, 20, 24, 32, 36, 40, 48, 64, 96, 128] as const;
