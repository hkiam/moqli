/**
 * Player (Welle 12.5): Größe des Bildschirms auf der Bühne (Passend, Breite füllen, 100 %), Verschieben bei
 * Überstand und die Hotspots, die nach einem Fehlklick kurz aufblinken. Reine Logik, ohne DOM.
 */
import type { ProtoHit, Rect } from "./prototype.ts";

export type PlayerSize = "fit" | "fill-width" | "actual";
export const PLAYER_SIZES: [PlayerSize, string][] = [["fit", "Passend"], ["fill-width", "Breite füllen"], ["actual", "100 %"]];

export interface Placement {
  scale: number;
  /** linke obere Ecke des Bildschirms samt Gerät (Bühnen-px) */
  x: number; y: number;
  /** wie weit sich verschieben lässt (0 = passt) */
  maxPan: { x: number; y: number };
}

/**
 * Bildschirm samt Geräterahmen (`full`) auf der Bühne (`stage`) unterbringen. „Passend“ verkleinert höchstens auf
 * die Bühne (nie über 100 %), „Breite füllen“ skaliert auf die Breite (auch größer), „100 %“ zeigt Originalgröße.
 * Was übersteht, lässt sich mit `pan` (0…maxPan) verschieben; was passt, steht mittig.
 */
export function placeScreen(mode: PlayerSize, stage: { w: number; h: number }, full: { w: number; h: number }, pad: number, pan: { x: number; y: number } = { x: 0, y: 0 }): Placement {
  const aw = Math.max(1, stage.w - 2 * pad), ah = Math.max(1, stage.h - 2 * pad);
  const scale = mode === "actual" ? 1 : mode === "fill-width" ? aw / full.w : Math.min(1, aw / full.w, ah / full.h);
  const w = full.w * scale, h = full.h * scale;
  const maxPan = { x: Math.max(0, w - aw), y: Math.max(0, h - ah) };
  const px = Math.min(maxPan.x, Math.max(0, pan.x)), py = Math.min(maxPan.y, Math.max(0, pan.y));
  const x = maxPan.x ? pad - px : (stage.w - w) / 2;
  const y = maxPan.y ? pad - py : Math.max(pad, (stage.h - h) / 2);
  return { scale, x, y, maxPan };
}

/** Verschiebung begrenzen */
export const clampPan = (pan: { x: number; y: number }, max: { x: number; y: number }) => ({ x: Math.min(max.x, Math.max(0, pan.x)), y: Math.min(max.y, Math.max(0, pan.y)) });

/**
 * Hotspots einer Ebene (Bildschirm oder Overlay) in Bühnen-px: Treffer mit Interaktion (Scrollstand steckt schon
 * in den Treffern), beschnitten auf beschneidende Eltern und die Ebene; zu kleine fallen weg. `origin` ist die Lage
 * des Bildschirms in Seitenkoordinaten (Bezug der Trefferrechtecke).
 */
export function hotspotRects(
  hits: ProtoHit[], interactive: (h: ProtoHit) => boolean,
  layer: { ox: number; oy: number; scale: number; rect: Rect }, origin: { x: number; y: number },
): Rect[] {
  const out: Rect[] = [];
  const px = (b: Rect) => ({ x0: layer.ox + (b.x - origin.x) * layer.scale, y0: layer.oy + (b.y - origin.y) * layer.scale, x1: layer.ox + (b.x + b.w - origin.x) * layer.scale, y1: layer.oy + (b.y + b.h - origin.y) * layer.scale });
  for (const h of hits) {
    if (!h.parents.length || !interactive(h)) continue;
    const r = px(h.bounds);
    const clip = (c: { x0: number; y0: number; x1: number; y1: number }) => { r.x0 = Math.max(r.x0, c.x0); r.y0 = Math.max(r.y0, c.y0); r.x1 = Math.min(r.x1, c.x1); r.y1 = Math.min(r.y1, c.y1); };
    for (const p of h.parents) if (p.node.clipsContent) clip(px(p.bounds));
    clip({ x0: layer.rect.x, y0: layer.rect.y, x1: layer.rect.x + layer.rect.w, y1: layer.rect.y + layer.rect.h });
    if (r.x1 - r.x0 < 2 || r.y1 - r.y0 < 2) continue;
    out.push({ x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 });
  }
  return out;
}
