/**
 * Gesamtbild des Übersichtsrasters (docs/19, „Stand Einzeländerungen auf großen Seiten“).
 *
 * Seiten mit Tausenden obersten Ebenen (Bibliotheksseite: 8.000 Komponenten bei 70.000 Ebenen) zeichnen bei kleinem
 * Zoom je Bild Tausende Rasterbilder – Skia (WASM) braucht dafür ≈ 15–25 µs je Bild, zusammen 60–200 ms für jedes Bild,
 * auch wenn sich nur ein Frame geändert hat. Ab vielen Zeichenbefehlen hält der Editor deshalb ein Gesamtbild des
 * Sichtbereichs: Bleibt der Ausschnitt gleich, werden nur die Bereiche neu zusammengesetzt, deren Zeichenbefehle sich
 * geändert haben (Bild, Lage, Ausschnitt); das Bild selbst wird dann mit einem einzigen Befehl gezeichnet.
 *
 * Hier steht nur der Vergleich (ohne CanvasKit testbar); Zeichnen erledigt CanvasView.
 */
import type { RasterDraw, Rect } from "./frameraster.ts";

/** Ab so vielen Zeichenbefehlen lohnt das Gesamtbild (darunter wird wie bisher direkt gezeichnet) */
export const COMPOSITE_MIN_DRAWS = 300;
/** Höchstens so viele geänderte Bereiche bzw. dieser Anteil der Sichtfläche – sonst ganz neu zusammensetzen */
const MAX_REGIONS = 48;
const MAX_AREA_SHARE = 0.3;

/** sichtbare Fläche eines Zeichenbefehls (Seitenkoordinaten) */
export function drawExtent<I>(d: RasterDraw<I>): Rect {
  const r = d.kind === "image" ? d.dst : d.rect;
  return d.clip ? intersect(r, d.clip) ?? { x: r.x, y: r.y, w: 0, h: 0 } : r;
}

function intersect(a: Rect, b: Rect): Rect | undefined {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w), u = Math.min(a.y + a.h, b.y + b.h);
  return r > x && u > y ? { x, y, w: r - x, h: u - y } : undefined;
}
export const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const rectKey = (r: Rect | undefined) => (r ? `${r.x},${r.y},${r.w},${r.h}` : "");

/** Schlüssel eines Zeichenbefehls: gleich ⇔ gleiche Pixel (Rasterbilder sind unveränderlich) */
function drawKey<I>(d: RasterDraw<I>, idOf: (img: I) => number): string {
  if (d.kind === "placeholder") return `p|${rectKey(d.rect)}|${rectKey(d.clip)}`;
  return `i|${idOf(d.img)}|${rectKey(d.src)}|${rectKey(d.dst)}|${rectKey(d.clip)}|${(d.except ?? []).map(rectKey).join(";")}`;
}

/** Laufende Nummer je Bildobjekt (für den Vergleich; Bilder werden nie verändert, nur ersetzt) */
export function imageIds<I extends object>(): (img: I) => number {
  const ids = new WeakMap<I, number>();
  let next = 0;
  return (img) => { let n = ids.get(img); if (n === undefined) ids.set(img, (n = ++next)); return n; };
}

/**
 * Bereiche (Seitenkoordinaten), in denen sich das Bild von `prev` zu `next` ändert, oder „all“, wenn ganz neu
 * zusammengesetzt werden soll (keine Vorlage, Reihenfolge gleicher Befehle geändert, zu viele oder zu große Bereiche).
 * `view`: Sichtbereich (für den Flächenanteil).
 */
export function changedRegions<I>(prev: readonly RasterDraw<I>[] | undefined, next: readonly RasterDraw<I>[], idOf: (img: I) => number, view: Rect): Rect[] | "all" {
  if (!prev) return "all";
  const count = new Map<string, number>();
  const prevKeys = prev.map((d) => drawKey(d, idOf));
  const nextKeys = next.map((d) => drawKey(d, idOf));
  for (const k of prevKeys) count.set(k, (count.get(k) ?? 0) + 1);
  const regions: Rect[] = [];
  const common: string[] = [];
  nextKeys.forEach((k, i) => {
    const c = count.get(k) ?? 0;
    if (c > 0) { count.set(k, c - 1); common.push(k); } else regions.push(drawExtent(next[i]!));
  });
  // weggefallene Befehle (übrig im Zähler)
  const removed = new Map(count);
  const prevCommon: string[] = [];
  prevKeys.forEach((k, i) => {
    const c = removed.get(k) ?? 0;
    if (c > 0) { removed.set(k, c - 1); regions.push(drawExtent(prev[i]!)); } else prevCommon.push(k);
  });
  // gleiche Befehle in anderer Reihenfolge (z. B. Ebenen umsortiert): Überdeckung kann sich ändern
  if (prevCommon.length !== common.length || prevCommon.some((k, i) => k !== common[i])) return "all";
  const visible = regions.filter((r) => r.w > 0 && r.h > 0);
  if (visible.length > MAX_REGIONS) return "all";
  let area = 0;
  for (const r of visible) area += (intersect(r, view)?.w ?? 0) * (intersect(r, view)?.h ?? 0);
  if (area > view.w * view.h * MAX_AREA_SHARE) return "all";
  return visible;
}
