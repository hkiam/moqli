/**
 * Bibliotheksübernahme direkt in die Seiten-Docs schreiben (docs/19 Phase 4, Strang O1).
 *
 * `changeScoped` schreibt über ein Arbeits-Doc mit Brücke: Kopf und alle betroffenen Seiten werden dafür ein zweites Mal
 * als Y.Doc aufgebaut. Bei einem Update mit Zehntausenden Kopien sind das alle Seiten mit Instanzen und die große
 * Bibliotheksseite – die Spitze verdoppelt sich (≈ 1 GB je 100k-Datei zusätzlich). Hier wird alles, was die Übernahme
 * schreibt, vorab auf den Objekten gerechnet (Übernahme, Nachziehen der Instanzen wie `writeLibraryImport`) und dann je
 * Seite direkt in deren Doc geschrieben, Tabellen in den Kopf. Gleiches Ergebnis wie `writeLibraryImport` über die
 * Brücke (Test `seiten-schreiben-o1.test.ts`).
 *
 * Nur für den Normalfall: Kopien und Instanzen liegen auf bestehenden Seiten und wechseln die Seite nicht. Sonst
 * (neue Bibliotheksseite, Verschieben über Seiten) liefert `planPagedImport` undefined und der Aufrufer schreibt wie
 * bisher über `changeScoped`.
 */
import {
  addPaths, buildChildIndex, collectPathIds, followChangedComponents, movedMap, nodesMap, pathsMap, setTableEntries, updateNodes,
  withLibraryImport, type LibraryImport, type MoqliDocument, type Node, type NodeId, type Y,
} from "@moqli/model";
import { writeImportedNode } from "./libraries.ts";

interface PageWrites {
  /** übernommene Knoten (neu oder ersetzt, `writeImportedNode`) */
  nodes: Node[];
  /** gelöschte Knoten samt Nachfahren */
  deletes: NodeId[];
  /** Nachziehen der Instanzen (nach dem Übernehmen) */
  follow: Record<NodeId, Partial<Node>>;
}

export interface PagedImportPlan {
  r: LibraryImport;
  /** Schreibvorgänge je Seite */
  pages: Map<NodeId, PageWrites>;
  /** Pfade des Stands danach (für fehlende Pfade je Seite) */
  paths: Record<string, string>;
}

/** Seite eines Knotens im Stand `doc` (null: Kopf) */
function pageResolver(doc: MoqliDocument) {
  const memo = new Map<NodeId, NodeId | null>();
  return (id: NodeId): NodeId | null => {
    const chain: NodeId[] = [];
    let found: NodeId | null = null;
    for (let cur: NodeId | null | undefined = id, i = 0; cur && i < 10_000; i++) {
      const known = memo.get(cur);
      if (known !== undefined) { found = known; break; }
      const n: Node | undefined = doc.nodes[cur];
      if (!n) break;
      chain.push(cur);
      if (n.type === "page") { found = cur === id ? null : cur; break; }
      if (n.type === "document") break;
      cur = n.parentId;
    }
    for (const c of chain) memo.set(c, c === id && doc.nodes[c]?.type === "page" ? null : found);
    return found;
  };
}

/**
 * Was die Übernahme `r` je Seite schreibt – oder undefined, wenn sie nicht direkt geht (neue Seiten, Knoten im Kopf,
 * Seitenwechsel). Das Nachziehen rechnet wie `writeLibraryImport` auf dem Stand nach der Übernahme.
 */
export function planPagedImport(doc: MoqliDocument, r: LibraryImport): PagedImportPlan | undefined {
  // Löschungen wie deleteNodes nach dem Schreiben: samt Nachfahren nach dem Stand vorher, außer Kindern, die die
  // Übernahme unter einen anderen Elternknoten legt
  const incoming = new Map(r.nodes.map((n) => [n.id, n]));
  const removed = new Set<NodeId>();
  if (r.remove.length) {
    const kids = buildChildIndex(doc);
    const walk = (id: NodeId) => {
      if (removed.has(id)) return;
      removed.add(id);
      for (const c of kids.get(id) ?? []) { const w = incoming.get(c.id); if (!w || w.parentId === id) walk(c.id); }
    };
    for (const id of r.remove) walk(id);
  }
  const after = withLibraryImport(doc, r);
  for (const id of removed) delete after.nodes[id];
  const before = pageResolver(doc), now = pageResolver(after);
  const pages = new Map<NodeId, PageWrites>();
  const at = (pg: NodeId) => { let w = pages.get(pg); if (!w) pages.set(pg, (w = { nodes: [], deletes: [], follow: {} })); return w; };
  for (const n of r.nodes) {
    if (removed.has(n.id)) {
      // geschrieben und gleich wieder gelöscht: nur auf einer bestehenden Seite
      const pg = before(n.id);
      if (!pg) return undefined;
      at(pg).nodes.push(n);
      continue;
    }
    const pg = now(n.id);
    if (!pg || !doc.nodes[pg]) return undefined;
    if (doc.nodes[n.id] && before(n.id) !== pg) return undefined;
    at(pg).nodes.push(n);
  }
  for (const id of removed) {
    if (!doc.nodes[id]) continue;
    const pg = before(id);
    if (!pg) return undefined;
    at(pg).deletes.push(id);
  }
  const replaced = r.nodes.filter((n) => n.type === "component" && doc.nodes[n.id] && !removed.has(n.id)).map((n) => n.id);
  if (replaced.length) {
    const follow = followChangedComponents(doc, after, replaced);
    for (const [id, patch] of Object.entries(follow)) {
      const pg = now(id);
      if (!pg) return undefined;
      at(pg).follow[id] = patch;
    }
  }
  return { r, pages, paths: after.paths };
}

/**
 * Plan schreiben: Tabellen in den Kopf, je Seite Knoten, Löschungen, Nachziehen und fehlende Pfade in das Seiten-Doc
 * (wie die Brücke: ein Pfad kommt in jedes Doc, dessen geschriebene Knoten ihn benutzen; neue Pfade, die keiner
 * benutzt, in den Kopf). `doc` ist der Stand vorher (wie bei `writeLibraryImport`).
 */
export function writePagedImport(t: { head: Y.Doc; page(pageId: NodeId): Y.Doc | undefined }, doc: MoqliDocument, plan: PagedImportPlan): void {
  const { r } = plan;
  const head = t.head;
  if (Object.keys(r.assets).length) setTableEntries(head, "assets", r.assets, "agent");
  if (Object.keys(r.collections).length) setTableEntries(head, "variableCollections", r.collections, "agent");
  if (Object.keys(r.variables).length) setTableEntries(head, "variables", r.variables, "agent");
  if (Object.keys(r.styles).length) setTableEntries(head, "styles", r.styles, "agent");
  const usedNew = new Set<string>();
  for (const [pg, w] of plan.pages) {
    const yd = t.page(pg);
    if (!yd) throw new Error(`Seiten-Doc ${pg} ist nicht geladen`);
    const moved = movedMap(yd), paths = pathsMap(yd);
    const need = new Set<string>();
    yd.transact(() => {
      for (const n of w.nodes) {
        if (moved.has(n.id)) moved.delete(n.id);
        writeImportedNode(yd, doc, n);
        collectPathIds(n, need);
      }
      for (const id of w.deletes) { if (nodesMap(yd).has(id)) nodesMap(yd).delete(id); if (moved.has(id)) moved.delete(id); }
      const follow = Object.fromEntries(Object.entries(w.follow).filter(([id]) => nodesMap(yd).has(id)));
      if (Object.keys(follow).length) updateNodes(yd, follow, "agent");
      for (const p of Object.values(w.follow)) collectPathIds(p, need);
      for (const pid of need) {
        if (r.paths[pid] !== undefined) usedNew.add(pid);
        const v = plan.paths[pid];
        if (v !== undefined && !paths.has(pid)) paths.set(pid, v);
      }
    }, "agent");
  }
  const rest = Object.fromEntries(Object.entries(r.paths).filter(([k]) => !usedNew.has(k)));
  if (Object.keys(rest).length) addPaths(head, rest, "agent");
}
