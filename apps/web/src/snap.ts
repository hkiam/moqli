/**
 * Smart Guides: beim Verschieben und Skalieren an Kanten und Mitten benachbarter Ebenen (Geschwister und
 * Elternrahmen) einrasten. Alles in Seitenkoordinaten; `threshold` ist die Fangweite in Seiteneinheiten.
 */
import type { Rect } from "./scene.ts";

/** Hilfslinie: senkrecht (axis "x", an x = pos) oder waagerecht (axis "y", an y = pos), von `from` bis `to` */
export interface Guide { axis: "x" | "y"; pos: number; from: number; to: number; /** Abstandsmarke: Länge der Lücke (wird beschriftet) */ gap?: number }

const xs = (r: Rect) => [r.x, r.x + r.w / 2, r.x + r.w];
const ys = (r: Rect) => [r.y, r.y + r.h / 2, r.y + r.h];
const EPS = 0.01;

/** Kleinste Korrektur, die einen der Werte auf einen Zielwert bringt (innerhalb der Fangweite) */
function nearest(values: number[], targets: number[], threshold: number): number | undefined {
  let best: number | undefined;
  for (const t of targets) for (const v of values) {
    const d = t - v;
    if (Math.abs(d) <= threshold && (best === undefined || Math.abs(d) < Math.abs(best))) best = d;
  }
  return best;
}

/** Verschobenes Rechteck einrasten; liefert die Korrektur und die Hilfslinien für die Anzeige */
export function snapMove(box: Rect, targets: Rect[], threshold: number): { dx: number; dy: number; guides: Guide[] } {
  const pick = (edge: number | undefined, gap: number | undefined) =>
    gap !== undefined && (edge === undefined || Math.abs(gap) < Math.abs(edge) - EPS) ? gap : edge ?? 0;
  const dx = pick(nearest(xs(box), targets.flatMap(xs), threshold), spacingSnap(box, targets, threshold, "x"));
  const dy = pick(nearest(ys(box), targets.flatMap(ys), threshold), spacingSnap(box, targets, threshold, "y"));
  const moved = { ...box, x: box.x + dx, y: box.y + dy };
  return { dx, dy, guides: [...guidesFor(moved, targets), ...equalGaps(moved, targets, "x"), ...equalGaps(moved, targets, "y")] };
}

// ---------- Gleiche Abstände ----------

type Ax = "x" | "y";
const lo = (r: Rect, a: Ax) => (a === "x" ? r.x : r.y);
const len = (r: Rect, a: Ax) => (a === "x" ? r.w : r.h);
const hi = (r: Rect, a: Ax) => lo(r, a) + len(r, a);
const other = (a: Ax): Ax => (a === "x" ? "y" : "x");
const finite = (r: Rect) => Number.isFinite(r.x + r.y + r.w + r.h);
const contains = (o: Rect, i: Rect) => o.x <= i.x + EPS && o.y <= i.y + EPS && o.x + o.w >= i.x + i.w - EPS && o.y + o.h >= i.y + i.h - EPS;
/** Überdecken sich zwei Rechtecke quer zur Achse (liegen sie in einer Reihe bzw. Spalte)? */
const sameRow = (a: Rect, b: Rect, ax: Ax) => lo(a, other(ax)) < hi(b, other(ax)) - EPS && lo(b, other(ax)) < hi(a, other(ax)) - EPS;

/** Nachbarn in der Reihe der Box (ohne Elternrahmen und Hilfslinien), entlang der Achse sortiert */
function rowOf(box: Rect, targets: Rect[], ax: Ax): Rect[] {
  return targets.filter((t) => finite(t) && !contains(t, box) && sameRow(t, box, ax)).sort((a, b) => lo(a, ax) - lo(b, ax));
}

/** Lücken zwischen direkt benachbarten Rechtecken (nichts dazwischen, quer überlappend) */
function gapsIn(row: Rect[], ax: Ax): { a: Rect; b: Rect; g: number }[] {
  const out: { a: Rect; b: Rect; g: number }[] = [];
  for (const a of row) for (const b of row) {
    const g = lo(b, ax) - hi(a, ax);
    if (a === b || g <= EPS || !sameRow(a, b, ax)) continue;
    if (row.some((c) => c !== a && c !== b && lo(c, ax) >= hi(a, ax) - EPS && hi(c, ax) <= lo(b, ax) + EPS && sameRow(c, a, ax))) continue;
    out.push({ a, b, g });
  }
  return out;
}

/**
 * Einrasten auf gleiche Abstände entlang einer Achse: dieselbe Lücke wie zwischen zwei Nachbarn in der Reihe,
 * oder mittig zwischen zwei Nachbarn. Liefert die Korrektur oder `undefined`.
 */
export function spacingSnap(box: Rect, targets: Rect[], threshold: number, ax: Ax): number | undefined {
  const row = rowOf(box, targets, ax);
  if (!row.length) return undefined;
  const gaps = gapsIn(row, ax);
  let best: number | undefined;
  const take = (pos: number) => { const d = pos - lo(box, ax); if (Math.abs(d) <= threshold && (best === undefined || Math.abs(d) < Math.abs(best))) best = d; };
  for (const t of row) for (const { g } of gaps) { take(hi(t, ax) + g); take(lo(t, ax) - g - len(box, ax)); }
  for (const a of row) for (const b of row) {
    const room = lo(b, ax) - hi(a, ax);
    if (room > len(box, ax) && sameRow(a, b, ax)) take((hi(a, ax) + lo(b, ax) - len(box, ax)) / 2);
  }
  return best;
}

/** Abstandsmarken, wenn die Box zu einem Nachbarn dieselbe Lücke hat wie andere Nachbarn untereinander bzw. links wie rechts */
export function equalGaps(box: Rect, targets: Rect[], ax: Ax): Guide[] {
  const row = rowOf(box, targets, ax);
  const before = row.filter((t) => hi(t, ax) <= lo(box, ax) + EPS).at(-1);
  const after = row.find((t) => lo(t, ax) >= hi(box, ax) - EPS);
  const mine = [before && { a: before, b: box, g: lo(box, ax) - hi(before, ax) }, after && { a: box, b: after, g: lo(after, ax) - hi(box, ax) }]
    .filter((x): x is { a: Rect; b: Rect; g: number } => !!x && x.g > EPS);
  if (!mine.length) return [];
  const all = [...mine, ...gapsIn(row, ax)];
  const mark = (p: { a: Rect; b: Rect; g: number }): Guide => {
    const c = other(ax);
    const mid = (Math.max(lo(p.a, c), lo(p.b, c)) + Math.min(hi(p.a, c), hi(p.b, c))) / 2;
    return { axis: c, pos: mid, from: hi(p.a, ax), to: lo(p.b, ax), gap: Math.round(p.g * 100) / 100 };
  };
  const out: Guide[] = [];
  for (const m of mine) {
    const same = all.filter((p) => p !== m && Math.abs(p.g - m.g) < 0.5);
    if (!same.length) continue;
    for (const p of [m, ...same]) if (!out.some((o) => o.from === hi(p.a, ax) && o.to === lo(p.b, ax))) out.push(mark(p));
  }
  return out;
}

/** Gezogenen Griff (Punkt) einrasten, nur auf den Achsen, die der Griff bewegt */
export function snapPoint(p: { x: number; y: number }, targets: Rect[], threshold: number, axes: { x: boolean; y: boolean }): { dx: number; dy: number; guides: Guide[] } {
  const dx = axes.x ? nearest([p.x], targets.flatMap(xs), threshold) ?? 0 : 0;
  const dy = axes.y ? nearest([p.y], targets.flatMap(ys), threshold) ?? 0 : 0;
  const q = { x: p.x + dx, y: p.y + dy };
  const guides: Guide[] = [];
  for (const t of targets) {
    if (axes.x && xs(t).some((v) => Math.abs(v - q.x) < EPS)) guides.push({ axis: "x", pos: q.x, from: Math.min(t.y, q.y), to: Math.max(t.y + t.h, q.y) });
    if (axes.y && ys(t).some((v) => Math.abs(v - q.y) < EPS)) guides.push({ axis: "y", pos: q.y, from: Math.min(t.x, q.x), to: Math.max(t.x + t.w, q.x) });
  }
  return { dx, dy, guides: merge(guides) };
}

/** Hilfslinien für alle Kanten und Mitten von `box`, die mit einem Ziel übereinstimmen */
export function guidesFor(box: Rect, targets: Rect[]): Guide[] {
  const out: Guide[] = [];
  const bx = xs(box), by = ys(box);
  for (const t of targets) {
    for (const v of bx) if (xs(t).some((u) => Math.abs(u - v) < EPS)) out.push({ axis: "x", pos: v, from: Math.min(box.y, t.y), to: Math.max(box.y + box.h, t.y + t.h) });
    for (const v of by) if (ys(t).some((u) => Math.abs(u - v) < EPS)) out.push({ axis: "y", pos: v, from: Math.min(box.x, t.x), to: Math.max(box.x + box.w, t.x + t.w) });
  }
  return merge(out);
}

/** Linien an derselben Stelle zu einer zusammenfassen */
function merge(list: Guide[]): Guide[] {
  const by = new Map<string, Guide>();
  const gaps = list.filter((g) => g.gap !== undefined);
  for (const g of list) {
    if (g.gap !== undefined) continue;
    const k = `${g.axis}:${Math.round(g.pos * 100)}`;
    const o = by.get(k);
    if (!o) by.set(k, { ...g });
    else { o.from = Math.min(o.from, g.from); o.to = Math.max(o.to, g.to); }
  }
  return [...by.values(), ...gaps];
}

/** Umschließendes Rechteck */
export function union(rects: Rect[]): Rect | undefined {
  if (!rects.length) return undefined;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
