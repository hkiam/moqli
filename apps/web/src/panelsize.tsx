/**
 * Verstellbare Breiten der Seitenleisten im Editor (Seiten/Ebenen links, Inspizieren rechts, Andockbereich).
 * Die Breite gilt je Browser und Gerät (localStorage) – auf dem großen Bildschirm breiter, auf dem Laptop schmaler.
 * Ziehen am Rand, Pfeiltasten am fokussierten Griff (Umschalt = größere Schritte), Doppelklick = Standardbreite.
 */
import { useCallback, useState, type CSSProperties } from "react";

export interface PanelSize { key: string; def: number; min: number; max: number }

export const LEFT_PANEL: PanelSize = { key: "moqli.panel.left", def: 260, min: 200, max: 560 };
export const RIGHT_PANEL: PanelSize = { key: "moqli.panel.right", def: 320, min: 280, max: 640 };
export const DOCK_PANEL: PanelSize = { key: "moqli.dock.width", def: 440, min: 320, max: 1200 };

/** Linke Seitenleiste: Datei (Seiten, Ebenen, Assets), KI oder eingeklappt (undefined) */
export type SideView = "file" | "ai";
/** Schlüssel des gemerkten Zustands der linken Seitenleiste (je Browser, für alle Dateien) */
export const SIDE_KEY = "moqli.side";

/**
 * Linke Seitenleiste beim Öffnen einer Datei. Der zuletzt gewählte Zustand gilt je Browser für alle Dateien
 * (`stored`, gespeichert als „file“, „ai“ bzw. „none“). Eine gerade angelegte Datei (`fresh`) zeigt immer Seiten
 * und Ebenen – wie in Figma, wo man in einer neuen Datei mit der Ebenenliste beginnt. Der gemerkte Zustand bleibt
 * dabei unberührt und gilt für die übrigen Dateien weiter.
 */
export function sideOnOpen(stored: string | null, fresh: boolean): SideView | undefined {
  if (fresh) return "file";
  return stored === "none" ? undefined : stored === "ai" ? "ai" : "file";
}

/** Breite auf erlaubte Werte bringen; `room` = höchstens so viel Platz (z. B. damit die Fläche sichtbar bleibt) */
export function clampWidth(p: PanelSize, w: number, room = Infinity): number {
  const max = Math.max(p.min, Math.min(p.max, room));
  return Math.round(Math.min(Math.max(Number.isFinite(w) ? w : p.def, p.min), max));
}

function read(p: PanelSize): number {
  try {
    const v = Number(localStorage.getItem(p.key));
    return v > 0 ? clampWidth(p, v) : p.def;
  } catch { return p.def; }
}

/** Gespeicherte Breite und Setzer (speichert sofort) */
export function useStoredWidth(p: PanelSize): [number, (w: number, room?: number) => void] {
  const [w, setW] = useState(() => read(p));
  const set = useCallback((next: number, room?: number) => {
    const v = clampWidth(p, next, room);
    setW(v);
    try { if (v === p.def) localStorage.removeItem(p.key); else localStorage.setItem(p.key, String(v)); } catch { /* nur für jetzt */ }
  }, [p]);
  return [w, set];
}

/**
 * Senkrechter Ziehgriff. `side`: an welcher Seite des Panels der Griff sitzt – „end“ (rechter Rand, Panel links)
 * oder „start“ (linker Rand, Panel rechts). Ziehen nach außen vergrößert das Panel.
 */
export function ResizeHandle({ label, side, width, panel, onResize, className, style, room }: {
  label: string; side: "start" | "end"; width: number; panel: PanelSize; onResize(w: number, room?: number): void;
  className?: string; style?: CSSProperties; room?: () => number;
}) {
  const dir = side === "end" ? 1 : -1;
  return (
    <div className={`panel-resize ${className ?? ""}`} role="separator" aria-orientation="vertical" aria-label={label}
      aria-valuenow={width} aria-valuemin={panel.min} aria-valuemax={panel.max} tabIndex={0} style={style}
      title={`${label} – ziehen, Doppelklick setzt zurück`}
      onDoubleClick={() => onResize(panel.def)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const step = (e.shiftKey ? 80 : 20) * (e.key === "ArrowRight" ? 1 : -1) * dir;
        onResize(width + step, room?.());
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const x0 = e.clientX, w0 = width, max = room?.();
        document.body.classList.add("resizing-panel");
        const move = (ev: PointerEvent) => onResize(w0 + (ev.clientX - x0) * dir, max);
        const up = () => {
          document.body.classList.remove("resizing-panel");
          window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
      }} />
  );
}
