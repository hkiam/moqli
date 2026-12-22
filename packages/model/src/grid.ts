/**
 * Grid Auto Layout (wie Figma): Spurgrößen aus festen, inhaltsgroßen und anteiligen Spuren, Lage der Kinder in
 * ihren Zellen samt Ausrichtung, freie Zelle für neue Kinder und Zelle unter einem Punkt (Ziehen ins Grid).
 *
 * Figma legt Kinder per Anker (Zeile, Spalte) und Spannweite ab; anteilige Spuren teilen den Platz, der nach festen
 * und inhaltsgroßen Spuren und den Abständen im Rahmen bleibt.
 */
import type { GridChild, GridLayout, GridTrack, Node, NodeId, Vec2 } from "./index.ts";

export interface GridCell { row: number; column: number }
export interface GridGeometry {
  /** Breite je Spalte, Höhe je Zeile */
  columns: number[];
  rows: number[];
  /** Anfang je Spalte bzw. Zeile im Rahmen */
  x: number[];
  y: number[];
}

/** Hülle eines (ggf. gedrehten) Kindes im Elternknoten und Versatz des Ursprungs zur Hülle */
export function gridExtent(k: Node, size: Vec2 = k.size) {
  const [a, b, c, d] = k.transform;
  const xs = [0, a * size.x, c * size.y, a * size.x + c * size.y], ys = [0, b * size.x, d * size.y, b * size.x + d * size.y];
  const ox = Math.min(...xs), oy = Math.min(...ys);
  return { w: Math.max(...xs) - ox, h: Math.max(...ys) - oy, ox, oy };
}

const clampCell = (g: GridLayout, c: GridChild) => {
  const column = Math.max(0, Math.min(g.columns.length - 1, c.column)), row = Math.max(0, Math.min(g.rows.length - 1, c.row));
  return {
    row, column,
    rowSpan: Math.max(1, Math.min(g.rows.length - row, c.rowSpan ?? 1)),
    columnSpan: Math.max(1, Math.min(g.columns.length - column, c.columnSpan ?? 1)),
  };
};

/** Spurgrößen einer Achse */
function tracks(list: GridTrack[], inner: number, gap: number, hug: (i: number) => number): number[] {
  const sizes = list.map((t, i) => (t.sizing === "fixed" ? Math.max(0, t.value) : t.sizing === "hug" ? hug(i) : 0));
  const free = inner - Math.max(0, list.length - 1) * gap - sizes.reduce((s, v) => s + v, 0);
  const fr = list.reduce((s, t) => s + (t.sizing === "flex" ? Math.max(0, t.value || 1) : 0), 0);
  if (fr > 0) list.forEach((t, i) => { if (t.sizing === "flex") sizes[i] = Math.max(0, free) * (Math.max(0, t.value || 1) / fr); });
  return sizes;
}

/** Spalten und Zeilen eines Grid-Rahmens mit seinen Kindern im Fluss */
export function gridGeometry(frame: Node, kids: Node[]): GridGeometry | undefined {
  const g = frame.grid;
  if (!g || !g.rows.length || !g.columns.length) return undefined;
  const placed = kids.map((k) => ({ k, c: clampCell(g, k.gridChild ?? { row: 0, column: 0 }), e: gridExtent(k) }));
  const hugCol = (i: number) => Math.max(0, ...placed.filter((p) => p.c.column === i && p.c.columnSpan === 1).map((p) => p.e.w));
  const hugRow = (i: number) => Math.max(0, ...placed.filter((p) => p.c.row === i && p.c.rowSpan === 1).map((p) => p.e.h));
  const p = g.padding;
  const columns = tracks(g.columns, frame.size.x - p.left - p.right, g.columnGap, hugCol);
  const rows = tracks(g.rows, frame.size.y - p.top - p.bottom, g.rowGap, hugRow);
  const starts = (sizes: number[], start: number, gap: number) => { const out: number[] = []; let at = start; for (const s of sizes) { out.push(at); at += s + gap; } return out; };
  return { columns, rows, x: starts(columns, p.left, g.columnGap), y: starts(rows, p.top, g.rowGap) };
}

/** Position (Ursprung im Elternknoten) eines Kindes in seiner Zelle */
export function gridPlace(frame: Node, geo: GridGeometry, k: Node, size: Vec2 = k.size): { x: number; y: number } {
  const g = frame.grid!;
  const c = clampCell(g, k.gridChild ?? { row: 0, column: 0 });
  const e = gridExtent(k, size);
  const cx = geo.x[c.column]!, cy = geo.y[c.row]!;
  const cw = geo.x[c.column + c.columnSpan - 1]! + geo.columns[c.column + c.columnSpan - 1]! - cx;
  const ch = geo.y[c.row + c.rowSpan - 1]! + geo.rows[c.row + c.rowSpan - 1]! - cy;
  const h = k.gridChild?.horizontalAlign, v = k.gridChild?.verticalAlign;
  const x = cx + (h === "center" ? (cw - e.w) / 2 : h === "end" ? cw - e.w : 0);
  const y = cy + (v === "center" ? (ch - e.h) / 2 : v === "end" ? ch - e.h : 0);
  return { x: x - e.ox, y: y - e.oy };
}

/** Erste freie Zelle (zeilenweise); sonst die letzte */
export function freeGridCell(g: GridLayout, kids: Node[], skip?: NodeId): GridCell {
  const used = new Set<string>();
  for (const k of kids) {
    if (k.id === skip || !k.gridChild) continue;
    const c = clampCell(g, k.gridChild);
    for (let r = c.row; r < c.row + c.rowSpan; r++) for (let col = c.column; col < c.column + c.columnSpan; col++) used.add(`${r}/${col}`);
  }
  for (let r = 0; r < g.rows.length; r++) for (let col = 0; col < g.columns.length; col++) if (!used.has(`${r}/${col}`)) return { row: r, column: col };
  return { row: Math.max(0, g.rows.length - 1), column: Math.max(0, g.columns.length - 1) };
}

/** Zelle unter einem Punkt im Rahmen (Lücken zählen zur näheren Spur) */
export function gridCellAt(geo: GridGeometry, x: number, y: number): GridCell {
  const pick = (starts: number[], sizes: number[], v: number) => {
    let best = 0, bd = Infinity;
    starts.forEach((s, i) => { const d = v < s ? s - v : v > s + sizes[i]! ? v - s - sizes[i]! : 0; if (d < bd) { bd = d; best = i; } });
    return best;
  };
  return { row: pick(geo.y, geo.rows, y), column: pick(geo.x, geo.columns, x) };
}

/** Spuren als Text wie in CSS: „1fr 2fr 120px auto“, „repeat(3, 1fr)“; ungültig → undefined */
export function parseGridTracks(text: string): GridTrack[] | undefined {
  const expanded = text.replace(/repeat\(\s*(\d+)\s*,\s*([^)]+)\)/gi, (_, n: string, v: string) => Array(Math.min(64, Number(n))).fill(v.trim()).join(" "));
  const parts = expanded.trim().split(/[\s;]+/).filter(Boolean);
  if (!parts.length || parts.length > 64) return undefined;
  const out: GridTrack[] = [];
  for (const p of parts) {
    const m = /^(\d+(?:[.,]\d+)?)(fr|px)?$/i.exec(p);
    if (/^(auto|hug|inhalt)$/i.test(p)) out.push({ sizing: "hug", value: 0 });
    else if (m && m[2]?.toLowerCase() === "fr") out.push({ sizing: "flex", value: Math.max(0.01, Number(m[1]!.replace(",", "."))) });
    else if (m) out.push({ sizing: "fixed", value: Number(m[1]!.replace(",", ".")) });
    else return undefined;
  }
  return out;
}

export function formatGridTracks(list: GridTrack[]): string {
  return list.map((t) => (t.sizing === "hug" ? "auto" : t.sizing === "fixed" ? `${Math.round(t.value * 100) / 100}px` : `${Math.round(t.value * 100) / 100}fr`)).join(" ");
}

/** Grid aus der bisherigen Anordnung vorschlagen: Spalten = Kinder in der obersten Reihe, gleich breite Spuren */
export function suggestGrid(frame: Node, kids: Node[], spacing = 10, padding = { top: 10, right: 10, bottom: 10, left: 10 }): { grid: GridLayout; cells: Map<NodeId, GridCell> } {
  const vis = kids.filter((k) => k.visible && !k.layoutChild?.absolute);
  const sorted = [...vis].sort((a, b) => a.transform[5] - b.transform[5] || a.transform[4] - b.transform[4]);
  // Reihen: Kinder, deren Oberkante innerhalb der halben Höhe des ersten liegt
  const rows: Node[][] = [];
  for (const k of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(k.transform[5] - row[0]!.transform[5]) < Math.max(4, row[0]!.size.y / 2)) row.push(k);
    else rows.push([k]);
  }
  const columns = Math.max(1, ...rows.map((r) => r.length));
  const cells = new Map<NodeId, GridCell>();
  rows.forEach((r, ri) => r.sort((a, b) => a.transform[4] - b.transform[4]).forEach((k, ci) => cells.set(k.id, { row: ri, column: ci })));
  void frame;
  return {
    grid: {
      rows: Array.from({ length: Math.max(1, rows.length) }, () => ({ sizing: "flex" as const, value: 1 })),
      columns: Array.from({ length: columns }, () => ({ sizing: "flex" as const, value: 1 })),
      rowGap: spacing, columnGap: spacing, padding,
    },
    cells,
  };
}
