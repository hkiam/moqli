/**
 * Pixelvorschau (wie Figma „Pixel preview“): Die Fläche wird mit 1× bzw. 2× gerastert und vergrößert ohne Glättung
 * gezeigt, so wie das Design auf einem Bildschirm mit dieser Pixeldichte erscheint (Kantenglättung, halbe Pixel).
 */
export type PixelPreview = 0 | 1 | 2;

export interface PreviewPlan {
  /** Ursprung des Zwischenbilds in Seitenkoordinaten (auf das Pixelraster der Vorschau gerundet) */
  ox: number;
  oy: number;
  /** Größe des Zwischenbilds in Pixeln */
  pw: number;
  ph: number;
  /** Pixel je Designeinheit */
  scale: number;
}

/**
 * Plan für das Zwischenbild; `undefined`, wenn die Vorschau nichts ändert (aus, oder der Bildschirm zeigt
 * höchstens so viele Pixel je Einheit wie die Vorschau).
 */
export function previewPlan(mode: PixelPreview, view: { x: number; y: number; zoom: number }, size: { w: number; h: number; dpr: number }): PreviewPlan | undefined {
  if (!mode || view.zoom * size.dpr <= mode) return undefined;
  const scale = mode;
  const ox = Math.floor(view.x * scale) / scale, oy = Math.floor(view.y * scale) / scale;
  const pw = Math.ceil((view.x + size.w / view.zoom - ox) * scale) + 1;
  const ph = Math.ceil((view.y + size.h / view.zoom - oy) * scale) + 1;
  if (pw <= 0 || ph <= 0 || pw * ph > 16_000_000) return undefined;
  return { ox, oy, pw, ph, scale };
}
