/// <reference path="./opentype.d.ts" />
/**
 * Textengine: setzt Text aus Moqli-Knoten mit echten Schriftdateien (opentype.js) und liefert Glyphen-Pfade
 * im selben Format wie der Figma-Import (`derived.text`: Em-Einheiten, y nach oben, Grundlinie je Glyphe).
 * Renderer, PNG-Export und Server brauchen dadurch keinen eigenen Textsatz.
 *
 * Umfang: Zeilenumbruch an Wortgrenzen (lange Wörter zeichenweise), harte Umbrüche, Kerning und Ligaturen,
 * Zeilenhöhe (auto/px/%), Laufweite (px/%), Ausrichtung links/Mitte/rechts (Blocksatz = links),
 * vertikale Ausrichtung bei fester Höhe, Groß-/Kleinschreibung, Unter- und Durchstreichen,
 * automatische Größe (Breite+Höhe, Höhe, fest).
 */
import * as opentype from "opentype.js";
import type { Font, Glyph, PathCommand } from "opentype.js";

// Node lädt opentype.js als CommonJS (alles unter default), Vite als ES-Modul (benannte Exporte)
const parse: typeof opentype.parse = (opentype as unknown as { parse?: typeof opentype.parse }).parse ?? (opentype as unknown as { default: typeof opentype }).default.parse;
import { PARAGRAPH_BREAK, placeOnPath, textSegments, type DerivedText, type Node, type TextStyle, type Vec2 } from "@moqli/model";

export interface FontInfo { family: string; style: string; weight: number; italic: boolean }
export interface FontFace extends FontInfo { key: string; font: Font; /** Achsen einer variablen Schrift */ axes?: FontAxis[] }
/** Achse einer variablen Schrift (fvar) */
export interface FontAxis { tag: string; name: string; min: number; default: number; max: number }

/** Achsen einer Schrift (leer bei statischen Schriften) */
export function fontAxes(font: Font): FontAxis[] {
  const fvar = (font.tables as Record<string, unknown>)["fvar"] as { axes?: { tag: string; minValue: number; defaultValue: number; maxValue: number; name?: Record<string, string> }[] } | undefined;
  return (fvar?.axes ?? []).map((a) => ({ tag: a.tag, name: AXIS_NAMES[a.tag] ?? a.name?.["en"] ?? a.tag, min: a.minValue, default: a.defaultValue, max: a.maxValue }));
}
const AXIS_NAMES: Record<string, string> = { wght: "Gewicht", wdth: "Breite", opsz: "Optische Größe", ital: "Kursiv", slnt: "Neigung", GRAD: "Grad" };

/**
 * Koordinaten für eine variable Schrift: Standardwerte, „wght“ aus dem Gewicht des Stils, darüber die gesetzten
 * Achsen. Liefert dazu einen Schlüssel für Zwischenspeicher und Glyphen-IDs; bei statischen Schriften bzw.
 * Standardwerten undefined.
 */
export function variationOf(face: FontFace, style: Pick<TextStyle, "fontStyle" | "fontWeight" | "fontVariations">): { coords: Record<string, number>; key: string } | undefined {
  if (!face.axes?.length) return undefined;
  const coords: Record<string, number> = {};
  for (const a of face.axes) coords[a.tag] = a.default;
  const w = face.axes.find((a) => a.tag === "wght");
  if (w) coords["wght"] = Math.max(w.min, Math.min(w.max, parseStyle(style.fontStyle, style.fontWeight).weight));
  for (const [t, v] of Object.entries(style.fontVariations ?? {})) {
    const a = face.axes.find((x) => x.tag === t);
    if (a && Number.isFinite(v)) coords[t] = Math.max(a.min, Math.min(a.max, v));
  }
  if (face.axes.every((a) => coords[a.tag] === a.default)) return undefined;
  return { coords, key: face.axes.map((a) => `${a.tag}${Math.round(coords[a.tag]! * 100) / 100}`).join(",") };
}

const WEIGHTS: [RegExp, number][] = [
  [/thin|hairline/, 100], [/(extra|ultra)light/, 200], [/light/, 300], [/medium/, 500],
  [/(semi|demi)bold/, 600], [/(extra|ultra)bold/, 800], [/black|heavy/, 900], [/bold/, 700],
];

/** Stilname („Semi Bold Italic“, „SemiBold“, „Regular“) → Gewicht und kursiv */
export function parseStyle(style: string, weight?: number): { weight: number; italic: boolean } {
  const s = style.toLowerCase().replace(/[\s_-]+/g, "");
  const italic = /italic|oblique/.test(s);
  if (weight) return { weight, italic };
  for (const [re, w] of WEIGHTS) if (re.test(s)) return { weight: w, italic };
  return { weight: 400, italic };
}

const STYLE_NAME: Record<number, string> = { 100: "Thin", 200: "Extra Light", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semi Bold", 700: "Bold", 800: "Extra Bold", 900: "Black" };
/** Gewicht + kursiv → Stilname wie in Figma („Semi Bold Italic“) */
export function styleName(weight: number, italic: boolean): string {
  const base = STYLE_NAME[Math.round(weight / 100) * 100] ?? "Regular";
  return italic ? (base === "Regular" ? "Italic" : `${base} Italic`) : base;
}

const norm = (family: string) => family.toLowerCase().replace(/\s+/g, " ").trim();

/** Schriftdaten lesen (TTF, OTF, WOFF); liefert Familie, Stil und Gewicht aus der Namenstabelle. */
export function readFont(bytes: ArrayBuffer | Uint8Array): { info: FontInfo; font: Font } {
  const buf = bytes instanceof Uint8Array ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer : bytes;
  const font = parse(buf);
  const n = font.names["windows"] ?? font.names["macintosh"] ?? font.names["unicode"] ?? {};
  const pick = (...keys: string[]) => { for (const k of keys) { const v = (n as unknown as Record<string, Record<string, string> | undefined>)[k]; const s = v?.["en"] ?? (v ? Object.values(v)[0] : undefined); if (s) return s; } return undefined; };
  const family = pick("typographicFamily", "preferredFamily", "fontFamily") ?? "Unbekannt";
  const sub = pick("typographicSubfamily", "preferredSubfamily", "fontSubfamily") ?? "Regular";
  const os2 = font.tables.os2;
  const parsed = parseStyle(sub, os2?.usWeightClass);
  const italic = parsed.italic || !!((os2?.fsSelection ?? 0) & 1);
  return { info: { family, style: styleName(parsed.weight, italic), weight: parsed.weight, italic }, font };
}

/**
 * Sammlung geladener Schriften. `resolve` sucht die passende Schnittvariante; fehlt die Familie,
 * wird die Ersatzfamilie genommen (Standard: Inter) und `exact` ist false.
 */
export class FontLibrary {
  private faces: FontFace[] = [];
  constructor(public fallbackFamily = "Inter") {}

  add(bytes: ArrayBuffer | Uint8Array, override?: Partial<FontInfo>): FontFace {
    const { info, font } = readFont(bytes);
    const i = { ...info, ...override };
    const key = `${norm(i.family).replace(/[^a-z0-9]+/g, "-")}-${i.weight}${i.italic ? "i" : ""}`;
    const axes = fontAxes(font);
    const face: FontFace = { ...i, key, font, ...(axes.length ? { axes } : {}) };
    this.faces = [...this.faces.filter((f) => f.key !== key), face];
    return face;
  }

  has(family: string) { return this.faces.some((f) => norm(f.family) === norm(family)); }
  list(): FontInfo[] { return this.faces.map(({ family, style, weight, italic }) => ({ family, style, weight, italic })); }

  resolve(family: string, style: string, weight?: number): { face: FontFace; exact: boolean } | undefined {
    const want = parseStyle(style, weight);
    const pickIn = (fam: string) => {
      const list = this.faces.filter((f) => norm(f.family) === norm(fam));
      if (!list.length) return undefined;
      return list.reduce((best, f) => (score(f, want) < score(best, want) ? f : best));
    };
    const exact = pickIn(family);
    if (exact) return { face: exact, exact: (exact.weight === want.weight || coversWeight(exact, want.weight)) && exact.italic === want.italic };
    const fb = pickIn(this.fallbackFamily) ?? this.faces[0];
    return fb ? { face: fb, exact: false } : undefined;
  }
}
/** Variable Schrift, deren Gewichtsachse das Gewicht abdeckt */
const coversWeight = (f: FontFace, weight: number) => !!f.axes?.some((a) => a.tag === "wght" && weight >= a.min && weight <= a.max);
const score = (f: FontFace, w: { weight: number; italic: boolean }) => (coversWeight(f, w.weight) ? 0 : Math.abs(f.weight - w.weight)) + (f.italic === w.italic ? 0 : 1000);

export type TextInput = NonNullable<Node["text"]>;

export interface LayoutResult {
  derived: DerivedText;
  /** neue Glyphen-Pfade (Em-Einheiten, y nach oben) für `doc.paths` */
  paths: Record<string, string>;
  /** Größe des Knotens nach automatischer Größenanpassung */
  size: Vec2;
  /** verwendete Schrift; `exact` false = Ersatzschrift */
  font: { family: string; style: string; exact: boolean };
  lines: number;
  /** Zeichen, für die die Schrift keine Glyphe hat (z. B. Arabisch in einer lateinischen Schrift) */
  missing: number;
  /** Schreibrichtung, mit der gesetzt wurde */
  direction: "ltr" | "rtl";
  /** Zeilen mit Zeichengrenzen (für Cursor und Markierung beim Bearbeiten, ⓘ caret.ts) */
  caret: CaretLine[];
  /**
   * Text auf Pfad: `caret` beschreibt dann die gerade Zeile (x ab Textanfang); `start` ist der Textanfang entlang
   * des Pfads, `shift` der Versatz der Grundlinie quer zum Pfad (ⓘ textPathPoint), `bounds` umfasst Pfad und Glyphen
   */
  onPath?: { start: number; shift: number; bounds: { x: number; y: number; w: number; h: number } };
}

/**
 * Gesetzte Zeile für Cursor und Markierung: Zeichen [a, b) im Quelltext (ohne Leerzeichen am Zeilenende),
 * Oberkante und Höhe der Zeile, Grundlinie und `xs[k]` = x der Grenze vor Zeichen a + k (k = 0 … b − a) – genau wie
 * die Glyphen gesetzt sind (Abschnitte mit eigener Schrift und Größe, Listeneinzug, Ausrichtung, Blocksatz).
 */
export interface CaretLine { a: number; b: number; top: number; height: number; baseline: number; xs: number[] }

const r5 = (n: number) => Math.round(n * 1e5) / 1e5;

function glyphPathData(font: Font, commands: PathCommand[]): string {
  const s = 1 / font.unitsPerEm;
  let d = "";
  for (const c of commands) {
    if (c.type === "Z") { d += "Z"; continue; }
    if (c.type === "C") d += `C${r5(c.x1! * s)} ${r5(c.y1! * s)} ${r5(c.x2! * s)} ${r5(c.y2! * s)} ${r5(c.x! * s)} ${r5(c.y! * s)}`;
    else if (c.type === "Q") d += `Q${r5(c.x1! * s)} ${r5(c.y1! * s)} ${r5(c.x! * s)} ${r5(c.y! * s)}`;
    else d += `${c.type}${r5(c.x! * s)} ${r5(c.y! * s)}`;
  }
  return d;
}

function applyCase(text: string, c: TextStyle["textCase"], before?: string): string {
  if (c === "upper") return text.toLocaleUpperCase("de");
  if (c === "lower") return text.toLocaleLowerCase("de");
  if (c === "title") {
    // Wortanfang auch über Abschnittsgrenzen erkennen
    const pre = before === undefined || /\s/.test(before) ? "" : "x";
    return (pre + text).replace(/(^|\s)(\p{L})/gu, (_, a: string, b: string) => a + b.toLocaleUpperCase("de")).slice(pre.length);
  }
  return text;
}

/**
 * Glyphen eines Textstücks in Schrifteinheiten: Zeichen → Glyphe (cmap), eingeschaltete OpenType-Features
 * (einfache Ersetzungen wie tnum/ss01/case/zero sowie Ligaturen dlig/liga) und Kerning (GPOS bzw. kern; `kern: false`
 * schaltet es ab). Standard-Ligaturen werden nicht automatisch angewandt – opentype.js kann nicht alle
 * Substitutionen (z. B. in Inter) und für UI-Schriften sind sie kaum sichtbar.
 * `ci`: Index des Codepoints im Textstück, aus dem die Glyphe stammt (bei Ligaturen der erste).
 */
interface Shaped { glyph: Glyph; x: number; end: number; ci: number }
const glyphCache = new WeakMap<Font, Map<string, Glyph>>();
interface FeatureMaps { single: Map<number, number>; ligs: { sub: number[]; by: number }[] }
const featureCache = new WeakMap<Font, Map<string, FeatureMaps>>();
const LIGATURE_TAGS = new Set(["liga", "dlig", "hlig", "clig"]);

function featureMaps(font: Font, features: Record<string, boolean> | undefined): FeatureMaps | undefined {
  const tags = Object.entries(features ?? {}).filter(([t, on]) => on && t !== "kern").map(([t]) => t).sort();
  if (!tags.length || !font.substitution) return undefined;
  const key = tags.join(",");
  let byFont = featureCache.get(font);
  if (!byFont) featureCache.set(font, (byFont = new Map()));
  let maps = byFont.get(key);
  if (maps) return maps;
  maps = { single: new Map(), ligs: [] };
  for (const tag of tags) {
    for (const script of ["latn", "DFLT"]) {
      try {
        if (LIGATURE_TAGS.has(tag)) {
          const l = font.substitution.getLigatures(tag, script, "dflt");
          if (l.length) { maps.ligs.push(...l); break; }
        } else {
          const l = font.substitution.getSingle(tag, script, "dflt");
          if (l.length) { for (const x of l) if (!maps.single.has(x.sub)) maps.single.set(x.sub, x.by); break; }
        }
      } catch { /* Feature nicht lesbar */ }
    }
  }
  maps.ligs.sort((x, y) => y.sub.length - x.sub.length);
  byFont.set(key, maps);
  return maps;
}

// ---------- Arabisch: Anschlussformen (init/medi/fina/isol aus GSUB) ----------

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
/** verbinden nur nach rechts (zum vorigen Buchstaben) */
const RIGHT_JOINING = new Set([..."\u0622\u0623\u0624\u0625\u0627\u0629\u062F\u0630\u0631\u0632\u0648\u0671\u0672\u0673\u0675\u0676\u0677\u0688\u0689\u068A\u068B\u068C\u068D\u068E\u068F\u0690\u0691\u0692\u0693\u0694\u0695\u0696\u0697\u0698\u0699\u06C0\u06C3\u06C4\u06C5\u06C6\u06C7\u06C8\u06C9\u06CA\u06CB\u06CD\u06CF\u06D2\u06D3\u06D5\u06EE\u06EF"]);
const NON_JOINING = new Set([..."\u0621\u0640"]);
/** Vokalzeichen und andere Zeichen ohne eigene Anschlussform */
const TRANSPARENT = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED]/;
const joinType = (ch: string | undefined): "D" | "R" | "U" | "T" => {
  if (!ch || !ARABIC.test(ch)) return "U";
  if (TRANSPARENT.test(ch)) return "T";
  if (RIGHT_JOINING.has(ch)) return "R";
  if (NON_JOINING.has(ch)) return "U";
  return (ch >= "\u0620" && ch <= "\u064A") || (ch >= "\u066E" && ch <= "\u06D3") || (ch >= "\u06FA" && ch <= "\u06FF") || (ch >= "\u0750" && ch <= "\u077F") || (ch >= "\u08A0" && ch <= "\u08C9") ? "D" : "U";
};
const formCache = new WeakMap<Font, Record<string, Map<number, number>>>();
function arabicForms(font: Font): Record<string, Map<number, number>> {
  let f = formCache.get(font);
  if (f) return f;
  f = {};
  for (const tag of ["isol", "init", "medi", "fina"]) {
    const m = new Map<number, number>();
    try { for (const x of font.substitution?.getSingle(tag, "arab", "dflt") ?? []) if (!m.has(x.sub)) m.set(x.sub, x.by); } catch { /* keine GSUB-Daten */ }
    f[tag] = m;
  }
  formCache.set(font, f);
  return f;
}
/** Form je Zeichen (Index im Codepoint-Feld) */
function arabicJoining(chars: string[]): (string | undefined)[] {
  const types = chars.map(joinType);
  const out: (string | undefined)[] = new Array(chars.length).fill(undefined);
  const prev = (i: number) => { for (let k = i - 1; k >= 0; k--) if (types[k] !== "T") return types[k]; return "U"; };
  const next = (i: number) => { for (let k = i + 1; k < types.length; k++) if (types[k] !== "T") return types[k]; return "U"; };
  types.forEach((t, i) => {
    if (t !== "D" && t !== "R") return;
    const joinsPrev = prev(i) === "D";
    const joinsNext = t === "D" && (next(i) === "D" || next(i) === "R");
    out[i] = joinsPrev && joinsNext ? "medi" : joinsPrev ? "fina" : joinsNext ? "init" : "isol";
  });
  return out;
}

const varCache = new WeakMap<Font, Map<string, Glyph>>();
/** Glyphe in der Variation (Umriss und Vorschub), zwischengespeichert je Schrift, Koordinaten und Glyphe */
function varied(font: Font, g: Glyph, v: { coords: Record<string, number>; key: string } | undefined): Glyph {
  if (!v || invisibleGlyphs.has(g)) return g;
  let m = varCache.get(font);
  if (!m) varCache.set(font, (m = new Map()));
  const k = `${v.key}|${g.index}`;
  let out = m.get(k);
  if (!out) {
    try { out = (font as unknown as { variation: { getTransform(g: Glyph, c: Record<string, number>): Glyph } }).variation.getTransform(g, v.coords); }
    catch { out = g; }
    m.set(k, out);
  }
  return out;
}

/**
 * Ersatz für UI-Zeichen, die vielen Schriften fehlen (z. B. Inter): ähnliche Zeichen derselben Schrift statt eines
 * leeren Kästchens; Varianten-Selektoren und Verbinder (Emoji-Darstellung) sind unsichtbar und ohne Breite.
 */
export const GLYPH_SUBSTITUTES: Record<string, string[]> = {
  "✕": ["×", "x"], "✖": ["×", "x"], "⨯": ["×", "x"], "✗": ["×"], "✘": ["✗", "×"], "❌": ["×"], "╳": ["×"],
  "⋯": ["…"], "⋮": ["⁝", "︙", ":"], "⋰": ["…"], "⋱": ["…"],
  "✔": ["✓"], "✅": ["✓"], "☑": ["✓"], "✚": ["+"], "＋": ["+"], "➕": ["+"], "➖": ["−", "-"], "－": ["−", "-"],
  "◉": ["●"], "⦿": ["●"], "⚫": ["●"], "⚪": ["○"], "❤": ["♥"], "⭐": ["★"], "➜": ["→"], "➔": ["→"], "⟶": ["→"], "⟵": ["←"],
  "〈": ["‹"], "〉": ["›"], "❮": ["‹"], "❯": ["›"], "▸": ["▶", "›"], "◂": ["◀", "‹"],
  // kleine Dreiecke und Aufklapp-Zeichen (Inter hat nur die großen) – sonst erscheint ein Ersatzkasten
  "▾": ["▼", "⌄", "˅", "v"], "▴": ["▲", "⌃", "˄", "^"], "▿": ["▽", "▼", "⌄"], "▵": ["△", "▲", "⌃"], "▹": ["▷", "▶", "›"], "◃": ["◁", "◀", "‹"],
  "⏷": ["▼", "⌄"], "⏶": ["▲", "⌃"], "⏵": ["▶", "›"], "⏴": ["◀", "‹"], "∨": ["˅", "v"], "∧": ["˄", "^"], "⌵": ["⌄", "˅"],
  "☰": ["≡", "="], "≡": ["="], "⁝": [":"], "▫": ["□"], "ℹ": ["i"], "🛈": ["ℹ", "i"],
};
const invisibleGlyphs = new WeakSet<Glyph>();
const INVISIBLE = /^[\u200B-\u200D\u2060\uFE00-\uFE0F]$/;

function glyphFor(font: Font, ch: string): Glyph {
  const g = font.charToGlyph(ch);
  if (g.index !== 0) return g;
  if (INVISIBLE.test(ch)) { const z = { index: g.index, name: "", unicode: undefined, advanceWidth: 0, path: { commands: [] } } as unknown as Glyph; invisibleGlyphs.add(z); return z; }
  for (const alt of GLYPH_SUBSTITUTES[ch] ?? []) {
    const a = font.charToGlyph(alt);
    if (a.index !== 0) return a;
  }
  return g;
}

function shape(face: FontFace, str: string, features?: Record<string, boolean>, variation?: { coords: Record<string, number>; key: string }): Shaped[] {
  const font = face.font;
  let cache = glyphCache.get(font);
  if (!cache) glyphCache.set(font, (cache = new Map()));
  let list: { g: Glyph; ci: number }[] = [];
  let ci = 0;
  for (const ch of str) {
    let g = cache.get(ch);
    if (!g) { g = glyphFor(font, ch); cache.set(ch, g); }
    list.push({ g, ci: ci++ });
  }
  if (ARABIC.test(str)) {
    const forms = arabicJoining(Array.from(str));
    const maps = arabicForms(font);
    list = list.map((x) => { const tag = forms[x.ci]; const by = tag ? maps[tag]?.get(x.g.index) : undefined; return by === undefined ? x : { g: font.glyphs.get(by), ci: x.ci }; });
  }
  const maps = featureMaps(font, features);
  if (maps) {
    if (maps.single.size) list = list.map((x) => { const by = maps.single.get(x.g.index); return by === undefined ? x : { g: font.glyphs.get(by), ci: x.ci }; });
    if (maps.ligs.length) {
      const out: typeof list = [];
      for (let i = 0; i < list.length;) {
        const lig = maps.ligs.find((l) => l.sub.every((gi, k) => list[i + k]?.g.index === gi));
        if (lig) { out.push({ g: font.glyphs.get(lig.by), ci: list[i]!.ci }); i += lig.sub.length; } else out.push(list[i++]!);
      }
      list = out;
    }
  }
  const kern = features?.["kern"] !== false;
  const out: Shaped[] = [];
  let x = 0;
  let prev: Glyph | undefined;
  if (variation) list = list.map((x) => ({ g: varied(font, x.g, variation), ci: x.ci }));
  for (const { g, ci: c } of list) {
    if (prev && kern) { try { x += font.getKerningValue(prev, g); } catch { /* Kerning-Tabelle nicht lesbar */ } }
    const end = x + (g.advanceWidth ?? 0);
    out.push({ glyph: g, x, end, ci: c });
    x = end;
    prev = g;
  }
  return out;
}

const ROMAN: [number, string][] = [[10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
const roman = (n: number) => { let s = ""; for (const [v, r] of ROMAN) while (n >= v) { s += r; n -= v; } return s; };
const alpha = (n: number) => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + ((n - 1) % 26)) + s; return s; };
/** Listenzeichen je Ebene (wie Figma: •/◦/▪ bzw. 1./a./i.) */
export function listMarker(type: "ordered" | "unordered", level: number, n: number): string {
  const l = (level - 1) % 3;
  if (type === "unordered") return ["•", "◦", "▪"][l]!;
  return `${l === 0 ? n : l === 1 ? alpha(n) : roman(n)}.`;
}

/** Zeilenhöhe in px; „auto“ und Prozentwerte rundet Figma auf ganze Pixel */
export function lineHeightPx(style: TextStyle, font: Font): number {
  const lh = style.lineHeight;
  if (lh.unit === "px") return lh.value;
  if (lh.unit === "percent") return Math.round((lh.value / 100) * style.fontSize);
  const gap = font.tables.hhea?.lineGap ?? 0;
  return Math.round(((font.ascender - font.descender + gap) / font.unitsPerEm) * style.fontSize * (lh.value || 1));
}

/**
 * Text setzen. `size` ist die aktuelle Knotengröße (für feste Breite/Höhe); das Ergebnis enthält die neue Größe.
 * `existingPaths` verhindert, dass bekannte Glyphen erneut in `paths` landen.
 * Style Runs: jeder Abschnitt hat eigene Schrift, Größe, Laufweite, Schreibweise und Linie; die Zeilenhöhe einer
 * Zeile ist die größte ihrer Abschnitte. Glyphen tragen dann `char` (für die Füllung je Abschnitt).
 */
// ---------- Rechts nach links ----------

const STRONG_RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const STRONG_LTR = /[\p{L}]/u;
const DIGIT = /[\p{Nd}]/u;

/** Richtung nach dem ersten starken Zeichen (Unicode-Bidi-Regel P2) */
export function detectDirection(text: string): "ltr" | "rtl" {
  for (const ch of text) {
    if (STRONG_RTL.test(ch)) return "rtl";
    if (STRONG_LTR.test(ch)) return "ltr";
  }
  return "ltr";
}

/**
 * Zeile in einem RTL-Absatz umordnen (vereinfachter Bidi-Algorithmus): alle Glyphen an der Zeile spiegeln, danach
 * Folgen lateinischer Wörter und Ziffern (samt Leer- und Satzzeichen dazwischen) wieder links nach rechts.
 */
function reorderRtl(glyphs: DerivedText["glyphs"], line: { gi: number; w: number; char: number }[], chars: string, left: number, right: number, deco: { x0: number; x1: number }[], decoStart: number) {
  if (!line.length) return;
  const flip = (x: number, w: number, a: number, b: number) => a + b - (x + w);
  for (const g of line) glyphs[g.gi]!.x = flip(glyphs[g.gi]!.x, g.w, left, right);
  for (let i = decoStart; i < deco.length; i++) { const d = deco[i]!; const x0 = flip(d.x0, d.x1 - d.x0, left, right); d.x1 = x0 + (d.x1 - d.x0); d.x0 = x0; }
  // Läufe in logischer Reihenfolge: LTR = starke lateinische Zeichen/Ziffern, verbunden über neutrale Zeichen
  const kind = (c: number) => { const ch = chars[c] ?? ""; return STRONG_RTL.test(ch) ? "R" : STRONG_LTR.test(ch) || DIGIT.test(ch) ? "L" : "N"; };
  let i = 0;
  while (i < line.length) {
    if (kind(line[i]!.char) !== "L") { i++; continue; }
    let j = i, lastL = i;
    while (j + 1 < line.length && kind(line[j + 1]!.char) !== "R") { j++; if (kind(line[j]!.char) === "L") lastL = j; }
    const run = line.slice(i, lastL + 1);
    if (run.length > 1) {
      const a = Math.min(...run.map((g) => glyphs[g.gi]!.x)), b = Math.max(...run.map((g) => glyphs[g.gi]!.x + g.w));
      for (const g of run) glyphs[g.gi]!.x = flip(glyphs[g.gi]!.x, g.w, a, b);
    }
    i = lastL + 1;
  }
}

export function layoutText(lib: FontLibrary, text: TextInput, size: Vec2, existingPaths?: Record<string, string>): LayoutResult {
  if (text.path) return layoutOnPath(lib, text, size, existingPaths);
  return layoutLines(lib, text, size, existingPaths).result;
}

/**
 * Text auf Pfad (Welle 17.4): als eine gerade Zeile setzen (Umbrüche werden zu Leerzeichen, Unter- und
 * Durchstreichen entfällt), dann jede Glyphe auf den Pfad legen. Die Größe des Knotens bleibt, wie sie ist –
 * der Editor legt Ursprung und Größe danach auf `onPath.bounds`.
 */
function layoutOnPath(lib: FontLibrary, text: TextInput, size: Vec2, existingPaths?: Record<string, string>): LayoutResult {
  const tp = text.path!;
  const { path: _p, truncate: _t, maxLines: _m, paragraphs: _ps, ...rest } = text;
  const flat: TextInput = {
    ...rest,
    characters: text.characters.replace(/\r\n|[\n\r\u2028\u2029]/g, (m) => " ".repeat(m.length)),
    autoResize: "width-and-height",
    style: { ...text.style, textAlign: "left", textDecoration: undefined },
    ...(text.runs ? { runs: text.runs.map((r) => (r.style?.textDecoration ? { ...r, style: { ...r.style, textDecoration: undefined } } : r)) } : {}),
  };
  const { result, advances, ascent, descent } = layoutLines(lib, flat, size, existingPaths);
  const keep = result.derived.glyphs.map((g, i) => ({ g, w: advances[i] ?? 0 })).filter((x) => !x.g.pathId.startsWith("t:rect:"));
  const line = result.caret[0];
  const placed = placeOnPath({
    glyphs: keep.map((x) => x.g), advances: keep.map((x) => x.w), baseline: line?.baseline ?? ascent, ascent, descent,
    width: result.derived.layoutSize.x,
  }, tp, text.style.textAlign);
  return {
    ...result,
    derived: { glyphs: placed.glyphs, layoutSize: { x: r5(placed.bounds.w), y: r5(placed.bounds.h) } },
    size: { ...size },
    onPath: { start: placed.start, shift: placed.shift, bounds: placed.bounds },
  };
}

function layoutLines(lib: FontLibrary, text: TextInput, size: Vec2, existingPaths?: Record<string, string>): { result: LayoutResult; advances: number[]; ascent: number; descent: number } {
  const style = text.style;
  const resolved = lib.resolve(style.fontFamily, style.fontStyle, style.fontWeight);
  if (!resolved) throw new Error("Keine Schrift geladen");
  const chars = text.characters;
  const tagged = !!text.runs?.length;

  // Abschnitte mit aufgelöster Schrift und Maßen
  const segs = textSegments(text).map((sg) => {
    const st = sg.style;
    const face = (lib.resolve(st.fontFamily, st.fontStyle, st.fontWeight) ?? resolved).face;
    const fs = st.fontSize, scale = fs / face.font.unitsPerEm;
    return {
      start: sg.start, end: sg.end, style: st, face, fs, scale, variation: variationOf(face, st),
      spacing: st.letterSpacing.unit === "px" ? st.letterSpacing.value : (st.letterSpacing.value / 100) * fs,
      lh: lineHeightPx(st, face.font), asc: face.font.ascender * scale, desc: face.font.descender * scale,
    };
  });
  type Seg = (typeof segs)[number];
  const segAt = (i: number): Seg => segs.find((x) => i >= x.start && i < x.end) ?? segs[segs.length - 1]!;
  const wrap = text.autoResize !== "width-and-height";
  const maxW = wrap ? Math.max(1, size.x) : Infinity;

  /** Teilstücke eines Bereichs (je Abschnitt), mit Schreibweise und Glyphen */
  const pieces = (a: number, b: number) => {
    const out: { seg: Seg; start: number; glyphs: Shaped[]; width: number }[] = [];
    for (const seg of segs) {
      const pa = Math.max(a, seg.start), pb = Math.min(b, seg.end);
      if (pb <= pa) continue;
      const str = applyCase(chars.slice(pa, pb), seg.style.textCase, pa > 0 ? chars[pa - 1] : undefined);
      const glyphs = shape(seg.face, str, seg.style.fontFeatures, seg.variation);
      out.push({ seg, start: pa, glyphs, width: glyphs.length ? glyphs[glyphs.length - 1]!.end * seg.scale + seg.spacing * glyphs.length : 0 });
    }
    return out;
  };
  /** Breite eines Bereichs (ohne Laufweite nach dem letzten Zeichen) */
  const measure = (a: number, b: number) => {
    let w = 0, last = 0;
    for (const p of pieces(a, b)) if (p.glyphs.length) { w += p.width; last = p.seg.spacing; }
    return w - last;
  };
  const isSpace = (i: number) => /\s/.test(chars[i]!);
  const trimEnd = (a: number, b: number) => { while (b > a && isSpace(b - 1)) b--; return b; };
  const hasText = (a: number, b: number) => { for (let i = a; i < b; i++) if (!isSpace(i)) return true; return false; };
  const fits = (a: number, b: number, w: number) => measure(a, trimEnd(a, b)) <= w + 0.01;

  // Absätze mit Listenformat: Einzug, Listenzeichen (Zählung je Ebene, unterbrochen durch normale Absätze)
  interface Para { index: number; start: number; end: number; indent: number; marker?: string }
  const paras: Para[] = [];
  const counters: number[] = [];
  const breaks = new RegExp(PARAGRAPH_BREAK.source, "g");
  for (let ps = 0, index = 0; ; index++) {
    const m = breaks.exec(chars);
    const pe = m ? m.index : chars.length;
    const fmt = text.paragraphs?.[index];
    const para: Para = { index, start: ps, end: pe, indent: 0 };
    if (fmt?.list) {
      const level = Math.max(1, Math.min(9, fmt.level ?? 1));
      counters.length = level;
      counters[level - 1] = (counters[level - 1] ?? 0) + 1;
      const fs = segAt(ps).fs;
      para.indent = level * Math.round(fs * 1.5);
      para.marker = listMarker(fmt.list, level, fmt.list === "ordered" ? counters[level - 1]! : 1);
    } else counters.length = 0;
    paras.push(para);
    if (!m) break;
    ps = m.index + m[0].length;
  }

  // Absätze → Zeilen (wortweise, lange Wörter zeichenweise); Zeilen als Bereiche im Quelltext
  interface Line { a: number; b: number; para: Para; first: boolean; last: boolean; ellipsis?: boolean }
  const lines: Line[] = [];
  for (const para of paras) {
    const n0 = lines.length;
    const push = (a: number, b: number) => lines.push({ a, b, para, first: lines.length === n0, last: false });
    const w = maxW - para.indent;
    if (!wrap) push(para.start, para.end);
    else {
      let ls = para.start, le = para.start;
      // Wörter; nach Bindestrichen darf umbrochen werden (UAX #14: nicht vor Ziffern, nicht am Wortanfang)
      const tokens = /[^\s\-\u2010\u2013]+[\-\u2010\u2013]+(?=[^\s\d\-\u2010\u2013])|\S+|\s+/g;
      const str = chars.slice(para.start, para.end);
      for (let t = tokens.exec(str); t; t = tokens.exec(str)) {
        const ts = para.start + t.index, te = ts + t[0].length;
        if (/^\s+$/.test(t[0])) { le = te; continue; }
        if (hasText(ls, le) && !fits(ls, te, w)) { push(ls, trimEnd(ls, le)); ls = le = ts; }
        if (fits(ls, te, w)) { le = te; continue; }
        // Wort passt allein nicht in die Zeile: zeichenweise umbrechen
        for (let c = ts; c < te;) {
          const ce = c + (chars.codePointAt(c)! > 0xffff ? 2 : 1);
          if (hasText(ls, le) && !fits(ls, ce, w)) { push(ls, trimEnd(ls, le)); ls = le = c; }
          le = ce;
          c = ce;
        }
      }
      push(ls, trimEnd(ls, le));
    }
    lines[lines.length - 1]!.last = true;
  }
  const lastPara = paras[paras.length - 1]!.index;
  const pSpacing = text.paragraphSpacing ?? 0;

  // Zeilenmaße: größte Zeilenhöhe; Grundlinie nach dem größten Abschnitt; Absatzabstand nach dem letzten Zeilen eines Absatzes
  const lineMetrics = (l: Line) => {
    const { a, b } = l;
    const inLine = b > a ? segs.filter((x) => x.start < b && x.end > a) : [segAt(a > 0 && a >= chars.length ? a - 1 : a)];
    const lh = Math.max(...inLine.map((x) => x.lh));
    const main = inLine.reduce((m, x) => (x.fs > m.fs ? x : m));
    return { lh, asc: main.asc, desc: main.desc, width: measure(a, b) + l.para.indent, after: l.last && l.para.index < lastPara ? pSpacing : 0 };
  };

  // Kürzen: höchstens maxLines Zeilen bzw. was in die feste Höhe passt; letzte sichtbare Zeile endet mit „…“
  const truncate = !!text.truncate || text.autoResize === "truncate";
  let cut = false;
  if (truncate && text.maxLines && lines.length > text.maxLines) { lines.length = Math.max(1, text.maxLines); cut = true; }
  let metrics = lines.map(lineMetrics);
  if (truncate && (text.autoResize === "none" || text.autoResize === "truncate")) {
    let h = 0, keep = 0;
    for (const m of metrics) { if (keep > 0 && h + m.lh > size.y + 0.5) break; h += m.lh + m.after; keep++; }
    if (keep < lines.length) { lines.length = keep; metrics = metrics.slice(0, keep); cut = true; }
  }
  const ellipsisPiece = (at: number) => {
    const seg = segAt(Math.max(0, at - 1));
    const glyphs = shape(seg.face, "…", seg.style.fontFeatures, seg.variation);
    return { seg, glyphs, width: glyphs.length ? glyphs[glyphs.length - 1]!.end * seg.scale : 0 };
  };
  if (cut && lines.length) {
    const l = lines[lines.length - 1]!;
    const avail = maxW - l.para.indent;
    const ell = ellipsisPiece(l.b);
    let b = l.b;
    while (b > l.a && measure(l.a, b) + ell.width > avail + 0.01) {
      b -= b - 1 > l.a && /[\uDC00-\uDFFF]/.test(chars[b - 1]!) ? 2 : 1;
      b = trimEnd(l.a, b);
    }
    l.b = b;
    l.ellipsis = true;
    l.last = true;
    const m = lineMetrics(l);
    metrics[metrics.length - 1] = { ...m, width: m.width + ell.width, after: 0 };
  }
  if (metrics.length) metrics[metrics.length - 1]!.after = 0;

  const contentW = Math.max(0, ...metrics.map((m) => m.width));
  const contentH = metrics.reduce((sum, m) => sum + m.lh + m.after, 0);
  const outSize: Vec2 = text.autoResize === "width-and-height"
    ? { x: Math.max(1, Math.ceil(contentW)), y: Math.max(1, Math.ceil(contentH)) }
    : text.autoResize === "height" ? { x: size.x, y: Math.max(1, Math.ceil(contentH)) } : { ...size };

  const va = style.verticalAlign ?? "top";
  const top0 = text.autoResize === "none" || text.autoResize === "truncate"
    ? (va === "center" ? (outSize.y - contentH) / 2 : va === "bottom" ? outSize.y - contentH : 0) : 0;

  const glyphs: DerivedText["glyphs"] = [];
  /** Vorschub je Glyphe (für Text auf Pfad: Mitte der Glyphe) */
  const advances: number[] = [];
  const paths: Record<string, string> = {};
  const rtl = (text.direction ?? detectDirection(chars)) === "rtl";
  let missing = 0;
  /** Glyphen der aktuellen Zeile: Index in `glyphs`, Vorschub, Zeichen (für die Umordnung bei RTL) */
  let lineGlyphs: { gi: number; w: number; char: number }[] = [];
  const deco: { x0: number; x1: number; y: number; seg: Seg; char: number }[] = [];
  const emit = (seg: Seg, sg: Shaped, x: number, y: number, char: number, w = 0) => {
    const cmds = sg.glyph.path.commands;
    if (sg.glyph.index === 0 && !/\s/.test(chars[char] ?? " ") && !INVISIBLE.test(chars[char] ?? "")) missing++;
    if (!cmds.length) return;
    lineGlyphs.push({ gi: glyphs.length, w, char });
    advances[glyphs.length] = w;
    const id = `t:${seg.face.key}${seg.variation ? `~${seg.variation.key}` : ""}:${sg.glyph.index}`;
    if (!existingPaths?.[id] && !paths[id]) paths[id] = glyphPathData(seg.face.font, cmds);
    glyphs.push({ pathId: id, x: r5(x), y: r5(y), fontSize: seg.fs, ...(tagged ? { char } : {}) });
  };
  let lineTop = top0;
  const caret: CaretLine[] = [];
  lines.forEach((line, i) => {
    const { a, b, para } = line;
    const { lh, asc, desc, width: w, after } = metrics[i]!;
    const align = style.textAlign ?? "left";
    const free = outSize.x - w;
    const x0 = para.indent + (align === "center" ? free / 2 : align === "right" ? free : 0);
    lineGlyphs = [];
    const baseline = lineTop + (lh - (asc - desc)) / 2 + asc;
    // Listenzeichen rechtsbündig vor dem Einzug
    if (line.first && para.marker) {
      const seg = segAt(para.start < chars.length ? para.start : Math.max(0, para.start - 1));
      const mg = shape(seg.face, para.marker, seg.style.fontFeatures, seg.variation);
      const mw = mg.length ? mg[mg.length - 1]!.end * seg.scale : 0;
      const mx = x0 - seg.fs * 0.3 - mw;
      for (const g of mg) emit(seg, g, mx + g.x * seg.scale, baseline, para.start);
    }
    let pen = x0;
    const decoStart = deco.length;
    const ps = pieces(a, b);
    // Zeichengrenzen der Zeile (NaN = Zeichen ohne eigene Glyphe, z. B. in einer Ligatur; wird unten aufgefüllt)
    const xs: number[] = new Array(b - a + 1).fill(NaN);
    let lastSpacing = 0;
    ps.forEach((p, pi) => {
      const { seg } = p;
      // Zeichenindex je Glyphe (bei geänderter Länge durch Schreibweise nur näherungsweise)
      const src = Array.from(chars.slice(p.start, Math.min(seg.end, b)));
      const offsets: number[] = [];
      for (let k = 0, o = p.start; k < src.length; k++) { offsets.push(o); o += src[k]!.length; }
      p.glyphs.forEach((sg, n) => {
        const gx = pen + sg.x * seg.scale + seg.spacing * n, c = offsets[Math.min(sg.ci, offsets.length - 1)] ?? p.start;
        if (Number.isNaN(xs[c - a])) xs[c - a] = gx;
        emit(seg, sg, gx, baseline, c, (sg.end - sg.x) * seg.scale + seg.spacing);
      });
      if (p.glyphs.length) lastSpacing = seg.spacing;
      const last = pi === ps.length - 1;
      if (seg.style.textDecoration && hasText(p.start, Math.min(seg.end, b))) deco.push({ x0: pen, x1: pen + p.width - (last ? seg.spacing : 0), y: baseline, seg, char: p.start });
      pen += p.width;
    });
    xs[b - a] = pen - lastSpacing;
    for (let k = 0; k < xs.length; k++) if (Number.isNaN(xs[k])) xs[k] = k ? xs[k - 1]! : x0;
    if (line.ellipsis) {
      const ell = ellipsisPiece(b);
      for (const g of ell.glyphs) emit(ell.seg, g, pen + g.x * ell.seg.scale, baseline, Math.max(0, b - 1), (g.end - g.x) * ell.seg.scale);
      pen += ell.width;
    }
    // Blocksatz: Restbreite auf die Wortzwischenräume verteilen (nicht in der letzten Absatzzeile, nicht bei „…“)
    if (align === "justify" && wrap && !line.last && !line.ellipsis && !rtl && free > 0) {
      const spaceBefore: number[] = [];
      let sp = 0;
      for (let c = a; c < b; c++) { spaceBefore.push(sp); if (chars[c] === " " || chars[c] === "\u00a0" || chars[c] === "\t") sp++; }
      if (sp > 0) {
        const extra = free / sp;
        const shift = (c: number) => extra * (c >= b ? sp : spaceBefore[Math.max(0, c - a)] ?? 0);
        for (const lg of lineGlyphs) { const g = glyphs[lg.gi]!; g.x = r5(g.x + shift(lg.char)); }
        for (let k = 0; k < xs.length; k++) xs[k] = xs[k]! + shift(a + k);
        for (let k = decoStart; k < deco.length; k++) {
          const d = deco[k]!, next = deco[k + 1]?.char ?? b;
          d.x0 += shift(d.char);
          d.x1 += shift(Math.max(d.char, next - 1));
        }
      }
    }
    if (rtl) reorderRtl(glyphs, lineGlyphs, chars, x0, pen, deco, decoStart);
    caret.push({ a, b, top: lineTop, height: lh, baseline, xs: xs.map(r5) });
    lineTop += lh + after;
  });

  // Unter-/Durchstreichen als Rechteck-Glyphe (Em-Einheiten relativ zur Grundlinie)
  for (const d of deco) {
    const font = d.seg.face.font, fs = d.seg.fs;
    const post = font.tables.post;
    const th = Math.max((post?.underlineThickness ?? font.unitsPerEm / 14) / font.unitsPerEm, 0.04);
    const pos = d.seg.style.textDecoration === "underline" ? (post?.underlinePosition ?? -font.unitsPerEm / 10) / font.unitsPerEm : 0.3;
    const w = (d.x1 - d.x0) / fs;
    const id = `t:rect:${r5(w)}:${r5(pos)}:${r5(th)}`;
    if (!existingPaths?.[id] && !paths[id]) paths[id] = `M0 ${r5(pos)}L${r5(w)} ${r5(pos)}L${r5(w)} ${r5(pos - th)}L0 ${r5(pos - th)}Z`;
    glyphs.push({ pathId: id, x: r5(d.x0), y: r5(d.y), fontSize: fs, ...(tagged ? { char: d.char } : {}) });
  }

  const first = metrics[0];
  return {
    result: {
      derived: { glyphs, layoutSize: { x: r5(contentW), y: r5(contentH) } },
      paths, size: outSize, lines: lines.length, missing, direction: rtl ? "rtl" : "ltr", caret,
      font: { family: resolved.face.family, style: resolved.face.style, exact: resolved.exact },
    },
    advances, ascent: first?.asc ?? segs[0]?.asc ?? 0, descent: first?.desc ?? segs[0]?.desc ?? 0,
  };
}

/** Standardstil für neue Texte */
export const DEFAULT_TEXT_STYLE: TextStyle = {
  fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 16, textAlign: "left", verticalAlign: "top",
  lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "percent" },
};
export { caretPos, indexAt, lineEdge, lineOf, moveLine, selectionRects, wordAt } from "./caret.ts";
export { collectionSize, extractFace, isCollection, postscriptName, singleFace } from "./collection.ts";
