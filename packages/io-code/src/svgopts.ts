/**
 * Hilfen für die SVG-Optionen der Export-Einstellung (Welle 14.3), wie in Figma unter „…“ an einer SVG-Zeile:
 * „Text als Pfade“ (aus → `<text>`), „id-Attribute“ aus Ebenennamen und „Konturen vereinfachen“ (Zahlen runden).
 */
import type { DerivedText, TextStyle } from "@moqli/model";

/**
 * IDs aus Ebenennamen: gültige XML-Namen (Leerzeichen und Sonderzeichen → „_“, vorne keine Ziffer), eindeutig mit
 * „_2“, „_3“ … Reservierte Namen (die internen IDs in `<defs>`) bekommen ebenfalls einen Zähler.
 */
export function layerIds(reserved: (id: string) => boolean = () => false): (name: string) => string {
  const used = new Set<string>();
  return (name) => {
    let base = name.normalize("NFC").trim().replace(/[^\p{L}\p{N}_.-]+/gu, "_").replace(/^_+|_+$/g, "") || "Ebene";
    if (!/^[\p{L}_]/u.test(base)) base = `_${base}`;
    let id = base, k = 1;
    while (used.has(id) || reserved(id)) id = `${base}_${++k}`;
    used.add(id);
    return id;
  };
}

export interface TextLine { text: string; x: number; y: number }

/**
 * Zeilen eines Textes für `<text>`/`<tspan>`: Glyphen nach Grundlinie gruppiert, die Zeichen der Reihe nach
 * zugeteilt (je Glyphe ein sichtbares Zeichen, Leerzeichen dazwischen; Zeilenumbrüche beenden die Zeile).
 * Passen Glyphen und Zeichen nicht zusammen (Ligaturen, Kürzung mit „…“), steht je Absatz eine Zeile an den
 * Grundlinien der Reihe nach.
 */
export function textLines(chars: string, glyphs: DerivedText["glyphs"]): TextLine[] {
  // Unter-/Durchstreichen sind Rechteck-Glyphen ohne Zeichen
  const real = glyphs.filter((g) => !g.pathId.startsWith("t:rect:"));
  const rows: { y: number; x: number; count: number }[] = [];
  for (const g of real) {
    const row = rows.find((r) => Math.abs(r.y - g.y) < 0.01);
    if (row) { row.count++; row.x = Math.min(row.x, g.x); } else rows.push({ y: g.y, x: g.x, count: 1 });
  }
  const list = Array.from(chars);
  const out: TextLine[] = [];
  let i = 0, ok = true;
  for (const row of rows) {
    let text = "", seen = 0;
    while (i < list.length && list[i] === "\n" && !text) i++;
    while (i < list.length && seen < row.count) {
      const c = list[i]!;
      if (c === "\n") break;
      text += c; i++;
      if (!/\s/.test(c)) seen++;
    }
    if (seen < row.count) { ok = false; break; }
    // weiche Umbrüche: Leerzeichen am Zeilenende gehören nicht in die nächste Zeile
    while (i < list.length && /[ \t ]/.test(list[i]!)) i++;
    out.push({ text: text.replace(/\s+$/, ""), x: row.x, y: row.y });
  }
  if (ok && !list.slice(i).some((c) => !/\s/.test(c))) return out;
  const paras = chars.split("\n");
  return rows.slice(0, paras.length).map((r, k) => ({ text: paras[k]!, x: r.x, y: r.y }));
}

/** Schreibweise wie im Satz (Großbuchstaben, Kleinbuchstaben, Wortanfänge groß) */
export function applyTextCase(s: string, c: TextStyle["textCase"]): string {
  if (c === "upper") return s.toLocaleUpperCase("de-DE");
  if (c === "lower") return s.toLocaleLowerCase("de-DE");
  if (c === "title") return s.replace(/(^|\s)(\p{L})/gu, (_, a: string, b: string) => a + b.toLocaleUpperCase("de-DE"));
  return s;
}

/** Schriftgewicht aus Stilnamen („Semibold Italic“ → 600), wenn keins angegeben ist */
export function fontWeightOf(style: Pick<TextStyle, "fontStyle" | "fontWeight">): number {
  if (style.fontWeight) return style.fontWeight;
  const s = style.fontStyle.toLowerCase().replace(/[\s-]/g, "");
  const table: [RegExp, number][] = [[/thin|hairline/, 100], [/extralight|ultralight/, 200], [/light/, 300], [/medium/, 500], [/semibold|demibold/, 600], [/extrabold|ultrabold/, 800], [/black|heavy/, 900], [/bold/, 700]];
  return table.find(([re]) => re.test(s))?.[1] ?? 400;
}

const ROUND_ATTRS = new Set(["d", "transform", "gradientTransform", "x", "y", "x1", "y1", "x2", "y2", "width", "height", "cx", "cy", "r", "stroke-width", "dx", "dy", "viewBox"]);

/** Zahlen in Geometrie-Attributen auf `digits` Nachkommastellen runden (Bilddaten, Farben, Deckkraft bleiben) */
export function roundSvgNumbers(svg: string, digits = 2): string {
  const f = 10 ** digits;
  const round = (v: string) => { const n = Math.round(Number(v) * f) / f; return String(Object.is(n, -0) ? 0 : n); };
  return svg.replace(/ ([a-zA-Z-]+)="([^"]*)"/g, (all, name: string, value: string) =>
    ROUND_ATTRS.has(name) && !value.startsWith("data:") && !value.startsWith("url(") ? ` ${name}="${value.replace(/-?(?:\d+\.\d+|\.\d+|\d+)(?:e[-+]?\d+)?/gi, round)}"` : all);
}
