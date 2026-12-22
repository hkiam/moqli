/**
 * Animierte Vorschau eines Übergangs im Editor (Welle 12.4): wie der Player die beiden Stände bewegt –
 * als Lage (Anteile der Bildschirmgröße), Deckkraft und Abdunklung je Zeitpunkt. Reine Logik, ohne DOM.
 */
import { springEasing, type PrototypeTransition } from "@moqli/model";
import { bezier, DEFAULT_EASING, sideVector } from "./animate.ts";

/** screen: anderer Bildschirm bzw. Variante; open: Overlay kommt über den Bildschirm */
export type PreviewKind = "screen" | "open";

export interface PreviewPose { x: number; y: number; alpha: number; dim: number }
export interface PreviewFrame {
  from: PreviewPose;
  to: PreviewPose;
  /** liegt das Ziel oben (sonst geht das Alte über dem Ziel hinaus) */
  toOnTop: boolean;
  /** Smart Animate: Zwischenstand der wandernden Karte (Anteile), Farbmischung 0…1 */
  morph?: { x: number; y: number; w: number; h: number; radius: number; mix: number };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const pose = (x = 0, y = 0, alpha = 1, dim = 0): PreviewPose => ({ x, y, alpha, dim });

/** Kartenlage vorher und nachher für die Smart-Animate-Vorschau */
export const MORPH_FROM = { x: 0.12, y: 0.18, w: 0.3, h: 0.22, radius: 0.02 };
export const MORPH_TO = { x: 0.4, y: 0.5, w: 0.48, h: 0.34, radius: 0.08 };

/** Verlauf und Dauer (Sekunden) wie im Player: Feder bestimmt die Dauer selbst */
export function previewTiming(tr: PrototypeTransition): { duration: number; ease: (t: number) => number } {
  if (tr.spring) { const s = springEasing(tr.spring); return { duration: s.duration, ease: s.ease }; }
  return { duration: Math.max(0, tr.duration), ease: bezier(tr.easing ?? DEFAULT_EASING) };
}

/** Stand der Vorschau bei Fortschritt t (0…1, schon mit Verlaufskurve – Federn dürfen über 1 schwingen) */
export function previewFrame(tr: PrototypeTransition, kind: PreviewKind, t: number): PreviewFrame {
  if (tr.type === "instant") return t < 1 ? { from: pose(), to: pose(0, 0, 0), toOnTop: true } : { from: pose(0, 0, 0), to: pose(), toOnTop: true };
  const out = tr.type === "move-out" || tr.type === "slide-out";
  const [vx, vy] = sideVector(tr.direction ?? (out ? "left" : "right"));
  if (kind === "open") {
    // Overlay: der Bildschirm bleibt stehen und dunkelt ab, das Overlay kommt von der Seite bzw. blendet ein
    const slides = tr.type === "move-in" || tr.type === "push" || tr.type === "slide-in";
    return { from: pose(0, 0, 1, 0.4 * t), to: slides ? pose(vx * (1 - t), vy * (1 - t)) : pose(0, 0, Math.min(1, Math.max(0, t))), toOnTop: true };
  }
  if (tr.type === "smart-animate") {
    const m = { x: lerp(MORPH_FROM.x, MORPH_TO.x, t), y: lerp(MORPH_FROM.y, MORPH_TO.y, t), w: lerp(MORPH_FROM.w, MORPH_TO.w, t), h: lerp(MORPH_FROM.h, MORPH_TO.h, t), radius: lerp(MORPH_FROM.radius, MORPH_TO.radius, t), mix: Math.min(1, Math.max(0, t)) };
    return { from: pose(0, 0, 0), to: pose(), toOnTop: true, morph: m };
  }
  if (tr.type === "dissolve") return { from: pose(), to: pose(0, 0, Math.min(1, Math.max(0, t))), toOnTop: true };
  if (out) {
    // das Alte geht zur Seite; beim Gleiten kommt das Ziel abgedunkelt ein Stück nach
    const to = tr.type === "slide-out" ? pose(-vx * (1 - t) * 0.3, -vy * (1 - t) * 0.3, 1, 0.5 * (1 - t)) : pose();
    return { from: pose(vx * t, vy * t), to, toOnTop: false };
  }
  // move-in, push, slide-in: das Ziel kommt von der Seite
  const k = tr.type === "push" ? -t : tr.type === "slide-in" ? -t * 0.3 : 0;
  return { from: pose(vx * k, vy * k, 1, tr.type === "slide-in" ? 0.5 * t : 0), to: pose(vx * (1 - t), vy * (1 - t)), toOnTop: true };
}

/** Fortschritt der Schleife: Pause vorn, Übergang, Pause hinten (ms); liefert den rohen Fortschritt 0…1 */
export function loopProgress(elapsedMs: number, durationS: number, holdMs = 700): number {
  const d = Math.max(1, durationS * 1000), cycle = d + 2 * holdMs;
  const x = elapsedMs % cycle;
  return x < holdMs ? 0 : x > holdMs + d ? 1 : (x - holdMs) / d;
}
