/**
 * Seitenübergreifende Operationen auf Seiten-Y.Docs (ADR 0006, docs/19a Abschnitt 4). Reine Funktionen auf
 * (Quell-Doc, Ziel-Doc); der Server führt sie serialisiert je Datei aus und speichert die Updates aller beteiligten
 * Docs in einer DB-Transaktion (`captureDocUpdates`).
 *
 * Verschieben auf eine andere Seite: Der Teilbaum wird im Ziel angelegt (gleiche IDs – Verweise aus anderen Seiten
 * bleiben gültig) und in der Quelle als Grabstein markiert (`moved`). Die Knoten-Maps in der Quelle bleiben vorerst
 * stehen: Änderungen, die ein Client gleichzeitig noch an der Quelle gemacht hat und die erst nach dem Verschieben am
 * Server ankommen, leitet `forwardMovedChanges` an das Ziel weiter. Ergebnis gleichzeitiger Änderungen (festgelegt,
 * getestet in test/crosspage.test.ts):
 *   - Feldänderung an einem verschobenen Knoten → wird im Ziel übernommen (Ankunftsreihenfolge am Server entscheidet).
 *   - Eltern/Lage der Wurzel des verschobenen Teilbaums → bleiben im Ziel (Verschieben gewinnt).
 *   - Umhängen eines inneren Knotens → übernommen, wenn der neue Elternknoten im Ziel liegt; sonst bleibt er.
 *   - Neues Kind unter einem verschobenen Knoten (oder dorthin umgehängt) → zieht samt Teilbaum mit ins Ziel.
 *   - Löschen eines verschobenen Knotens → wird im Ziel gelöscht (Löschen gewinnt, wie heute).
 * `purgeMoved` räumt die Grabsteine, sobald kein Client mehr einen älteren Stand der Quelle hat; danach gehen späte
 * Änderungen wie bei gleichzeitigem Löschen verloren.
 */
import * as Y from "yjs";
import type { Node, NodeId } from "./index.ts";
import { between } from "./order.ts";
import {
  collectPathIds, hasLiveNode, movedMap, newPageDoc, nodesMap, pageIdOf, pathsMap, readPageNodes, readYNode,
  type MovedMark, type NodeChanges,
} from "./pagedocs.ts";
import { isCompactDoc, nodeField, nodeYMapFor, setNodeField } from "./compactnodes.ts";

/** Herkunft von Server-Operationen (nicht von lokalen UndoManagern erfasst) */
export const CROSS_PAGE_ORIGIN = "crosspage";

export interface MoveItem {
  id: NodeId;
  /** neuer Elternknoten im Ziel (Standard: die Zielseite) */
  parentId?: NodeId;
  /** Bruchindex (Standard: hinter das letzte Kind) */
  position?: string;
}

/** Umkehrbare Beschreibung einer seitenübergreifenden Operation (eigener Rückgängig-Eintrag) */
export type CrossPageOp =
  | { kind: "move"; from: NodeId; to: NodeId; items: Required<MoveItem>[] }
  | { kind: "delete-page"; pageId: NodeId }
  | { kind: "restore-page"; pageNode: Node; state: Uint8Array };

export interface MoveResult {
  /** alle verschobenen Knoten (Wurzeln und Nachfahren) */
  moved: NodeId[];
  /** Operation, die das Verschieben rückgängig macht */
  inverse: CrossPageOp;
}

let opCounter = 0;
const nextOpId = () => `op${Date.now().toString(36)}${(opCounter++).toString(36)}`;

/** Kinder je Elternknoten (nur lebende Knoten) */
function childIndex(page: Y.Doc): Map<NodeId, NodeId[]> {
  const moved = movedMap(page);
  const out = new Map<NodeId, NodeId[]>();
  nodesMap(page).forEach((m, id) => {
    if (moved.has(id)) return;
    const p = m.get("parentId") as NodeId | null;
    if (!p) return;
    const l = out.get(p);
    if (l) l.push(id); else out.set(p, [id]);
  });
  return out;
}

/** letzte Position unter einem Elternknoten */
function lastPosition(page: Y.Doc, parentId: NodeId): string | null {
  const moved = movedMap(page);
  let last: string | null = null;
  nodesMap(page).forEach((m, id) => {
    if (moved.has(id) || m.get("parentId") !== parentId) return;
    const p = m.get("position") as string;
    if (last === null || p > last) last = p;
  });
  return last;
}

/** Knoten ins Doc schreiben (vorhandene Map – z. B. ein Grabstein – wird feldweise ersetzt) */
function writeNode(page: Y.Doc, n: Node) {
  const nodes = nodesMap(page);
  const m = nodes.get(n.id);
  if (!m) { nodes.set(n.id, nodeYMapFor(page, n)); return; }
  for (const k of [...m.keys()]) if ((n as unknown as Record<string, unknown>)[k] === undefined) m.delete(k);
  // im Format des Ziel-Docs (kompakt: Standardwerte entfallen, Objekte als JSON-Text)
  for (const [k, v] of Object.entries(n)) if (v !== undefined) setNodeField(m, k, v);
}

/**
 * Teilbäume von `src` nach `dst` verschieben (gleiche IDs). Wurzeln, deren Vorfahr ebenfalls verschoben wird, zählen
 * als Nachfahren. Liefert die Umkehrung (zurück an die alte Stelle).
 */
export function moveNodesToPage(src: Y.Doc, dst: Y.Doc, items: (MoveItem | NodeId)[], opts: { op?: string; origin?: unknown } = {}): MoveResult {
  const from = pageIdOf(src), to = pageIdOf(dst);
  if (!from || !to) throw new Error("Quelle und Ziel müssen Seiten-Docs sein");
  if (from === to) throw new Error("Quelle und Ziel sind dieselbe Seite");
  const op = opts.op ?? nextOpId();
  const origin = opts.origin ?? CROSS_PAGE_ORIGIN;
  const list: MoveItem[] = items.map((x) => (typeof x === "string" ? { id: x } : x));
  const ids = new Set(list.map((x) => x.id));
  const nodes = nodesMap(src);
  const read = (id: NodeId) => { const m = nodes.get(id); return m && !movedMap(src).has(id) ? readYNode(m) : undefined; };
  // nur oberste Wurzeln
  const roots = list.filter((x) => {
    if (!read(x.id)) throw new Error(`Knoten ${x.id} gibt es auf der Quellseite nicht`);
    for (let p = read(x.id)!.parentId, i = 0; p && p !== from && i < 10_000; i++) { if (ids.has(p)) return false; p = read(p)?.parentId ?? null; }
    return true;
  });
  const kids = childIndex(src);
  const subtree: Node[] = [];
  const rootIds = new Set(roots.map((r) => r.id));
  const seen = new Set<NodeId>();
  for (const r of roots) {
    const stack = [r.id];
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      subtree.push(read(id)!);
      for (const c of kids.get(id) ?? []) stack.push(c);
    }
  }
  // Ziel-Eltern prüfen und Lagen vergeben
  const placed = new Map<NodeId, { parentId: NodeId; position: string }>();
  const tails = new Map<NodeId, string | null>();
  for (const r of roots) {
    const parentId: NodeId = r.parentId ?? to;
    if (parentId !== to && !hasLiveNode(dst, parentId)) throw new Error(`Zielknoten ${parentId} gibt es auf der Zielseite nicht`);
    let position = r.position;
    if (!position) {
      const last = tails.has(parentId) ? tails.get(parentId)! : lastPosition(dst, parentId);
      position = between(last, null);
      tails.set(parentId, position);
    }
    placed.set(r.id, { parentId, position });
  }
  const inverse: CrossPageOp = {
    kind: "move", from: to, to: from,
    items: roots.map((r) => { const n = read(r.id)!; return { id: r.id, parentId: n.parentId ?? from, position: n.position }; }),
  };
  // Pfade mitnehmen
  const pathIds = new Set<string>();
  for (const n of subtree) collectPathIds(n, pathIds);
  const sp = pathsMap(src), dp = pathsMap(dst);
  dst.transact(() => {
    for (const id of pathIds) { const v = sp.get(id); if (v !== undefined && !dp.has(id)) dp.set(id, v); }
    const dm = movedMap(dst);
    for (const n of subtree) {
      const at = placed.get(n.id);
      writeNode(dst, at ? { ...n, ...at } : n);
      if (dm.has(n.id)) dm.delete(n.id); // Grabstein aus früherem Verschieben aufheben
    }
  }, origin);
  src.transact(() => {
    const sm = movedMap(src);
    for (const n of subtree) sm.set(n.id, { to, op, root: rootIds.has(n.id) } satisfies MovedMark);
  }, origin);
  return { moved: subtree.map((n) => n.id), inverse };
}

/**
 * Hauptkomponente (oder ganzes Set) auf eine andere Seite verschieben. Eine Variante zieht ihr Set mit (Varianten
 * verlassen ihr Set nicht). Liefert zusätzlich die IDs der verschobenen Komponenten (für Index und Hüllen).
 */
export function moveComponentToPage(src: Y.Doc, dst: Y.Doc, componentId: NodeId, opts: { parentId?: NodeId; position?: string; op?: string; origin?: unknown } = {}): MoveResult & { components: NodeId[] } {
  const m = nodesMap(src).get(componentId);
  const type = m?.get("type");
  if (!m || movedMap(src).has(componentId) || (type !== "component" && type !== "component-set")) throw new Error(`${componentId} ist keine Komponente dieser Seite`);
  const parent = m.get("parentId") as NodeId;
  const id = type === "component" && nodesMap(src).get(parent)?.get("type") === "component-set" ? parent : componentId;
  const r = moveNodesToPage(src, dst, [{ id, parentId: opts.parentId, position: opts.position }], opts);
  const components = r.moved.filter((x) => { const t = nodesMap(dst).get(x)?.get("type"); return t === "component" || t === "component-set"; });
  return { ...r, components };
}

/**
 * Späte Änderungen an verschobenen Knoten weiterleiten (siehe Dateikopf). `changes` stammt aus
 * `collectNodeChanges(src, () => Y.applyUpdate(src, update))`; `docOf` liefert das Ziel-Doc zu einer Seiten-ID
 * (geladen; der Server lädt es bei Bedarf). Liefert die geänderten Ziel-Docs.
 */
export function forwardMovedChanges(src: Y.Doc, changes: NodeChanges, docOf: (pageId: NodeId) => Y.Doc | undefined, origin: unknown = CROSS_PAGE_ORIGIN): Set<Y.Doc> {
  const moved = movedMap(src);
  const nodes = nodesMap(src);
  const touched = new Set<Y.Doc>();
  if (!moved.size) return touched;
  // 1. Felder und Löschungen verschobener Knoten
  const followers: NodeId[] = [];
  for (const [id, fields] of changes) {
    const mark = moved.get(id);
    if (!mark) {
      // nicht verschoben, hängt aber (neu) unter einem verschobenen Knoten → mitziehen
      const m = nodes.get(id);
      const p = m?.get("parentId") as NodeId | undefined;
      if (m && p && moved.has(p)) followers.push(id);
      continue;
    }
    const dst = docOf(mark.to);
    if (!dst) continue;
    const dm = nodesMap(dst).get(id);
    const m = nodes.get(id);
    if (!m) {
      if (dm && !movedMap(dst).has(id)) { dst.transact(() => nodesMap(dst).delete(id), origin); touched.add(dst); }
      src.transact(() => moved.delete(id), origin);
      continue;
    }
    if (!dm || movedMap(dst).has(id)) continue;
    const keys = fields ?? new Set([...m.keys(), ...dm.keys()]);
    const patch: [string, unknown][] = [];
    for (const k of keys) {
      if (k === "id") continue;
      if (k === "parentId" || k === "position") {
        if (mark.root) continue;
        const np = m.get("parentId") as NodeId;
        if (!hasLiveNode(dst, np) && np !== mark.to) continue;
        patch.push(["parentId", np], ["position", m.get("position")]);
        continue;
      }
      patch.push([k, nodeField(m, k)]);
    }
    if (!patch.length) continue;
    // Feldwerte (nicht die gespeicherte Form) übertragen: Quelle und Ziel dürfen verschiedene Formate haben
    dst.transact(() => { for (const [k, v] of patch) setNodeField(dm, k, v); }, origin);
    touched.add(dst);
  }
  // 2. Neue Kinder unter verschobenen Knoten: samt Teilbaum ins Ziel (Eltern bleiben)
  const byTarget = new Map<NodeId, MoveItem[]>();
  for (const id of followers) {
    if (moved.has(id)) continue;
    const m = nodes.get(id)!;
    const p = m.get("parentId") as NodeId;
    const to = moved.get(p)!.to;
    const dst = docOf(to);
    if (!dst || !hasLiveNode(dst, p)) continue;
    const l = byTarget.get(to) ?? [];
    l.push({ id, parentId: p, position: m.get("position") as string });
    byTarget.set(to, l);
  }
  for (const [to, items] of byTarget) {
    const dst = docOf(to)!;
    const r = moveNodesToPage(src, dst, items, { origin });
    // Nachzügler sind keine Wurzeln im Sinne von „Lage bleibt“: ihr Umhängen wird weitergeleitet
    src.transact(() => { for (const id of r.moved) moved.set(id, { ...moved.get(id)!, root: false }); }, origin);
    touched.add(dst);
  }
  return touched;
}

/** Grabsteine räumen (alle oder die der genannten Operationen); liefert die Zahl entfernter Knoten */
export function purgeMoved(src: Y.Doc, ops?: Iterable<string>, origin: unknown = CROSS_PAGE_ORIGIN): number {
  const only = ops ? new Set(ops) : undefined;
  const moved = movedMap(src);
  const nodes = nodesMap(src);
  const ids: NodeId[] = [];
  moved.forEach((m, id) => { if (!only || only.has(m.op)) ids.push(id); });
  if (ids.length) src.transact(() => { for (const id of ids) { nodes.delete(id); moved.delete(id); } }, origin);
  return ids.length;
}

/** Prototyp-Ziele (`target`) auf kopierte Knoten umstellen */
function remapTargets(value: unknown, map: Map<NodeId, NodeId>): unknown {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => remapTargets(v, map));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = k === "target" && typeof v === "string" && map.has(v) ? map.get(v) : remapTargets(v, map);
  return out;
}

/**
 * Seite duplizieren: neues Seiten-Doc mit neuen IDs, Seitenknoten im Kopf direkt hinter der Vorlage. Prototyp-Ziele
 * innerhalb der Seite zeigen auf die Kopien; Instanzen behalten ihre Hauptkomponente (wie ⌘D in editing.ts – kopierte
 * Hauptkomponenten sind neue, zunächst unbenutzte Komponenten).
 */
export function duplicatePage(head: Y.Doc, src: Y.Doc, opts: { newPageId: NodeId; newId: (old: NodeId) => NodeId; name?: string; origin?: unknown }): { page: Y.Doc; idMap: Map<NodeId, NodeId>; inverse: CrossPageOp } {
  const pageId = pageIdOf(src);
  const hn = nodesMap(head);
  const pm = pageId ? hn.get(pageId) : undefined;
  if (!pageId || !pm) throw new Error("Seite fehlt im Kopf");
  if (hn.has(opts.newPageId)) throw new Error(`Seite ${opts.newPageId} gibt es schon`);
  const origin = opts.origin ?? CROSS_PAGE_ORIGIN;
  const pageNode = readYNode(pm);
  const nodes = readPageNodes(src);
  const idMap = new Map<NodeId, NodeId>([[pageId, opts.newPageId]]);
  for (const id of Object.keys(nodes)) idMap.set(id, opts.newId(id));
  const copies: Node[] = [];
  for (const n of Object.values(nodes)) {
    const c = structuredClone(n);
    c.id = idMap.get(n.id)!;
    c.parentId = n.parentId ? (idMap.get(n.parentId) ?? n.parentId) : null;
    if (c.prototype) c.prototype = remapTargets(c.prototype, idMap) as Node["prototype"];
    copies.push(c);
  }
  const paths: Record<string, string> = {};
  const used = new Set<string>();
  for (const n of copies) collectPathIds(n, used);
  const sp = pathsMap(src);
  for (const id of used) { const v = sp.get(id); if (v !== undefined) paths[id] = v; }
  const page = newPageDoc(opts.newPageId, copies, paths, undefined, isCompactDoc(src));
  // hinter die Vorlage
  let next: string | null = null;
  hn.forEach((m) => {
    if (m.get("parentId") !== pageNode.parentId || m.get("type") !== "page") return;
    const p = m.get("position") as string;
    if (p > pageNode.position && (next === null || p < next)) next = p;
  });
  const copy: Node = { ...structuredClone(pageNode), id: opts.newPageId, name: opts.name ?? `${pageNode.name} (Kopie)`, position: between(pageNode.position, next) };
  head.transact(() => {
    const m = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(copy)) if (v !== undefined) m.set(k, v);
    hn.set(copy.id, m);
  }, origin);
  return { page, idMap, inverse: { kind: "delete-page", pageId: opts.newPageId } };
}

/**
 * Seite löschen: Seitenknoten aus dem Kopf entfernen. Das Seiten-Doc verwirft der Aufrufer (Server: Ablage behalten,
 * bis die Umkehrung verfallen ist). Die Umkehrung enthält den vollständigen Stand des Seiten-Docs.
 */
export function deletePage(head: Y.Doc, page: Y.Doc, origin: unknown = CROSS_PAGE_ORIGIN): { inverse: CrossPageOp } {
  const pageId = pageIdOf(page);
  const hn = nodesMap(head);
  const pm = pageId ? hn.get(pageId) : undefined;
  if (!pageId || !pm) throw new Error("Seite fehlt im Kopf");
  const rootId = head.getMap<unknown>("meta").get("rootId");
  let pages = 0;
  hn.forEach((m) => { if (m.get("type") === "page" && m.get("parentId") === rootId) pages++; });
  if (pages <= 1) throw new Error("Die letzte Seite lässt sich nicht löschen");
  const pageNode = readYNode(pm);
  const state = Y.encodeStateAsUpdate(page);
  head.transact(() => { hn.delete(pageId); head.getMap("pageStats").delete(pageId); }, origin);
  return { inverse: { kind: "restore-page", pageNode, state } };
}

/** Gelöschte Seite wiederherstellen (Umkehrung von deletePage): Seiten-Doc aus dem gespeicherten Stand */
export function restorePage(head: Y.Doc, op: Extract<CrossPageOp, { kind: "restore-page" }>, origin: unknown = CROSS_PAGE_ORIGIN): { page: Y.Doc; inverse: CrossPageOp } {
  const page = new Y.Doc();
  Y.applyUpdate(page, op.state, "load");
  const hn = nodesMap(head);
  head.transact(() => {
    const m = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(op.pageNode)) if (v !== undefined) m.set(k, v);
    hn.set(op.pageNode.id, m);
  }, origin);
  return { page, inverse: { kind: "delete-page", pageId: op.pageNode.id } };
}

/**
 * Umkehrbare Operation ausführen (Rückgängig/Wiederholen seitenübergreifender Vorgänge). `docOf` liefert vorhandene
 * Seiten-Docs; `adopt` übernimmt neu entstandene (wiederhergestellte) Seiten-Docs, `drop` gelöschte.
 */
export function applyCrossPageOp(op: CrossPageOp, ctx: { head: Y.Doc; docOf: (pageId: NodeId) => Y.Doc | undefined; adopt?: (pageId: NodeId, page: Y.Doc) => void; drop?: (pageId: NodeId) => void; origin?: unknown }): CrossPageOp {
  switch (op.kind) {
    case "move": {
      const src = ctx.docOf(op.from), dst = ctx.docOf(op.to);
      if (!src || !dst) throw new Error("Seite nicht geladen");
      // Zielelternknoten, die es nicht mehr gibt: oben auf die Seite
      const items = op.items.map((x) => (x.parentId === op.to || hasLiveNode(dst, x.parentId) ? x : { id: x.id }));
      return moveNodesToPage(src, dst, items, { origin: ctx.origin }).inverse;
    }
    case "delete-page": {
      const page = ctx.docOf(op.pageId);
      if (!page) throw new Error("Seite nicht geladen");
      const r = deletePage(ctx.head, page, ctx.origin);
      ctx.drop?.(op.pageId);
      return r.inverse;
    }
    case "restore-page": {
      const r = restorePage(ctx.head, op, ctx.origin);
      ctx.adopt?.(op.pageNode.id, r.page);
      return r.inverse;
    }
  }
}
