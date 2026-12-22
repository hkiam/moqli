/**
 * Bogengriffe einer Ellipse auf der Fläche (Figma „Arc“): Griff für das Ende (Bogen), für den Anfang und für den
 * Innenradius. Alles im Knotenraum; Winkel im Bogenmaß, 0 = rechts, im Uhrzeigersinn (y nach unten).
 */
export interface Arc { start: number; end: number; inner: number }
type Pt = { x: number; y: number };
export type ArcHandle = "end" | "start" | "inner";

const TAU = Math.PI * 2;
export const FULL_ARC: Arc = { start: 0, end: TAU, inner: 0 };
/** Griffe liegen etwas innerhalb des Rands, damit sie nicht auf den Größengriffen sitzen */
const R = 0.86;

const at = (size: Pt, t: number, k: number): Pt => ({ x: size.x / 2 + (size.x / 2) * k * Math.cos(t), y: size.y / 2 + (size.y / 2) * k * Math.sin(t) });

/** Lage der Griffe; der Anfangsgriff fehlt bei vollem Bogen (er läge auf dem Endgriff) */
export function arcHandles(size: Pt, arc: Arc): { end: Pt; start?: Pt; inner: Pt } {
  const full = arc.end - arc.start >= TAU - 1e-4;
  const mid = full ? arc.start : arc.start + (arc.end - arc.start) / 2;
  return {
    end: at(size, arc.end, R),
    ...(full ? {} : { start: at(size, arc.start, R) }),
    inner: at(size, mid, Math.max(arc.inner, 0)),
  };
}

/** Winkel eines Punkts im Knotenraum (bezogen auf die Ellipse) und sein Abstand als Anteil des Radius */
function polar(size: Pt, q: Pt): { t: number; r: number } {
  const nx = (q.x - size.x / 2) / (size.x / 2 || 1), ny = (q.y - size.y / 2) / (size.y / 2 || 1);
  return { t: Math.atan2(ny, nx), r: Math.hypot(nx, ny) };
}

const snapTo = (t: number, step: number) => Math.round(t / step) * step;

/**
 * Griff an Punkt `q` ziehen. Ende: Bogen vom Anfang bis zum Punkt (rastet bei vollem Kreis ein); Anfang: das Ende
 * bleibt; Innen: Abstand vom Mittelpunkt (0 bis 99 %). `snap` (⇧): Winkel in 15°-Schritten, Innenradius in 5 %.
 */
export function dragArc(arc: Arc, handle: ArcHandle, size: Pt, q: Pt, snap = false): Arc {
  const { t, r } = polar(size, q);
  const ang = snap ? snapTo(t, Math.PI / 12) : t;
  if (handle === "inner") {
    const inner = Math.max(0, Math.min(0.99, snap ? snapTo(r, 0.05) : r));
    return { ...arc, inner: inner < 0.01 ? 0 : inner };
  }
  if (handle === "end") {
    let sweep = ((ang - arc.start) % TAU + TAU) % TAU;
    // kurz vor bzw. hinter dem Anfang: voller Kreis bzw. nichts
    if (sweep > TAU - 0.05 || (sweep < 0.05 && arc.end - arc.start > Math.PI)) sweep = TAU;
    return { ...arc, end: arc.start + sweep };
  }
  // Anfang verschieben, Ende bleibt
  let sweep = ((arc.end - ang) % TAU + TAU) % TAU;
  if (sweep < 0.01) sweep = TAU;
  const start = ((ang % TAU) + TAU) % TAU;
  return { ...arc, start, end: start + sweep };
}

/** Voller Bogen ohne Loch braucht kein Feld */
export const arcField = (a: Arc): Arc | undefined => (a.inner === 0 && a.end - a.start >= TAU - 1e-4 ? undefined : a);
