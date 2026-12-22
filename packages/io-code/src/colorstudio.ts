/**
 * Farbstudio: Umrechnung sRGB ↔ OKLCH (Björn Ottosson), Gamut-Prüfung (sRGB, Display P3), Harmonien,
 * Tonleitern 50–950, Kontrastmatrix für Token-Paare (WCAG 2.2 und APCA) mit Korrekturvorschlägen.
 * Farben sind Moqli-Farben (sRGB 0…1); OKLCH als { l: 0…1, c: 0…~0.4, h: 0…360 }.
 */
import { modeValue, type Color, type MoqliDocument, type Variable } from "@moqli/model";
import { apcaContrast, contrastRatio } from "./a11y.ts";

export interface Oklch { l: number; c: number; h: number }

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.sign(v) * Math.abs(v) ** (1 / 2.4) - 0.055);

export function toOklch(c: Color): Oklch {
  const r = toLinear(c.r), g = toLinear(c.g), b = toLinear(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { l: L, c: C < 1e-4 ? 0 : C, h: C < 1e-4 ? 0 : H };
}

/** OKLCH → lineares sRGB (ungeklemmt; Werte außerhalb 0…1 liegen außerhalb des sRGB-Gamuts) */
function linearSrgb(o: Oklch): [number, number, number] {
  const hr = (o.h * Math.PI) / 180, A = o.c * Math.cos(hr), B = o.c * Math.sin(hr);
  const l = (o.l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (o.l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (o.l - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const EPS = 1e-4;
const inUnit = (v: number[]) => v.every((x) => x >= -EPS && x <= 1 + EPS);

export type Gamut = "srgb" | "p3" | "outside";

/** Kleinster Farbraum, in dem die Farbe darstellbar ist */
export function gamutOf(o: Oklch): Gamut {
  const [r, g, b] = linearSrgb(o);
  if (inUnit([r, g, b])) return "srgb";
  const p3 = [0.8224621 * r + 0.177538 * g, 0.0331941 * r + 0.9668058 * g, 0.0170827 * r + 0.0723974 * g + 0.9105199 * b];
  return inUnit(p3) ? "p3" : "outside";
}

/** OKLCH → sRGB; außerhalb des Gamuts wird die Buntheit verringert (Farbton und Helligkeit bleiben) */
export function fromOklch(o: Oklch, alpha = 1): Color {
  let lo = 0, hi = o.c, c = o.c;
  const l = Math.min(1, Math.max(0, o.l));
  if (gamutOf({ ...o, l }) !== "srgb") {
    for (let i = 0; i < 24; i++) { c = (lo + hi) / 2; if (gamutOf({ l, c, h: o.h }) === "srgb") lo = c; else hi = c; }
    c = lo;
  }
  const [r, g, b] = linearSrgb({ l, c, h: o.h }).map((v) => Math.min(1, Math.max(0, fromLinear(v)))) as [number, number, number];
  return { r, g, b, a: alpha };
}

export function hexOf(c: Color): string {
  const h = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

export function parseHex(s: string): Color | undefined {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return undefined;
  const x = m[1]!.length === 3 ? m[1]!.split("").map((ch) => ch + ch).join("") : m[1]!;
  const v = parseInt(x, 16);
  return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255, a: 1 };
}

export const oklchCss = (o: Oklch) => `oklch(${(o.l * 100).toFixed(1)}% ${o.c.toFixed(3)} ${o.h.toFixed(1)})`;

// ---------- Harmonien ----------

export type Harmony = "complementary" | "analogous" | "triadic" | "split" | "tetradic";
export const HARMONY_LABEL: Record<Harmony, string> = { complementary: "Komplementär", analogous: "Analog", triadic: "Triade", split: "Geteilt komplementär", tetradic: "Tetrade" };
const OFFSETS: Record<Harmony, number[]> = { complementary: [180], analogous: [-30, 30], triadic: [120, 240], split: [150, 210], tetradic: [90, 180, 270] };

/** Harmonische Farben zur Basis (gleiche Helligkeit und Buntheit, gedrehter Farbton im OKLCH-Farbkreis) */
export function harmony(base: Oklch, kind: Harmony): Oklch[] {
  return OFFSETS[kind].map((d) => ({ ...base, h: (((base.h + d) % 360) + 360) % 360 }));
}

// ---------- Tonleitern ----------

export const SCALE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
const SCALE_L = [0.975, 0.935, 0.875, 0.795, 0.705, 0.62, 0.54, 0.46, 0.385, 0.31, 0.24];

export interface ScaleStep { step: number; oklch: Oklch; color: Color; hex: string; gamut: Gamut; mapped: boolean; onWhite: number; onBlack: number; base: boolean }

/**
 * Tonleiter 50–950 um eine Basisfarbe: Die Stufe mit der nächsten Helligkeit trifft die Basis genau, die anderen
 * Stufen folgen einer festen Helligkeitskurve; die Buntheit nimmt zu den hellen und dunklen Enden hin ab.
 * Farben außerhalb von sRGB werden auf sRGB abgebildet (`mapped`), `gamut` nennt den Raum des Wunschwerts.
 */
export function tonalScale(baseColor: Color): ScaleStep[] {
  const base = toOklch(baseColor);
  let anchor = 0;
  for (let i = 1; i < SCALE_L.length; i++) if (Math.abs(SCALE_L[i]! - base.l) < Math.abs(SCALE_L[anchor]! - base.l)) anchor = i;
  const shift = base.l - SCALE_L[anchor]!;
  return SCALE_L.map((target, i) => {
    // Versatz zur Basis klingt zu den Enden hin aus, damit 50 hell und 950 dunkel bleiben
    const dist = Math.abs(i - anchor), span = i < anchor ? anchor : SCALE_L.length - 1 - anchor;
    const l = i === anchor ? base.l : target + shift * (span ? Math.max(0, 1 - dist / (span + 1)) : 0);
    const edge = Math.min(1, Math.abs(l - base.l) / 0.6);
    const c = base.c * (1 - 0.7 * edge * edge);
    const want: Oklch = { l, c, h: base.h };
    const gamut = gamutOf(want);
    const color = i === anchor ? { ...baseColor, a: 1 } : fromOklch(want);
    return {
      step: SCALE_STEPS[i]!, oklch: i === anchor ? base : toOklch(color), color, hex: hexOf(color), gamut, mapped: gamut !== "srgb",
      onWhite: contrastRatio(color, { r: 1, g: 1, b: 1, a: 1 }), onBlack: contrastRatio(color, { r: 0, g: 0, b: 0, a: 1 }), base: i === anchor,
    };
  });
}

// ---------- Kontrast ----------

export interface ColorToken { id: string; name: string; color: Color }
export interface ContrastPair { fg: string; bg: string; ratio: number; apca: number; level: "AAA" | "AA" | "AA-large" | "fail" }

const levelOf = (ratio: number): ContrastPair["level"] => (ratio >= 7 ? "AAA" : ratio >= 4.5 ? "AA" : ratio >= 3 ? "AA-large" : "fail");

/** Farbvariablen einer Collection in einem Mode (Aliase aufgelöst, Deckkraft auf Weiß verrechnet) */
export function colorTokens(doc: MoqliDocument, collectionId: string, modeId: string): ColorToken[] {
  const out: ColorToken[] = [];
  const resolve = (v: Variable, depth = 0): Color | undefined => {
    const val = modeValue(doc, v, modeId) ?? v.valuesByMode[doc.variableCollections[v.collectionId]?.defaultModeId ?? ""] ?? Object.values(v.valuesByMode)[0];
    if (val && typeof val === "object" && "alias" in val && depth < 16) {
      const t = doc.variables[String((val as { alias: unknown }).alias)];
      if (!t) return undefined;
      // Alias in eine andere Collection: dort deren Standard-Mode
      return t.collectionId === collectionId ? resolve(t, depth + 1) : (() => { const x = t.valuesByMode[doc.variableCollections[t.collectionId]?.defaultModeId ?? ""] ?? Object.values(t.valuesByMode)[0]; return x && typeof x === "object" && "r" in x ? x as Color : undefined; })();
    }
    return val && typeof val === "object" && "r" in val ? (val as Color) : undefined;
  };
  for (const v of Object.values(doc.variables)) {
    if (v.collectionId !== collectionId || v.type !== "color") continue;
    const c = resolve(v);
    if (!c) continue;
    const a = c.a ?? 1;
    out.push({ id: v.id, name: v.name, color: { r: c.r * a + (1 - a), g: c.g * a + (1 - a), b: c.b * a + (1 - a), a: 1 } });
  }
  return out.sort((x, y) => x.name.localeCompare(y.name, "de", { numeric: true }));
}

/** Kontrast aller Paare (Vordergrund × Hintergrund, ohne gleiche Token) */
export function contrastMatrix(fgs: ColorToken[], bgs: ColorToken[] = fgs): ContrastPair[] {
  const out: ContrastPair[] = [];
  for (const f of fgs) for (const b of bgs) {
    if (f.id === b.id) continue;
    const ratio = contrastRatio(f.color, b.color);
    out.push({ fg: f.id, bg: b.id, ratio, apca: apcaContrast(f.color, b.color), level: levelOf(ratio) });
  }
  return out;
}

/** Rolle aus dem Namen erraten: Text/Icon → Vordergrund, Hintergrund/Fläche → Hintergrund */
export function tokenRole(name: string): "fg" | "bg" | "any" {
  const n = name.toLowerCase();
  if (/(^|[/\-_ .])(text|fg|foreground|on-|icon|label|content|link|schrift)/.test(n)) return "fg";
  if (/(^|[/\-_ .])(bg|background|surface|hintergrund|fläche|canvas|fill|container|layer)/.test(n)) return "bg";
  return "any";
}

export interface ContrastFix {
  /** Vordergrund mit gleichem Farbton und gleicher Buntheit, nur heller bzw. dunkler – erreicht `target` */
  adjusted?: { color: Color; hex: string; ratio: number };
  /** andere Token mit ausreichendem Kontrast, die dem bisherigen Vordergrund am ähnlichsten sind */
  alternatives: { id: string; name: string; ratio: number }[];
}

/** Korrekturvorschlag für ein Paar mit zu wenig Kontrast (Standard: AA für normalen Text) */
export function suggestFix(fg: ColorToken, bg: ColorToken, candidates: ColorToken[], target = 4.5): ContrastFix {
  const o = toOklch(fg.color);
  let best: ContrastFix["adjusted"];
  // in beide Richtungen die kleinste Helligkeitsänderung suchen, die reicht
  for (const dir of [1, -1]) {
    for (let k = 1; k <= 100; k++) {
      const l = o.l + dir * k * 0.01;
      if (l < 0 || l > 1) break;
      const c = fromOklch({ ...o, l });
      const ratio = contrastRatio(c, bg.color);
      if (ratio >= target) { if (!best || Math.abs(toOklch(c).l - o.l) < Math.abs(toOklch(best.color).l - o.l)) best = { color: c, hex: hexOf(c), ratio }; break; }
    }
  }
  const dist = (c: Color) => { const x = toOklch(c); const dh = Math.min(Math.abs(x.h - o.h), 360 - Math.abs(x.h - o.h)) / 180; return Math.abs(x.l - o.l) + Math.abs(x.c - o.c) * 2 + (o.c > 0.02 && x.c > 0.02 ? dh : 0); };
  const alternatives = candidates
    .filter((c) => c.id !== fg.id && c.id !== bg.id && contrastRatio(c.color, bg.color) >= target)
    .sort((a, b) => dist(a.color) - dist(b.color)).slice(0, 3)
    .map((c) => ({ id: c.id, name: c.name, ratio: contrastRatio(c.color, bg.color) }));
  return { ...(best ? { adjusted: best } : {}), alternatives };
}

// ---------- Variablen ----------

export interface ScaleVariables { collection?: import("@moqli/model").VariableCollection; variables: Record<string, Variable> }

/**
 * Tonleiter als Farbvariablen „<name>/50“ … „<name>/950“ in eine Collection (vorhandene gleichnamige werden
 * aktualisiert). Modes, deren Name nach dunkel klingt, bekommen die gespiegelte Leiter (50 ↔ 950).
 */
export function scaleVariables(doc: MoqliDocument, scale: ScaleStep[], name: string, target: { collectionId: string } | { newCollection: string }, newId: () => string): ScaleVariables {
  let collection = "collectionId" in target ? doc.variableCollections[target.collectionId] : undefined;
  let created: ScaleVariables["collection"];
  if (!collection) {
    const mode = { id: `vm:${newId()}`, name: "Standard" };
    created = collection = { id: `vc:${newId()}`, name: "newCollection" in target ? target.newCollection : "Farben", modes: [mode], defaultModeId: mode.id };
  }
  const dark = (m: { name: string }) => /dunkel|dark|nacht|night/i.test(m.name);
  const variables: Record<string, Variable> = {};
  const clean = name.trim().replace(/\/+$/, "") || "farbe";
  scale.forEach((s, i) => {
    const vname = `${clean}/${s.step}`;
    const existing = Object.values(doc.variables).find((v) => v.collectionId === collection!.id && v.name === vname);
    const valuesByMode: Record<string, unknown> = { ...(existing?.valuesByMode ?? {}) };
    for (const m of collection!.modes) valuesByMode[m.id] = { ...(dark(m) ? scale[scale.length - 1 - i]! : s).color };
    variables[existing?.id ?? `v:${newId()}`] = { ...(existing ?? {}), id: existing?.id ?? "", name: vname, collectionId: collection!.id, type: "color", valuesByMode } as Variable;
  });
  for (const [id, v] of Object.entries(variables)) v.id = id;
  return { ...(created ? { collection: created } : {}), variables };
}
