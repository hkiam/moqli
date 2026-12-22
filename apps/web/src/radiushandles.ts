/**
 * Radiusgriffe in den Ecken (Welle 8.4, wie Figma): kleine Kreise innen an den Ecken eines gewählten Rechtecks
 * bzw. Frames. Ziehen zur Mitte vergrößert den Radius aller Ecken, mit ⌥ nur den der gezogenen Ecke.
 * Alle Angaben in Knotenkoordinaten; `scale` ist Bildschirm-Pixel je Knoteneinheit.
 */
import type { Node } from "@moqli/model";

export type Radii = [number, number, number, number];
export type CornerRadius = Node["cornerRadius"];
/** Ecken in der Reihenfolge von `cornerRadius`: oben links, oben rechts, unten rechts, unten links */
export const CORNERS = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] as const;
/** Richtung zur Mitte je Ecke */
const INWARD = [{ x: 1, y: 1 }, { x: -1, y: 1 }, { x: -1, y: -1 }, { x: 1, y: -1 }] as const;

/** Mindestabstand des Griffs von der Ecke auf dem Bildschirm (px) */
export const HANDLE_INSET = 12;
/** Kürzeste Seite auf dem Bildschirm, ab der die Griffe erscheinen (px) */
export const MIN_SIDE = 48;

export const RADIUS_TYPES = new Set<Node["type"]>(["rectangle", "frame", "component"]);

export function radiiOf(r: Node["cornerRadius"]): Radii {
  return Array.isArray(r) ? [...r] as Radii : [r ?? 0, r ?? 0, r ?? 0, r ?? 0];
}

/** Größter wirksamer Radius (halbe kurze Seite) */
export const maxRadius = (size: { x: number; y: number }) => Math.max(0, Math.min(size.x, size.y) / 2);

/** Sind die Griffe bei dieser Größe auf dem Bildschirm sinnvoll? */
export function showRadiusHandles(size: { x: number; y: number }, scale: number): boolean {
  return Math.min(size.x, size.y) * scale >= MIN_SIDE;
}

/** Lage der vier Griffe (Knotenkoordinaten): auf der Diagonale im Abstand des Radius, mindestens HANDLE_INSET px */
export function radiusHandlePoints(size: { x: number; y: number }, radii: Radii, scale: number): { x: number; y: number }[] {
  const max = maxRadius(size), min = HANDLE_INSET / Math.max(scale, 1e-6);
  return CORNERS.map((c, i) => {
    const d = Math.min(max, Math.max(Math.min(radii[i]!, max), min));
    return { x: c.x * size.x + INWARD[i]!.x * d, y: c.y * size.y + INWARD[i]!.y * d };
  });
}

/** Griff unter dem Punkt q (Knotenkoordinaten), Trefferradius `tol` in Knoteneinheiten */
export function radiusHandleAt(size: { x: number; y: number }, radii: Radii, scale: number, q: { x: number; y: number }, tol: number): number {
  const pts = radiusHandlePoints(size, radii, scale);
  let best = -1, bd = tol;
  pts.forEach((p, i) => { const d = Math.hypot(p.x - q.x, p.y - q.y); if (d <= bd) { bd = d; best = i; } });
  return best;
}

/**
 * Neuer Radius beim Ziehen: Startradius plus Weg entlang der Diagonale zur Mitte (ganze Pixel, begrenzt auf die
 * halbe kurze Seite). `from` und `to` in Knotenkoordinaten.
 */
export function draggedRadius(size: { x: number; y: number }, corner: number, r0: number, from: { x: number; y: number }, to: { x: number; y: number }): number {
  const dir = INWARD[corner]!;
  const along = ((to.x - from.x) * dir.x + (to.y - from.y) * dir.y) / 2;
  return Math.round(Math.max(0, Math.min(maxRadius(size), Math.min(r0, maxRadius(size)) + along)));
}

/** Ergebnis als `cornerRadius`: alle Ecken gleich (Zahl) oder nur eine Ecke (⌥) */
export function withRadius(current: Node["cornerRadius"], corner: number, r: number, single: boolean): Node["cornerRadius"] {
  if (!single) return r;
  const list = radiiOf(current);
  list[corner] = r;
  return list.every((x) => x === list[0]) ? list[0] : list;
}
