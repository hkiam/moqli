/**
 * Ordnung auf der Fläche (oberste Ebene einer Seite): Überlappungen erkennen, freien Platz finden, Ebenen nach
 * Lage oder Name sortieren. Gemeinsam für Befehle (planOps), Linter und Editor.
 *
 * Freier Platz (vorhersagbar, ohne Suche im Raster): auf Höhe der obersten Oberkante der Seite (Zeile 1), rechts neben
 * allem, was in dieser Höhe (samt 100 px Abstand) liegt, mit 100 px Abstand. Leere Seite: (0, 0).
 */
import type { Node, NodeId } from "./index.ts";
import { aabb, type Rect } from "./geometry.ts";
import { betweenN } from "./order.ts";

/** Abstand zwischen Elementen auf der Fläche (freier Platz, Fix-Vorschläge) */
export const CANVAS_GAP = 100;

/** Typen oberster Ebenen, die auf Überlappung geprüft werden (Specs, Slices und lose Formen nicht) */
export const OVERLAP_TYPES: ReadonlySet<Node["type"]> = new Set<Node["type"]>(["frame", "component", "component-set", "section", "instance", "group"]);

/** Box einer obersten Ebene in Seitenkoordinaten (gedreht: umschließende Box) */
export function canvasBox(n: Node): Rect {
  return aabb(n.transform, n.size.x, n.size.y);
}

/** Schnittfläche zweier Boxen (Breite × Höhe), undefined ohne echte Überschneidung (Berühren zählt nicht) */
export function overlapOf(a: Rect, b: Rect): { w: number; h: number } | undefined {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0.5 && h > 0.5 ? { w: Math.round(w), h: Math.round(h) } : undefined;
}

const contains = (outer: Rect, inner: Rect) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.w <= outer.x + outer.w + 0.5 && inner.y + inner.h <= outer.y + outer.h + 0.5;

export interface CanvasOverlap {
  /** weiter hinten in der Ebenenreihenfolge (früher angelegt) */
  below: Node;
  /** weiter vorne – überdeckt `below` */
  above: Node;
  w: number; h: number;
}

/**
 * Überlappungen unter obersten Ebenen einer Seite (`list` in Ebenenreihenfolge, wie der Kindindex sie liefert):
 * nur sichtbare Rahmen, Komponenten, Sets, Sections, Instanzen und Gruppen. Liegt eine Ebene ganz in einer Section,
 * zählt das nicht (gehört optisch zur Section).
 */
export function canvasOverlaps(list: readonly Node[]): CanvasOverlap[] {
  const items = list.filter((n) => n.visible && OVERLAP_TYPES.has(n.type)).map((n, i) => ({ n, i, box: canvasBox(n) }));
  // Sweep entlang x statt aller Paare: Bibliotheksseiten haben Tausende oberste Ebenen (früher quadratisch, je Änderung
  // ≈ 20 ms bei 2.400, ≈ 0,2 s bei 8.000). Ergebnis in derselben Reihenfolge wie der Vergleich aller Paare (i, j).
  const byX = [...items].sort((a, b) => a.box.x - b.box.x);
  const found: { i: number; j: number; o: CanvasOverlap }[] = [];
  for (let s = 0; s < byX.length; s++) {
    const p = byX[s]!;
    const right = p.box.x + p.box.w - 0.5;
    for (let t = s + 1; t < byX.length && byX[t]!.box.x < right; t++) {
      const q = byX[t]!;
      const [a, b] = p.i < q.i ? [p, q] : [q, p];
      const o = overlapOf(a.box, b.box);
      if (!o) continue;
      if ((a.n.type === "section" && contains(a.box, b.box)) || (b.n.type === "section" && contains(b.box, a.box))) continue;
      found.push({ i: a.i, j: b.i, o: { below: a.n, above: b.n, ...o } });
    }
  }
  return found.sort((x, y) => x.i - y.i || x.j - y.j).map((f) => f.o);
}

/** Wie `canvasOverlaps`, aber nur die Paare mit der Ebene `id` (linear statt aller Paare; Linter je Ebene) */
export function canvasOverlapsOf(list: readonly Node[], id: NodeId): CanvasOverlap[] {
  const items = list.filter((n) => n.visible && OVERLAP_TYPES.has(n.type));
  const r = items.findIndex((n) => n.id === id);
  if (r < 0) return [];
  const me = items[r]!, mine = canvasBox(me);
  const out: CanvasOverlap[] = [];
  items.forEach((n, k) => {
    if (k === r) return;
    const [a, b, ab, bb] = k < r ? [n, me, canvasBox(n), mine] : [me, n, mine, canvasBox(n)];
    const o = overlapOf(ab, bb);
    if (!o) return;
    if ((a.type === "section" && contains(ab, bb)) || (b.type === "section" && contains(bb, ab))) return;
    out.push({ below: a, above: b, ...o });
  });
  return out;
}

/** Schlüssel eines Paars unabhängig von der Reihenfolge */
export const overlapKey = (a: NodeId, b: NodeId) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Freier Platz für eine Box der Größe `size` zwischen `obstacles` (Seitenkoordinaten): auf Höhe `y` (Standard: oberste
 * Oberkante aller Hindernisse = Zeile 1) rechts neben allem, was diese Höhe samt Abstand berührt. Leer: (0, 0) bzw. (0, y).
 */
export function freeSpotRight(obstacles: readonly Rect[], size: { x: number; y: number }, opts: { y?: number; gap?: number } = {}): { x: number; y: number } {
  const gap = opts.gap ?? CANVAS_GAP;
  if (!obstacles.length) return { x: 0, y: opts.y ?? 0 };
  const y = opts.y ?? Math.min(...obstacles.map((r) => r.y));
  const band = obstacles.filter((r) => r.y < y + size.y + gap && r.y + r.h > y - gap);
  if (!band.length) return { x: Math.round(Math.min(...obstacles.map((r) => r.x))), y: Math.round(y) };
  return { x: Math.round(Math.max(...band.map((r) => r.x + r.w)) + gap), y: Math.round(y) };
}

/** Freier Platz unter allem (linke Kante bleibt `x`) */
export function freeSpotBelow(obstacles: readonly Rect[], x: number, gap = CANVAS_GAP): { x: number; y: number } {
  if (!obstacles.length) return { x: Math.round(x), y: 0 };
  return { x: Math.round(x), y: Math.round(Math.max(...obstacles.map((r) => r.y + r.h)) + gap) };
}

/** Translation, damit die Box von `n` bei `spot` beginnt (Drehung bleibt) */
export function transformAt(n: Node, spot: { x: number; y: number }): Node["transform"] {
  const b = canvasBox(n), t = n.transform;
  return [t[0], t[1], t[2], t[3], t[4] + spot.x - b.x, t[5] + spot.y - b.y];
}

export type SortBy = "position" | "name";

/**
 * Reihenfolge zum Lesen: nach Lage Zeilen von oben nach unten (gleiche Zeile, wenn die Oberkante weniger als die halbe
 * Höhe des kleineren Elements unter der Oberkante des Zeilenanfangs liegt), darin von links nach rechts; nach Name
 * natürlich sortiert (2 vor 10). `desc` kehrt um.
 */
export function readingOrder(list: readonly Node[], by: SortBy, direction: "asc" | "desc" = "asc"): Node[] {
  let out: Node[];
  if (by === "name") {
    const coll = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
    out = [...list].sort((a, b) => coll.compare(a.name, b.name));
  } else {
    const items = list.map((n) => ({ n, box: canvasBox(n) })).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
    const rows: { top: number; h: number; items: typeof items }[] = [];
    for (const it of items) {
      const row = rows[rows.length - 1];
      if (row && it.box.y - row.top < Math.max(1, Math.min(row.h, it.box.h) / 2)) row.items.push(it);
      else rows.push({ top: it.box.y, h: it.box.h, items: [it] });
    }
    out = rows.flatMap((r) => r.items.sort((a, b) => a.box.x - b.box.x).map((x) => x.n));
  }
  return direction === "desc" ? out.reverse() : out;
}

/**
 * Neue Positionen für Geschwister, damit die Ebenenliste (oben = vorderste Ebene, wie Figma) sie in Lesereihenfolge
 * zeigt: das erste Element steht oben in der Liste, liegt im Modell also zuletzt. Nur geänderte Einträge.
 */
export function sortPositions(list: readonly Node[], by: SortBy, direction: "asc" | "desc" = "asc"): Record<NodeId, { position: string }> {
  const model = readingOrder(list, by, direction).reverse();
  const current = [...list].sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  if (model.every((n, i) => n.id === current[i]?.id)) return {};
  const keys = betweenN(null, null, model.length);
  const out: Record<NodeId, { position: string }> = {};
  model.forEach((n, i) => { if (n.position !== keys[i]) out[n.id] = { position: keys[i]! }; });
  return out;
}
