/**
 * Style Runs: Abschnitte eines Textes mit eigenem Stil oder eigener Füllung.
 *
 * Runs halten nur Abweichungen vom Grundstil, liegen sortiert und überschneidungsfrei und werden zusammengelegt,
 * wenn Nachbarn gleich aussehen. Beim Tippen erben neue Zeichen den Stil des Zeichens davor (wie in Figma).
 */
import type { Node, Paint, ParagraphStyle, TextRun, TextStyle } from "./index.ts";

type Text = NonNullable<Node["text"]>;
export type RunStyle = NonNullable<TextRun["style"]>;

/** Absatzfelder gelten nur für den ganzen Text */
const PARAGRAPH = new Set(["textAlign", "verticalAlign"]);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const look = (r: TextRun) => JSON.stringify([r.style ?? {}, r.fills ?? null]);

/** Runs aufräumen: begrenzen, sortieren, Felder gleich dem Grundstil (und Füllungen gleich der Knotenfüllung) entfernen, leere weglassen, gleiche Nachbarn zusammenlegen */
export function normalizeRuns(runs: TextRun[] | undefined, length: number, base?: TextStyle, baseFills?: Paint[]): TextRun[] | undefined {
  if (!runs?.length) return undefined;
  const out: TextRun[] = [];
  for (const r0 of [...runs].sort((a, b) => a.start - b.start)) {
    const start = Math.max(0, Math.min(length, r0.start)), end = Math.max(start, Math.min(length, r0.end));
    if (end <= start) continue;
    const style: RunStyle = {};
    for (const [k, v] of Object.entries(r0.style ?? {})) {
      if (v === undefined || PARAGRAPH.has(k)) continue;
      if (base && same((base as unknown as Record<string, unknown>)[k], v)) continue;
      (style as Record<string, unknown>)[k] = v;
    }
    const fills = r0.fills && !(baseFills && same(r0.fills, baseFills)) ? r0.fills : undefined;
    const r: TextRun = { start, end, ...(Object.keys(style).length ? { style } : {}), ...(fills ? { fills } : {}) };
    if (!r.style && !r.fills) continue;
    const prev = out[out.length - 1];
    if (prev && prev.end >= r.start && look(prev) === look(r)) { prev.end = Math.max(prev.end, r.end); continue; }
    if (prev && prev.end > r.start) r.start = prev.end;
    if (r.end > r.start) out.push(r);
  }
  return out.length ? out : undefined;
}

/**
 * Runs nach einer Textänderung verschieben. Geändert ist der Bereich zwischen gemeinsamem Anfang und Ende;
 * eingefügte Zeichen erben den Stil des Zeichens davor (am Textanfang den des ersten Zeichens).
 */
export function editRuns(runs: TextRun[] | undefined, old: string, next: string): TextRun[] | undefined {
  if (!runs?.length || old === next) return runs;
  let p = 0;
  const max = Math.min(old.length, next.length);
  while (p < max && old.charCodeAt(p) === next.charCodeAt(p)) p++;
  let q = 0;
  while (q < max - p && old.charCodeAt(old.length - 1 - q) === next.charCodeAt(next.length - 1 - q)) q++;
  const oldEnd = old.length - q, ins = next.length - q - p, delta = next.length - old.length;
  const mapStart = (s: number) => (s < p ? s : s === p && p === 0 ? 0 : s >= oldEnd && s > p ? s + delta : p + ins);
  const mapEnd = (e: number) => (e < p ? e : e === p ? (p > 0 ? p + ins : p) : e >= oldEnd ? e + delta : p + ins);
  return normalizeRuns(runs.map((r) => ({ ...r, start: mapStart(r.start), end: mapEnd(r.end) })), next.length);
}

/** Absatzgrenzen wie in der Textengine */
export const PARAGRAPH_BREAK = /\r\n|\r|\n|\u2028/g;
const countBreaks = (s: string) => s.match(PARAGRAPH_BREAK)?.length ?? 0;

/**
 * Absatzformate nach einer Textänderung verschieben: verschmolzene Absätze behalten das Format des ersten,
 * neu eingefügte Absätze übernehmen es (Enter in einer Liste setzt die Liste fort).
 */
export function editParagraphs(paras: (ParagraphStyle | null)[] | undefined, old: string, next: string): (ParagraphStyle | null)[] | undefined {
  if (!paras?.length || old === next) return paras;
  let p = 0;
  const max = Math.min(old.length, next.length);
  while (p < max && old.charCodeAt(p) === next.charCodeAt(p)) p++;
  let q = 0;
  while (q < max - p && old.charCodeAt(old.length - 1 - q) === next.charCodeAt(next.length - 1 - q)) q++;
  // \r\n nicht zerteilen
  if (p > 0 && old[p - 1] === "\r" && (old[p] === "\n" || next[p] === "\n")) p--;
  const k = countBreaks(old.slice(0, p));
  const removed = countBreaks(old.slice(p, old.length - q));
  const inserted = countBreaks(next.slice(p, next.length - q));
  const cur = paras[k] ?? null;
  const out = [...paras.slice(0, k + 1), ...Array.from({ length: inserted }, () => (cur ? { ...cur } : null)), ...paras.slice(k + removed + 1)];
  while (out.length && !out[out.length - 1]) out.pop();
  return out.length ? out : undefined;
}

/** Vollständiger Stil und Füllung je Abschnitt (deckt den ganzen Text ab) */
export function textSegments(text: Text): { start: number; end: number; style: TextStyle; fills?: Paint[] }[] {
  const n = text.characters.length;
  const out: { start: number; end: number; style: TextStyle; fills?: Paint[] }[] = [];
  let at = 0;
  for (const r of text.runs ?? []) {
    if (r.start > at) out.push({ start: at, end: r.start, style: text.style });
    out.push({ start: r.start, end: r.end, style: { ...text.style, ...r.style }, ...(r.fills ? { fills: r.fills } : {}) });
    at = r.end;
  }
  if (at < n || !out.length) out.push({ start: at, end: Math.max(at, n), style: text.style });
  return out;
}

/** Stil und Füllung an einer Stelle (für Inspektor und Umschalter) */
export function styleAt(text: Text, i: number): { style: TextStyle; fills?: Paint[] } {
  const r = text.runs?.find((x) => x.start <= i && i < x.end);
  return { style: { ...text.style, ...r?.style }, ...(r?.fills ? { fills: r.fills } : {}) };
}

/**
 * Stil (und/oder Füllung) auf [start, end) anwenden. Deckt der Bereich den ganzen Text ab, wandert der Stil in den
 * Grundstil und die Füllung an den Knoten (`fills` im Ergebnis); die betroffenen Felder verschwinden aus den Runs.
 */
export function styleRange(text: Text, start: number, end: number, patch: { style?: RunStyle & Partial<TextStyle>; fills?: Paint[] }): { text: Text; fills?: Paint[] } {
  const n = text.characters.length;
  const keys = Object.keys(patch.style ?? {});
  const paragraph = Object.fromEntries(Object.entries(patch.style ?? {}).filter(([k]) => PARAGRAPH.has(k)));
  if (start <= 0 && end >= n) {
    const runs = (text.runs ?? []).map((r) => {
      const style = Object.fromEntries(Object.entries(r.style ?? {}).filter(([k]) => !keys.includes(k)));
      return { start: r.start, end: r.end, ...(Object.keys(style).length ? { style } : {}), ...(r.fills && !patch.fills ? { fills: r.fills } : {}) };
    });
    const style = { ...text.style, ...patch.style } as TextStyle;
    const t: Text = { ...text, style };
    const nr = normalizeRuns(runs, n, style);
    if (nr) t.runs = nr; else delete t.runs;
    return { text: t, ...(patch.fills ? { fills: patch.fills } : {}) };
  }
  const s = Math.max(0, start), e = Math.min(n, end);
  if (e <= s) return { text: Object.keys(paragraph).length ? { ...text, style: { ...text.style, ...paragraph } } : text };
  // In Abschnitte teilen: vor, im und nach dem Bereich
  const cuts: TextRun[] = [];
  for (const seg of textSegmentsRaw(text)) {
    for (const [a, b] of [[seg.start, Math.min(seg.end, s)], [Math.max(seg.start, s), Math.min(seg.end, e)], [Math.max(seg.start, e), seg.end]] as const) {
      if (b <= a) continue;
      const inside = a >= s && b <= e;
      const style = { ...seg.style, ...(inside ? patch.style : {}) };
      for (const k of PARAGRAPH) delete (style as Record<string, unknown>)[k];
      const fills = inside && patch.fills ? patch.fills : seg.fills;
      cuts.push({ start: a, end: b, ...(Object.keys(style).length ? { style } : {}), ...(fills ? { fills } : {}) });
    }
  }
  const style = { ...text.style, ...paragraph } as TextStyle;
  const t: Text = { ...text, style };
  const nr = normalizeRuns(cuts, n, style);
  if (nr) t.runs = nr; else delete t.runs;
  return { text: t };
}

/** Abschnitte mit nur den Run-Feldern (ohne Grundstil) */
function textSegmentsRaw(text: Text): { start: number; end: number; style?: RunStyle; fills?: Paint[] }[] {
  const out: { start: number; end: number; style?: RunStyle; fills?: Paint[] }[] = [];
  let at = 0;
  for (const r of text.runs ?? []) {
    if (r.start > at) out.push({ start: at, end: r.start });
    out.push(r);
    at = r.end;
  }
  if (at < text.characters.length) out.push({ start: at, end: text.characters.length });
  return out;
}

/** Hat der Text Abschnitte mit anderer Schrift, Größe oder Füllung? */
export const hasRuns = (text: Text | undefined) => !!text?.runs?.length;
