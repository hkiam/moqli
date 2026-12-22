/**
 * Tastaturlayout anwenden (Welle 17.5): liest die Einstellung aus den Editor-Einstellungen, erkennt bei „Automatisch“ das
 * Layout über `navigator.keyboard.getLayoutMap()` (Chromium; neu beim Wechsel des Layouts und beim Zurückkehren ins
 * Fenster) und gibt es an das Befehlsverzeichnis weiter. Ohne Erkennung bleibt die bisherige Zuordnung nach Zeichen und Lage.
 */
import { useSyncExternalStore } from "react";
import { editorPrefs, setEditorPrefs, subscribeEditorPrefs } from "./editorprefs.ts";
import { detectLayout, KEYBOARD_LAYOUTS, type KeyboardLayoutId, type KeyboardLayoutPref } from "./keyboardlayout.ts";
import { setShortcutLayout } from "./shortcuts.ts";

interface KeyboardApi {
  getLayoutMap?: () => Promise<ReadonlyMap<string, string>>;
  addEventListener?: (type: "layoutchange", l: () => void) => void;
  removeEventListener?: (type: "layoutchange", l: () => void) => void;
}
const keyboardApi = (): KeyboardApi | undefined => (typeof navigator !== "undefined" ? (navigator as Navigator & { keyboard?: KeyboardApi }).keyboard : undefined);

/** Ergebnis der Erkennung: Layout, „unknown“ (Browser liefert keins bzw. unbekannt) oder noch offen */
export type DetectState = KeyboardLayoutId | "unknown" | "pending";
let detected: DetectState = "pending";
const listeners = new Set<() => void>();
let map: ReadonlyMap<string, string> | undefined;

function apply() {
  const pref = editorPrefs().keyboardLayout;
  if (pref !== "auto") setShortcutLayout({ id: pref });
  else setShortcutLayout(detected === "pending" || detected === "unknown" ? undefined : { id: detected, map });
}

async function detect() {
  const kb = keyboardApi();
  let next: DetectState = "unknown";
  try {
    if (kb?.getLayoutMap) {
      const m = await kb.getLayoutMap();
      const id = detectLayout(m);
      if (id) { next = id; if (id !== detected || !map) map = new Map(m); }
    }
  } catch { /* z. B. in einem iframe ohne Berechtigung */ }
  if (next !== detected) { detected = next; for (const l of listeners) l(); }
  apply();
}

let started = false;
/** Einmal beim Start der App aufrufen */
export function startKeyboardLayoutSync(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  subscribeEditorPrefs(apply);
  apply();
  void detect();
  keyboardApi()?.addEventListener?.("layoutchange", () => void detect());
  // macOS/Windows wechseln das Layout außerhalb des Browsers – beim Zurückkehren neu lesen
  window.addEventListener("focus", () => void detect());
}

export function useDetectedLayout(): DetectState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => detected);
}

export const layoutName = (id: KeyboardLayoutId) => KEYBOARD_LAYOUTS.find((l) => l.id === id)?.label ?? id;

/** Bezeichnung von „Automatisch“ samt Ergebnis der Erkennung */
export function autoLabel(d: DetectState): string {
  return d === "pending" ? "Automatisch erkennen" : d === "unknown" ? "Automatisch erkennen (nicht erkannt)" : `Automatisch erkennen: ${layoutName(d)}`;
}

/** Untermenü „Tastaturlayout“ für das Hauptmenü › Einstellungen */
export function keyboardLayoutMenu(pref: KeyboardLayoutPref, d: DetectState) {
  return {
    label: "Tastaturlayout",
    items: [
      { label: autoLabel(d), checked: pref === "auto", onClick: () => setEditorPrefs({ keyboardLayout: "auto" }) },
      ...KEYBOARD_LAYOUTS.map((l) => ({ label: l.label, checked: pref === l.id, onClick: () => setEditorPrefs({ keyboardLayout: l.id }) })),
    ],
  };
}
