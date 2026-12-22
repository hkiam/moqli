/**
 * „Alles zeigen“ / „Auswahl zeigen“ als reine Rechnung (Welle 17.1): aus Bereich und Größe der Zeichenfläche den
 * Ausschnitt bestimmen, und entscheiden, welcher Ausschnitt nach einem Seitenwechsel gilt.
 */
export interface FitRect { x: number; y: number; w: number; h: number }
export interface FitView { x: number; y: number; zoom: number }

export const MIN_ZOOM = 0.02, MAX_ZOOM = 256;
export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/**
 * Ausschnitt, der `r` mittig in eine Fläche `w`×`h` einpasst. Ohne Auswahl (ganze Seite) 40 px Rand und höchstens
 * 100 %, für eine Auswahl 80 px Rand und höchstens 200 % (kleine Ebenen bleiben im Zusammenhang sichtbar).
 * `undefined`, solange die Fläche noch keine Größe hat.
 */
export function fitView(r: FitRect, w: number, h: number, selection = false): FitView | undefined {
  if (!(w > 0) || !(h > 0)) return undefined;
  const pad = selection ? 80 : 40;
  const zoom = clampZoom(Math.min(Math.max(w - 2 * pad, 1) / Math.max(r.w, 1), Math.max(h - 2 * pad, 1) / Math.max(r.h, 1), selection ? 2 : 1));
  return { zoom, x: r.x + r.w / 2 - w / 2 / zoom, y: r.y + r.h / 2 - h / 2 / zoom };
}

/** Liegt `r` mit dem Ausschnitt `v` vollständig in der Fläche `w`×`h`? (für Tests und Prüfungen) */
export function viewContains(v: FitView, w: number, h: number, r: FitRect, eps = 1e-6): boolean {
  const x0 = (r.x - v.x) * v.zoom, y0 = (r.y - v.y) * v.zoom;
  const x1 = (r.x + r.w - v.x) * v.zoom, y1 = (r.y + r.h - v.y) * v.zoom;
  return x0 >= -eps && y0 >= -eps && x1 <= w + eps && y1 <= h + eps;
}

/**
 * Darf die Zeichenfläche die Szene zeigen? Erst, wenn sie zur gewählten Seite gehört. Beim Seitenwechsel ist die
 * Seite einen Durchlauf früher neu als die Szene; mit der alten Szene eingepasst, landete deren Ausschnitt als
 * „gemerkter Ausschnitt“ bei der neuen Seite und „Alles zeigen“ passte beim ersten Wechsel nicht (bis Welle 17.1).
 */
export function sceneFitsPage(pageId: string | undefined, scenePageId: string | undefined): boolean {
  return !!pageId && pageId === scenePageId;
}
