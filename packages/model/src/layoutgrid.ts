/**
 * Layout-Raster: Bänder (Spalten, Zeilen) bzw. Linien (Quadratraster) eines Rahmens berechnen – für die Anzeige im
 * Editor, die Inspektion und den Code-Export.
 */
import type { LayoutGrid, Vec2 } from "./index.ts";

export interface GridBand { x: number; y: number; w: number; h: number }

/** Bänder eines Spalten-/Zeilenrasters bzw. Zellen eines Quadratrasters in Knotenkoordinaten */
export function layoutGridBands(g: LayoutGrid, size: Vec2): GridBand[] {
  if (g.pattern === "grid") {
    const s = g.size;
    if (!(s > 0)) return [];
    const out: GridBand[] = [];
    const nx = Math.ceil(size.x / s), ny = Math.ceil(size.y / s);
    if (nx * ny > 20000) return [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) out.push({ x: i * s, y: j * s, w: Math.min(s, size.x - i * s), h: Math.min(s, size.y - j * s) });
    return out;
  }
  const horizontal = g.pattern === "columns";
  const len = horizontal ? size.x : size.y, cross = horizontal ? size.y : size.x;
  const gut = Math.max(0, g.gutter);
  let n = g.count, band = g.size, start: number;
  if (g.alignment === "stretch") {
    n ??= 1;
    band = (len - 2 * g.offset - (n - 1) * gut) / n;
    start = g.offset;
  } else {
    if (!(band > 0)) return [];
    const room = g.alignment === "center" ? len : len - g.offset;
    // mehr als hineinpassen zeichnet Figma nicht (Dateien nutzen z. B. 9999 für „so viele wie möglich“)
    const fit = Math.max(0, Math.floor((room + gut) / (band + gut)));
    n = Math.min(n ?? fit, fit);
    const total = n * band + Math.max(0, n - 1) * gut;
    start = g.alignment === "start" ? g.offset : g.alignment === "end" ? len - g.offset - total : (len - total) / 2;
  }
  if (!(band > 0) || !n || n > 2000) return [];
  const out: GridBand[] = [];
  for (let i = 0; i < n; i++) {
    const p = start + i * (band + gut);
    out.push(horizontal ? { x: p, y: 0, w: band, h: cross } : { x: 0, y: p, w: cross, h: band });
  }
  return out;
}

/** Kurzbeschreibung, z. B. „12 Spalten · 20 Abstand · Rand 32“ */
export function layoutGridSummary(g: LayoutGrid): string {
  if (g.pattern === "grid") return `Raster ${g.size} px`;
  const what = g.pattern === "columns" ? "Spalten" : "Zeilen";
  const n = g.count === undefined ? `Auto ${what}` : `${g.count} ${what}`;
  const extra = g.alignment === "stretch" ? (g.offset ? ` · Rand ${g.offset}` : "") : ` à ${g.size}${g.offset ? ` · Versatz ${g.offset}` : ""}`;
  return `${n} · ${g.gutter} Abstand${extra}`;
}
