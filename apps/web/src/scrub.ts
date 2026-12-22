/**
 * Ziehen am Feldnamen (Scrubbing) wie in Figma: nach links oder rechts ziehen ändert den Wert um 1 je Pixel,
 * ⇧ × 10, ⌥ × 0,1. Die Zeichenfläche folgt live (höchstens ein Übernehmen je Bildschirmbild); der ganze Zug ist
 * ein Rückgängig-Schritt, wenn der Viewer über `ScrubStepContext` eine Bearbeitungsklammer anbietet.
 * Nur Maus bzw. Stift – das Feld selbst bleibt wie bisher per Tastatur bedienbar.
 */
import { createContext, useContext, useEffect, useRef } from "react";
import { scrubFactor } from "./numexpr.ts";

/** Beginnt einen gebündelten Rückgängig-Schritt; die zurückgegebene Funktion beendet ihn */
export type BeginScrubStep = () => () => void;
export const ScrubStepContext = createContext<BeginScrubStep | undefined>(undefined);

/** ab so vielen Pixeln gilt ein Druck auf den Namen als Ziehen (darunter bleibt es ein Klick, der das Feld fokussiert) */
const THRESHOLD = 3;

export interface ScrubTarget {
  /** aktueller (angezeigter) Wert beim Start des Ziehens */
  value(): number;
  /** neuer Wert, absolut: Startwert + Weg */
  set(v: number): void;
  /** Änderung seit dem letzten Aufruf (für gemischte Werte, die je Ebene relativ wachsen) */
  add?(delta: number): void;
  /** vor dem Start: angefangene Eingabe im Feld übernehmen; gibt den so gesetzten Wert zurück (sonst gilt `value()`) */
  before?(): number | undefined;
}

/** Ereignisse für das Namensfeld; `undefined`, wenn das Feld nicht ziehbar sein soll */
export interface ScrubHandlers {
  onPointerDown?(e: React.PointerEvent<HTMLElement>): void;
  onPointerMove?(e: React.PointerEvent<HTMLElement>): void;
  onPointerUp?(e: React.PointerEvent<HTMLElement>): void;
  onPointerCancel?(): void;
  onLostPointerCapture?(): void;
  onClick?(e: React.MouseEvent): void;
}

export function useScrub(target: ScrubTarget | undefined): ScrubHandlers {
  const begin = useContext(ScrubStepContext);
  const t = useRef(target);
  t.current = target;
  const state = useRef<{ id: number; x: number; acc: number; sent: number; start?: number; end?: () => void; frame?: number } | undefined>(undefined);
  const dragged = useRef(false);

  const flush = () => {
    const s = state.current, cur = t.current;
    if (!s || s.start === undefined || !cur) return;
    if (s.frame !== undefined) { cancelAnimationFrame(s.frame); s.frame = undefined; }
    const total = Math.round(s.acc * 100) / 100;
    if (total === s.sent) return;
    if (cur.add) cur.add(Math.round((total - s.sent) * 100) / 100);
    else cur.set(Math.round((s.start + total) * 100) / 100);
    s.sent = total;
  };
  const finish = () => {
    const s = state.current;
    if (!s) return;
    flush();
    if (s.frame !== undefined) cancelAnimationFrame(s.frame);
    state.current = undefined;
    document.body.classList.remove("scrubbing");
    s.end?.();
  };
  useEffect(() => () => finish(), []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!target) return {};
  return {
    onPointerDown(e: React.PointerEvent<HTMLElement>) {
      if (e.button !== 0 || e.pointerType === "touch") return;
      // kein Markieren von Text, kein Fokuswechsel; ein Klick ohne Ziehen fokussiert das Feld wie bisher
      e.preventDefault();
      dragged.current = false;
      e.currentTarget.setPointerCapture(e.pointerId);
      state.current = { id: e.pointerId, x: e.clientX, acc: 0, sent: 0 };
    },
    onPointerMove(e: React.PointerEvent<HTMLElement>) {
      const s = state.current;
      if (!s || s.id !== e.pointerId) return;
      const dx = e.clientX - s.x;
      if (s.start === undefined) {
        if (Math.abs(dx) < THRESHOLD) return;
        dragged.current = true;
        s.start = t.current?.before?.() ?? t.current?.value() ?? 0;
        s.end = begin?.();
        document.body.classList.add("scrubbing");
      }
      s.x = e.clientX;
      s.acc += dx * scrubFactor(e);
      if (s.frame === undefined) s.frame = requestAnimationFrame(() => { s.frame = undefined; flush(); });
    },
    onPointerUp(e: React.PointerEvent<HTMLElement>) {
      if (state.current?.id !== e.pointerId) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      finish();
    },
    onPointerCancel() { finish(); },
    onLostPointerCapture() { finish(); },
    // nach einem Zug nicht zusätzlich das Feld fokussieren (das Label leitet den Klick sonst ans Eingabefeld)
    onClick(e: React.MouseEvent) { if (dragged.current) { e.preventDefault(); dragged.current = false; } },
  };
}
