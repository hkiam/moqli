/**
 * Aufklappbare Abschnitte für das Panel „Inspizieren“.
 *
 * Jeder Abschnitt hat eine Kopfzeile mit Titel, Kurzfassung und optionalem Zähler. Ob er offen ist, wird je Modus
 * (Ansehen/Bearbeiten) im Browser gemerkt. Der Inhalt wird auch zugeklappt gerendert (nur verborgen), damit leere
 * Abschnitte – Teilkomponenten, die nichts zeigen – per CSS ganz ausgeblendet werden können.
 */
import { createContext, useCallback, useContext, useId, useState, type ReactNode } from "react";
import { ArrowResetRegular, ChevronDown12Regular, ChevronRight12Regular } from "@fluentui/react-icons";
import { colorToCss } from "@moqli/io-code";
import { colorToHex } from "./editing.ts";
import type { Effect, Paint } from "@moqli/model";

const STORE_KEY = "moqli.inspect.folds";

interface FoldState { mode: string; open: Record<string, boolean>; set(id: string, open: boolean): void }
const FoldContext = createContext<FoldState>({ mode: "view", open: {}, set: () => {} });

function load(): Record<string, boolean> {
  try { const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as unknown; return v && typeof v === "object" ? v as Record<string, boolean> : {}; } catch { return {}; }
}

/** Zustand aller Abschnitte; `setAll` klappt die übergebenen Abschnitte auf oder zu. */
export function useFolds(mode: string) {
  const [open, setOpen] = useState(load);
  const write = (next: Record<string, boolean>) => { try { localStorage.setItem(STORE_KEY, JSON.stringify(next)); } catch { /* ohne Speicher */ } return next; };
  const set = useCallback((id: string, v: boolean) => setOpen((o) => write({ ...o, [`${mode}:${id}`]: v })), [mode]);
  const setAll = useCallback((ids: string[], v: boolean) => setOpen((o) => write({ ...o, ...Object.fromEntries(ids.map((id) => [`${mode}:${id}`, v])) })), [mode]);
  return { state: { mode, open, set } satisfies FoldState, setAll };
}

export const FoldProvider = FoldContext.Provider;

/** Abschnitt von innen aufklappen (z. B. bevor ein Feld darin den Fokus bekommt) */
export function useOpenFold(): (id: string) => void {
  const s = useContext(FoldContext);
  return useCallback((id: string) => { if (!isOpen(s, id)) s.set(id, true); }, [s]);
}

export function isOpen(state: Pick<FoldState, "mode" | "open">, id: string, defaultOpen = true) {
  return state.open[`${state.mode}:${id}`] ?? defaultOpen;
}

export type Tone = "danger" | "warning" | "success" | "neutral";

export function Fold({ id, title, summary, count, tone = "neutral", defaultOpen = true, marked, onReset, action, onKeyDown, children }: {
  id: string; title: string; summary?: ReactNode; count?: number; tone?: Tone; defaultOpen?: boolean;
  /** Feld ist an dieser Instanz-Ebene überschrieben */
  marked?: boolean;
  /** Overrides dieses Abschnitts zurücksetzen (Knopf neben der Markierung, nur wenn `marked`) */
  onReset?: () => void;
  /** Knopf rechts in der Kopfzeile (z. B. „+“ im Export); ein Klick darauf klappt den Abschnitt auf */
  action?: ReactNode;
  onKeyDown?: (e: React.KeyboardEvent) => void; children: ReactNode;
}) {
  const s = useContext(FoldContext);
  const open = isOpen(s, id, defaultOpen);
  const body = useId();
  const head = (
    <button type="button" className="fold-head" aria-expanded={open} aria-controls={body} onClick={() => s.set(id, !open)}>
      {open ? <ChevronDown12Regular /> : <ChevronRight12Regular />}
      <span className={`fold-title${marked ? " overridden" : ""}`} title={marked ? "überschrieben" : undefined}>{title}</span>
      {summary !== undefined && summary !== "" && <span className="fold-summary">{summary}</span>}
      {count !== undefined && count > 0 && <span className={`fold-count ${tone}`}>{count}</span>}
    </button>
  );
  return (
    <div className={`fold${open ? " open" : ""}`} data-fold={id}>
      {action || (marked && onReset)
        ? <div className="fold-headline">{head}<span className="fold-action" onClickCapture={() => { if (!open) s.set(id, true); }}>
            {marked && onReset && <button type="button" className="fold-reset" title={`${title} zurücksetzen (wieder wie in der Hauptkomponente)`} aria-label={`${title} zurücksetzen`} onClick={onReset}><ArrowResetRegular /></button>}
            {action}
          </span></div>
        : head}
      <div className="fold-body" id={body} hidden={!open} onKeyDown={onKeyDown}>{children}</div>
    </div>
  );
}

// ---- Kurzfassungen für Kopfzeilen

const GRADIENT_LABEL: Record<string, string> = { "linear-gradient": "Linearer Verlauf", "radial-gradient": "Radialer Verlauf", "angular-gradient": "Winkelverlauf", "diamond-gradient": "Rautenverlauf" };

export function paintLabel(p: Paint): string {
  if (p.type === "solid") {
    // wie in der Füllungszeile: Hex, Deckkraft nur wenn nicht voll
    const a = (p.color.a ?? 1) * p.opacity;
    return `${colorToHex(p.color)}${a < 1 ? ` ${Math.round(a * 100)} %` : ""}`;
  }
  if (p.type === "image") return "Bild";
  if (p.type === "pattern") return "Muster";
  return GRADIENT_LABEL[p.type] ?? "Verlauf";
}

/** Farbfeld der ersten sichtbaren Füllung und Text (mit „+n“ für weitere) */
export function PaintSummary({ paints, prefix }: { paints: Paint[]; prefix?: string }) {
  // die oberste sichtbare Füllung (letzte im Array) bestimmt, was man sieht
  const list = paints.filter((p) => p.visible);
  const first = list[list.length - 1];
  const text = first ? `${paintLabel(first)}${list.length > 1 ? ` +${list.length - 1}` : ""}` : "keine";
  return <>{first?.type === "solid" && <span className="swatch" style={{ background: colorToCss(first.color) }} />}{prefix ? `${prefix} ` : ""}{text}</>;
}

const EFFECT_LABEL: Record<string, string> = { "drop-shadow": "Schatten", "inner-shadow": "Innenschatten", "layer-blur": "Unschärfe", "background-blur": "Hintergrund-Unschärfe", noise: "Rauschen", glass: "Glas" };
export function effectsText(effects: Effect[]): string {
  return [...new Set(effects.filter((e) => e.visible).map((e) => EFFECT_LABEL[e.type] ?? e.type))].join(", ") || "keine";
}
