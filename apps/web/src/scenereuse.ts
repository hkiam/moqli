/**
 * Szene beim Wechsel der Grundlage weiterverwenden (docs/19 „Stand Strang AA“).
 *
 * Beim Öffnen im Live-Stand baute der Viewer eine große Seite bis zu dreimal auf: aus der gespeicherten Version, dann
 * aus dem Live-Stand (neue Knotenobjekte, auch wo sich nichts geändert hat) und noch einmal, wenn die Hülle (Komponenten
 * anderer Seiten) neu ankam – jede Komponente gilt dabei als geändert („alles neu“). Hier wird stattdessen der Inhalt
 * verglichen: Inhaltsgleiche Knoten werden nur getauscht (`rebindScene`, wie beim Anhängen in Strang W), neu
 * aufgezeichnet werden nur Frames mit tatsächlich geänderten Ebenen.
 */
import { sameJsonValue, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import { dirtyTops } from "./editing.ts";
import { nodeTable } from "./viewoverlay.ts";
import { BIG_SCENE, rebindScene, sceneBase, sceneCounts, updatePageScene, type PageScene } from "./scene.ts";

/** Schalter `localStorage["moqli.szene"]="neu"`: immer ganz neu aufbauen (Vergleich, Fehlersuche) */
const ALWAYS_NEW = (() => { try { return globalThis.localStorage?.getItem("moqli.szene") === "neu"; } catch { return false; } })();

/** Ab so vielen Knoten wird nicht mehr verglichen (das Vergleichen selbst kostete dann zu viel) */
export const REUSE_MAX_NODES = 250_000;

export interface SceneReuse {
  /** oberste Frames, die neu aufgezeichnet werden müssen */
  dirty: Set<NodeId>;
  /** inhaltsgleiche Knoten: altes Objekt → neues (für `rebindScene`) */
  swapped: Map<Node, Node>;
}


/**
 * Geänderte Knoten nach Inhalt statt nach Objekt: `ids` (oder ohne Angabe alle Knoten beider Stände) auf tatsächliche
 * Änderungen eingrenzen; inhaltsgleiche Paare kommen nach `swapped`.
 */
export function contentChanges(prev: MoqliDocument, next: MoqliDocument, ids?: Iterable<NodeId>): { changed: Set<NodeId>; swapped: Map<Node, Node> } {
  const changed = new Set<NodeId>();
  const swapped = new Map<Node, Node>();
  const check = (id: NodeId) => {
    const a = prev.nodes[id], b = next.nodes[id];
    if (a === b) return;
    if (a && b && sameJsonValue(a, b)) swapped.set(a, b);
    else changed.add(id);
  };
  if (ids) for (const id of ids) check(id);
  else {
    for (const id in next.nodes) check(id);
    for (const id in prev.nodes) if (!(id in next.nodes)) changed.add(id);
  }
  return { changed, swapped };
}

/** Darstellungsgrundlagen außer Dokument und Kindindex gleich? (Text-Hook, Umriss, Bewegtbild, Modes, Variablen) */
function sameSettings(a: RenderContext, aDoc: MoqliDocument, b: RenderContext): boolean {
  if (a.textHook !== b.textHook || !!a.outline !== !!b.outline || a.mediaFrame !== b.mediaFrame) return false;
  if (!sameJsonValue(a.modes ?? {}, b.modes ?? {})) return false;
  // Variablen färben Ebenen mit eigenen Modes beim Zeichnen ein
  const v = (d: MoqliDocument) => [d.variables, d.variableCollections];
  return v(aDoc).every((t, i) => t === v(b.doc)[i] || sameJsonValue(t, v(b.doc)[i]));
}

/**
 * Neue Grundlage `next` für die Szene, die mit `prev` aufgezeichnet wurde: Welche Frames sind neu aufzuzeichnen?
 * `undefined`, wenn sich das nicht lohnt bzw. nicht sicher ist (andere Einstellungen, Seiten-Mode oder Komponente
 * geändert, zu groß) – dann baut der Aufrufer wie bisher neu auf. `ids`: bekannte Änderungen (sonst alle Knoten).
 * `prev.doc` ist der Stand, aus dem aufgezeichnet wurde; ohne `ids` darf er nicht dieselbe (fortgeschriebene)
 * Knotentabelle wie `next` haben (sonst sähe der Vergleich keine Änderung).
 */
export function sceneReuse(prev: { ctx: RenderContext; doc: MoqliDocument } | undefined, next: RenderContext, pageId: string, ids?: Iterable<NodeId>, nextDoc: MoqliDocument = next.doc): SceneReuse | undefined {
  if (!prev || !sameSettings(prev.ctx, prev.doc, next)) return undefined;
  if (!ids) {
    if (nodeTable(prev.doc) === nodeTable(next.doc)) return undefined;
    let n = 0;
    for (const _ in next.doc.nodes) if (++n > REUSE_MAX_NODES) return undefined;
  }
  const { changed, swapped } = contentChanges(prev.doc, nextDoc, ids);
  const dirty = changed.size ? dirtyTops(prev.doc, nextDoc, changed, pageId, next.children) : new Set<NodeId>();
  return dirty === "all" ? undefined : { dirty, swapped };
}

/**
 * Angezeigte Szene `cur` auf die neue Grundlage `ctx` bringen, ohne die ganze Seite neu aufzuzeichnen: inhaltsgleiche
 * Knoten umbinden, nur Frames mit geänderten Ebenen neu aufzeichnen. `prev`: Stand vor den bekannten Änderungen `ids`
 * (Änderungen im Editor); ohne Angabe der Stand, aus dem `cur` aufgezeichnet wurde, verglichen über alle Knoten
 * (Wechsel Version → Live-Stand). `undefined`, wenn das nicht geht oder zu viel neu aufzuzeichnen wäre – dann baut der
 * Aufrufer wie bisher neu auf. `change.next`: Stand nach den Änderungen in derselben Form wie `prev` (bei Mode- und
 * Sprachansichten der Grundstand ohne Überlagerung, sonst verglichen rohe mit eingefärbten Knoten).
 */
export function reuseScene(cur: PageScene, ctx: RenderContext, pageId: string, change?: { prev: MoqliDocument; ids: Iterable<NodeId>; next?: MoqliDocument }): PageScene | undefined {
  const base = sceneBase(cur);
  if (ALWAYS_NEW || !base || base.pageId !== pageId) return undefined;
  const t0 = performance.now();
  const r = sceneReuse(change ? { ctx: base.ctx, doc: change.prev } : base, ctx, pageId, change?.ids, change?.next);
  sceneCounts.compareMs += performance.now() - t0;
  if (!r) return undefined;
  // neu aufzuzeichnende Ebenen: am Stück nur, solange es wenige sind (sonst in Portionen über den ganzen Aufbau)
  let layers = 0;
  for (const h of cur.hits) if (r.dirty.has(h.topAddress)) layers++;
  if (layers > BIG_SCENE) return undefined;
  if (r.swapped.size) rebindScene(cur, r.swapped);
  sceneCounts.reused++;
  return updatePageScene(cur, ctx, pageId, r.dirty);
}
