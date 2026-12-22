/**
 * Seiten-Doc vorab anhängen, sobald Bearbeiten wahrscheinlich ist (Strang W, docs/19 „Stand Strang W“): Beim
 * seitenweisen Bearbeiten zeigt der Browser eine Seite zunächst nur als einfache Objekte. Wählt jemand eine Ebene, ein
 * Zeichenwerkzeug oder fügt ein (⌘V), lädt die Sitzung das Seiten-Y.Doc im Hintergrund – die erste Änderung gilt dann
 * ohne Wartezeit. Kommt eine Änderung doch vorher, hält die Brücke sie sichtbar zurück, bis die Seite da ist.
 *
 * Beim Anhängen bindet der Hook die Szene auf die Knotenobjekte aus dem Y.Doc um (`rebindScene`).
 *
 * Für Messungen (E2E) steht der Zustand der Sitzung in `window.__moqliLive` (angehängte Seiten, Anhängezeiten).
 */
import { useEffect } from "react";
import type { CanvasTool } from "./editing.ts";
import type { LiveSession } from "./livesync.ts";
import { rebindScene, type PageScene } from "./scene.ts";

/** Werkzeuge ohne Änderung am Dokument */
const LOOK_ONLY = new Set<CanvasTool>(["select", "hand", "comment"]);

export function useEditPrefetch(session: LiveSession | undefined, pageId: string | undefined, selection: readonly string[], tool: CanvasTool, scene: { readonly current: PageScene | undefined }) {
  const light = !!session?.lightView;
  // jede neue Auswahl zählt als Tätigkeit auf der Seite (Ruhezeit bis zum Freigeben, Strang AH)
  const selected = selection.join("\u0001");
  useEffect(() => {
    if (light && pageId && selected) void session!.prepareEdit(pageId);
  }, [light, session, pageId, selected]);
  // eine bestehende Auswahl hält die Seite angehängt (kein Abgeben nach der Ruhezeit, Review 28.11.)
  const hasSelection = selected !== "";
  useEffect(() => {
    if (!light) return;
    session!.setSelection(hasSelection ? pageId : undefined);
  }, [light, session, pageId, hasSelection]);
  useEffect(() => {
    if (light && pageId && !LOOK_ONLY.has(tool)) void session!.prepareEdit(pageId);
  }, [light, session, pageId, tool]);
  useEffect(() => {
    if (!light || !pageId) return;
    // Einfügen liest die Zwischenablage asynchron – der Tastendruck gibt einen Vorsprung
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") void session!.prepareEdit(pageId); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [light, session, pageId]);
  // Anhängen tauscht die Knotenobjekte der Ansicht still gegen die aus dem Y.Doc: Szene umbinden, damit die alten frei werden
  useEffect(() => {
    if (!session?.lightView) return;
    return session.mirror.onSwap((swapped) => { if (scene.current) rebindScene(scene.current, swapped); });
  }, [session, scene]);
  // Messwerte für E2E (nur lesen)
  useEffect(() => {
    if (!session?.paged) return;
    const w = window as unknown as { __moqliLive?: unknown };
    w.__moqliLive = { stats: session.stats, attached: () => session.loadedPages().filter((p) => session.isAttached(p)), viewed: () => session.loadedPages().filter((p) => !session.isAttached(p)) };
    return () => { if (w.__moqliLive && (w.__moqliLive as { stats: unknown }).stats === session.stats) delete w.__moqliLive; };
  }, [session]);
}
