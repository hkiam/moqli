/**
 * Motion im Prototyp-Player (Welle 16.3) – reine Logik: welche Animationen wann starten (beim Erscheinen eines
 * Bildschirms bzw. Overlays oder über die Aktion „Animation abspielen“), das gezeigte Dokument zu einem Zeitpunkt und
 * ob noch etwas läuft. Startzeiten sind `performance.now()`-Zeiten; ein Start in der Zukunft (nach einem Übergang)
 * zeigt bis dahin den Anfangszustand – so landet Smart Animate gleich auf dem ersten Bild der Animation.
 *
 * Reduzierte Bewegung („Animationen überspringen“): einmalige Animationen stehen sofort auf ihrem Endzustand,
 * wiederholende bleiben aus (die Ebene zeigt ihren gestalteten Zustand).
 */
import { applyMotion, motionNodes, motionTotal, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { patchChildren } from "./motiontimeline.ts";

/** Ebene → Startzeit */
export type Plays = Map<NodeId, number>;

interface View { doc: MoqliDocument; children: Map<NodeId, Node[]> }

/** weit in der Vergangenheit: Animation ist zu Ende */
const DONE = -1e12;

function start(doc: MoqliDocument, n: Node, at: number, skip: boolean, out: Plays) {
  if (!n.motion) return;
  if (skip) { if (Number.isFinite(motionTotal(doc, n.motion))) out.set(n.id, DONE); else out.delete(n.id); return; }
  out.set(n.id, at);
}

/**
 * Animationen „beim Erscheinen“ für neu gezeigte Ebenen (Bildschirm, Overlays) starten; Animationen von Ebenen, die
 * nicht mehr zu sehen sind, fallen weg. Gleich gebliebene Ebenen laufen weiter.
 */
export function appearPlays(view: View, layerIds: NodeId[], prevIds: NodeId[], plays: Plays, at: number, skip = false): Plays {
  const out: Plays = new Map();
  for (const id of layerIds) {
    const fresh = !prevIds.includes(id);
    for (const n of motionNodes(view.doc, id, view.children)) {
      if (fresh) { if (n.motion?.trigger !== "action") start(view.doc, n, at, skip, out); }
      else if (plays.has(n.id)) out.set(n.id, plays.get(n.id)!);
    }
  }
  return out;
}

/** „Animation abspielen“: Ebene und alle Ebenen darin (neu) starten – unabhängig vom Auslöser */
export function actionPlays(view: View, target: NodeId, plays: Plays, at: number, skip = false): Plays {
  const out = new Map(plays);
  for (const n of motionNodes(view.doc, target, view.children)) start(view.doc, n, at, skip, out);
  return out;
}

/** Gezeigtes Dokument mit den animierten Werten zur Zeit `now` (Kinderlisten nachgezogen) */
export function motionView<T extends View>(view: T, plays: Plays, now: number): T {
  if (!plays.size) return view;
  const list = [...plays].map(([nodeId, s]) => ({ nodeId, start: s }));
  const doc = applyMotion(view.doc, list, now);
  if (doc === view.doc) return view;
  return { ...view, doc, children: patchChildren(view.children, doc, list.map((p) => p.nodeId)) };
}

/** Läuft noch eine Animation (oder beginnt eine später)? Dann braucht der Player das nächste Bild */
export function motionRunning(doc: MoqliDocument, plays: Plays, now: number): boolean {
  for (const [id, s] of plays) {
    const m = doc.nodes[id]?.motion;
    if (m && now < s + motionTotal(doc, m)) return true;
  }
  return false;
}

/** Hat die Seite überhaupt Animationen? (Knopf „Animationen“ im Player) */
export const pageHasMotion = (view: View, pageId: NodeId) => motionNodes(view.doc, pageId, view.children).length > 0;

/** Systemeinstellung „Bewegung reduzieren“ */
export function prefersReducedMotion(): boolean {
  try { return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}
