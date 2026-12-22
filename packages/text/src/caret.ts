/**
 * Cursor und Markierung beim Bearbeiten von Text: rechnet mit den Zeilen aus `layoutText` (`caret`), also genau mit
 * dem Satz, den der Renderer zeichnet – auch bei Abschnitten mit eigener Schrift und Größe, Listen und Blocksatz.
 * Koordinaten sind lokal zum Textknoten (x nach rechts, y nach unten), Indizes UTF-16 wie im Textfeld.
 */
import type { CaretLine } from "./index.ts";

/** Zeile, zu der eine Stelle gehört: Zeile i umfasst [a_i, a_{i+1}) – Leerzeichen am Zeilenende gehören noch dazu */
export function lineOf(lines: CaretLine[], index: number): number {
  let li = 0;
  for (let i = 1; i < lines.length; i++) if (index >= lines[i]!.a) li = i; else break;
  return li;
}

const xIn = (l: CaretLine, index: number) => l.xs[Math.max(0, Math.min(index, l.b) - l.a)] ?? l.xs[l.xs.length - 1] ?? 0;

/** Lage des Cursors vor Zeichen `index` */
export function caretPos(lines: CaretLine[], index: number): { x: number; top: number; height: number; line: number } | undefined {
  if (!lines.length) return undefined;
  const li = lineOf(lines, index);
  const l = lines[li]!;
  return { x: xIn(l, index), top: l.top, height: l.height, line: li };
}

/** Markierung [start, end) als Rechtecke je Zeile; markierte Umbrüche bzw. Leerzeichen am Zeilenende zeigt ein Rest */
export function selectionRects(lines: CaretLine[], start: number, end: number, tail = 4): { x: number; y: number; w: number; h: number }[] {
  if (end < start) [start, end] = [end, start];
  if (end === start || !lines.length) return [];
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!, next = lines[i + 1]?.a ?? Infinity;
    if (start >= next || end <= l.a) continue;
    const x0 = xIn(l, Math.max(start, l.a)), x1 = xIn(l, Math.min(end, l.b));
    // über das Zeilenende hinaus markiert (Umbruch, Leerzeichen): kleiner Rest wie in Figma
    const extra = end > l.b && next !== Infinity ? tail : 0;
    if (x1 + extra > x0) out.push({ x: x0, y: l.top, w: x1 - x0 + extra, h: l.height });
  }
  return out;
}

/** Stelle unter einem Punkt (lokal): Zeile nach y, darin die nächste Zeichengrenze nach x */
export function indexAt(lines: CaretLine[], x: number, y: number): number {
  if (!lines.length) return 0;
  let li = lines.findIndex((l) => y < l.top + l.height);
  if (li < 0) li = lines.length - 1;
  return nearestIn(lines[li]!, x);
}

function nearestIn(l: CaretLine, x: number): number {
  let best = 0, d = Infinity;
  l.xs.forEach((v, k) => { const dk = Math.abs(v - x); if (dk < d) { d = dk; best = k; } });
  return l.a + best;
}

/**
 * Cursor eine Zeile nach oben (−1) bzw. unten (+1), möglichst an derselben x-Stelle (`goalX`, sonst die aktuelle).
 * Über die erste Zeile hinaus: Textanfang, über die letzte hinaus: Textende (wie in Figma und macOS).
 */
export function moveLine(lines: CaretLine[], index: number, dir: -1 | 1, length: number, goalX?: number): { index: number; goalX: number } {
  const p = caretPos(lines, index);
  if (!p) return { index, goalX: 0 };
  const gx = goalX ?? p.x;
  const t = p.line + dir;
  if (t < 0) return { index: 0, goalX: gx };
  if (t >= lines.length) return { index: length, goalX: gx };
  return { index: nearestIn(lines[t]!, gx), goalX: gx };
}

/** Anfang bzw. Ende der gesetzten Zeile (⌘← / ⌘→, Pos1 / Ende) */
export function lineEdge(lines: CaretLine[], index: number, edge: "start" | "end"): number {
  if (!lines.length) return index;
  const l = lines[lineOf(lines, index)]!;
  return edge === "start" ? l.a : l.b;
}

/** Wort unter einer Stelle (Doppelklick): Buchstaben/Ziffern bzw. eine Folge gleicher anderer Zeichen */
export function wordAt(chars: string, index: number): [number, number] {
  const word = /[\p{L}\p{N}_\-'’]/u;
  const at = index < chars.length && chars[index] !== "\n" ? index : Math.max(0, index - 1);
  const ch = chars[at] ?? "";
  if (!ch || ch === "\n") return [index, index];
  const same = (c: string | undefined) => !!c && c !== "\n" && (word.test(ch) ? word.test(c) : c === ch);
  let s = at, e = at + 1;
  while (s > 0 && same(chars[s - 1])) s--;
  while (e < chars.length && same(chars[e])) e++;
  return [s, e];
}
