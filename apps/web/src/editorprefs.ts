/**
 * Einstellungen der Arbeitsfläche (Welle 8.8, wie Figmas „Preferences“): Einrasten, Schrittweite der Pfeiltasten,
 * Werkzeug aktiv lassen, Maße an Objekten, Zoom mit dem Mausrad. Je Browser gespeichert wie die Darstellung
 * (`moqli.editorPrefs`); Editor, Hauptmenü und Kontoseite lesen und schreiben über diesen Speicher.
 */
import { useSyncExternalStore } from "react";
import { isKeyboardLayoutPref, type KeyboardLayoutPref } from "./keyboardlayout.ts";

export interface EditorPrefs {
  /** Verschieben, Skalieren und Aufziehen landen auf ganzen Pixeln */
  snapPixel: boolean;
  /** Einrasten an Hilfslinien der Seite und am Elternrahmen */
  snapGeometry: boolean;
  /** Einrasten an Kanten und Mitten benachbarter Ebenen (Smart Guides) */
  snapObjects: boolean;
  /** Pfeiltaste: Schritt in px */
  nudge: number;
  /** ⇧ + Pfeiltaste: Schritt in px */
  bigNudge: number;
  /** Zeichenwerkzeug bleibt nach dem Aufziehen aktiv (sonst zurück zu „Auswählen“) */
  keepTool: boolean;
  /** Maßangabe (B × H) unter der Auswahl */
  dimensions: boolean;
  /** Mausrad zoomt (⇧ + Rad verschiebt); sonst verschiebt das Rad und ⌘/Strg + Rad zoomt */
  wheelZoom: boolean;
  /** Tastaturlayout für Satzzeichen-Kürzel (Welle 17.5); „auto“ erkennt es über den Browser */
  keyboardLayout: KeyboardLayoutPref;
}

export const DEFAULT_EDITOR_PREFS: EditorPrefs = { snapPixel: true, snapGeometry: true, snapObjects: true, nudge: 1, bigNudge: 10, keepTool: false, dimensions: true, wheelZoom: false, keyboardLayout: "auto" };

const KEY = "moqli.editorPrefs";
const listeners = new Set<() => void>();
let cache: { raw: string | null; prefs: EditorPrefs } | undefined;

/** Schrittweite: 0,01 bis 1000 px; Unsinn → Standard */
export function cleanStep(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.min(1000, Math.max(0.01, Math.round(n * 100) / 100)) : fallback;
}

/** Gespeicherten Stand lesen: unbekannte Felder fallen weg, fehlende bekommen den Standard */
export function parseEditorPrefs(raw: string | null): EditorPrefs {
  let o: Record<string, unknown> = {};
  try { const v = raw ? JSON.parse(raw) as unknown : {}; if (v && typeof v === "object" && !Array.isArray(v)) o = v as Record<string, unknown>; } catch { /* Standard */ }
  const bool = (k: keyof EditorPrefs) => (typeof o[k] === "boolean" ? o[k] as boolean : DEFAULT_EDITOR_PREFS[k] as boolean);
  return {
    snapPixel: bool("snapPixel"), snapGeometry: bool("snapGeometry"), snapObjects: bool("snapObjects"),
    nudge: cleanStep(o["nudge"], DEFAULT_EDITOR_PREFS.nudge), bigNudge: cleanStep(o["bigNudge"], DEFAULT_EDITOR_PREFS.bigNudge),
    keepTool: bool("keepTool"), dimensions: bool("dimensions"), wheelZoom: bool("wheelZoom"),
    keyboardLayout: isKeyboardLayoutPref(o["keyboardLayout"]) ? o["keyboardLayout"] : DEFAULT_EDITOR_PREFS.keyboardLayout,
  };
}

export function editorPrefs(): EditorPrefs {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* ohne Speicher */ }
  if (!cache || cache.raw !== raw) cache = { raw, prefs: parseEditorPrefs(raw) };
  return cache.prefs;
}

export function setEditorPrefs(patch: Partial<EditorPrefs>): void {
  const next = parseEditorPrefs(JSON.stringify({ ...editorPrefs(), ...patch }));
  // nur Abweichungen vom Standard speichern (spätere Standardänderungen greifen)
  const diff = Object.fromEntries(Object.entries(next).filter(([k, v]) => DEFAULT_EDITOR_PREFS[k as keyof EditorPrefs] !== v));
  const raw = Object.keys(diff).length ? JSON.stringify(diff) : null;
  try { if (raw) localStorage.setItem(KEY, raw); else localStorage.removeItem(KEY); } catch { /* ohne Speicher: nur bis zum Neuladen */ }
  cache = { raw, prefs: next };
  for (const l of listeners) l();
}

/** Änderungen beobachten (auch aus anderen Tabs); liefert die Abmeldung */
export function subscribeEditorPrefs(l: () => void): () => void {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) l(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(l); window.removeEventListener("storage", onStorage); };
}

export function useEditorPrefs(): EditorPrefs {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    // andere Tabs desselben Browsers
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) l(); };
    window.addEventListener("storage", onStorage);
    return () => { listeners.delete(l); window.removeEventListener("storage", onStorage); };
  }, editorPrefs);
}

/** Pixel-Einrasten: Verschiebung so, dass die linke bzw. obere Kante auf einer ganzen Zahl landet */
export function pixelDelta(start: number, delta: number): number {
  return Math.round(start + delta) - start;
}
