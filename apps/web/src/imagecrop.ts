/**
 * Bild zuschneiden auf der Fläche (Figma „Crop“): Das Bild liegt als Rechteck im Knotenraum, der Knoten ist das
 * Fenster. Die Bildmatrix (Figma `imageTransform`) bildet den normierten Knotenraum (0..1) auf den normierten
 * Bildraum ab; hier wird sie aus dem Bildrechteck gerechnet und zurück. Drehungen im Zuschnitt werden nicht
 * bearbeitet (das Rechteck nimmt die Achsen der Matrix).
 */
import type { Matrix } from "@moqli/model";

export interface CropRect { x: number; y: number; w: number; h: number }
type Pt = { x: number; y: number };

/** Füllen: Bild so groß, dass es den Knoten deckt, mittig */
export function fillRect(size: Pt, img: { w: number; h: number }): CropRect {
  const s = Math.max(size.x / (img.w || 1), size.y / (img.h || 1));
  const w = img.w * s, h = img.h * s;
  return { x: (size.x - w) / 2, y: (size.y - h) / 2, w, h };
}

/** Bildrechteck im Knotenraum aus der Bildmatrix (ohne Matrix: wie „Füllen“) */
export function cropRect(t: Matrix | undefined, size: Pt, img: { w: number; h: number }): CropRect {
  if (!t) return fillRect(size, img);
  const det = t[0] * t[3] - t[1] * t[2] || 1;
  // Umkehrung: normierter Bildraum → normierter Knotenraum
  const i0 = t[3] / det, i3 = t[0] / det, i4 = (t[2] * t[5] - t[3] * t[4]) / det, i5 = (t[1] * t[4] - t[0] * t[5]) / det;
  return { x: size.x * i4, y: size.y * i5, w: size.x * i0, h: size.y * i3 };
}

/** Bildmatrix aus dem Bildrechteck */
export function cropTransform(r: CropRect, size: Pt): Matrix {
  const w = r.w || 1, h = r.h || 1;
  const q = (v: number) => Math.round(v * 1e6) / 1e6;
  return [q(size.x / w), 0, 0, q(size.y / h), q(-r.x / w), q(-r.y / h)];
}

export type CropHandle = "move" | 0 | 1 | 2 | 3;

/** Ecken des Bildrechtecks: oben links, oben rechts, unten rechts, unten links */
export const corners = (r: CropRect): Pt[] => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];

/**
 * Ziehen: verschieben um (dx, dy) oder eine Ecke an `p` ziehen; die gegenüberliegende Ecke bleibt, das
 * Seitenverhältnis des Bildes bleibt erhalten. Mindestgröße 4 px.
 */
export function dragCrop(start: CropRect, handle: CropHandle, p: Pt, from: Pt): CropRect {
  if (handle === "move") return { ...start, x: start.x + p.x - from.x, y: start.y + p.y - from.y };
  const c = corners(start), anchor = c[(handle + 2) % 4]!;
  const ratio = start.w / (start.h || 1);
  // Größe aus dem weiter gezogenen Maß, Verhältnis halten
  let w = Math.abs(p.x - anchor.x), h = Math.abs(p.y - anchor.y);
  if (w / ratio > h) h = w / ratio; else w = h * ratio;
  w = Math.max(4, w); h = Math.max(4 / ratio, h);
  const left = handle === 0 || handle === 3, top = handle === 0 || handle === 1;
  return { x: left ? anchor.x - w : anchor.x, y: top ? anchor.y - h : anchor.y, w, h };
}
