/**
 * Umfang seitenweiser Server-Änderungen (docs/19 Phase 4, Strang O1): Welche Knoten und Seiten ein Schreibvorgang
 * anfasst, damit `LiveDocs.changeScoped` nur Kopf und diese Seiten als Y.Docs lädt – statt der Gesamtsicht aus allen
 * Seiten. Wichtig ist Vollständigkeit: Eine Seite, in die geschrieben wird, die aber nicht geladen ist, legte die
 * Brücke als neues, leeres Seiten-Doc an. Deshalb zählen neben geänderten und gelöschten Knoten auch die (alten und
 * neuen) Eltern neuer bzw. verschobener Knoten – liegt der Elternknoten direkt unter einer Seite, die Seite selbst.
 */
import { instanceIndex, nodeRefs, type LibraryImport, type MoqliDocument, type Node, type NodeId } from "@moqli/model";

/** Knoten für `changeScoped` (Rückgabe von `plan` ohne `state`); Seiten-IDs darin lädt `changeScoped` als Seite */
export interface Scope { nodes: Set<NodeId> }

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Scope-Sammler über dem Stand vor der Änderung */
function collector(doc: MoqliDocument) {
  const s: Scope = { nodes: new Set() };
  /** bestehender Knoten (eine Seite steht für die Seite selbst; Dokumentwurzel → nichts, liegt im Kopf) */
  const node = (id: NodeId | null | undefined) => {
    if (!id) return;
    const n = doc.nodes[id];
    if (!n || n.type === "document") return;
    s.nodes.add(id);
  };
  /** Elternknoten eines neuen bzw. verschobenen Knotens: erster bestehender in der Kette (neue Knoten über `added`) */
  const parent = (id: NodeId | null | undefined, added: Map<NodeId, Node>) => {
    for (let cur = id, i = 0; cur && i < 10_000; i++) {
      if (doc.nodes[cur]) { node(cur); return; }
      cur = added.get(cur)?.parentId;
    }
  };
  return { s, node, parent };
}

/**
 * Umfang von `applyDocument(ydoc, current, target)` (Branches, Ableitungen): geänderte und gelöschte Knoten, Eltern
 * neuer Knoten und alte/neue Eltern verschobener Knoten. Tabellen und Pfade liegen im Kopf.
 */
export function documentScope(current: MoqliDocument, target: MoqliDocument): Scope {
  const { s, node, parent } = collector(current);
  const added = new Map<NodeId, Node>();
  for (const [id, n] of Object.entries(target.nodes)) if (!current.nodes[id]) added.set(id, n);
  for (const n of added.values()) parent(n.parentId, added);
  for (const [id, n] of Object.entries(target.nodes)) {
    const c = current.nodes[id];
    if (!c || c === n) continue;
    let changed = false;
    for (const k of new Set([...Object.keys(c), ...Object.keys(n)])) {
      if (!same((c as unknown as Record<string, unknown>)[k], (n as unknown as Record<string, unknown>)[k])) { changed = true; break; }
    }
    if (!changed) continue;
    node(id);
    if (c.parentId !== n.parentId) { node(c.parentId); parent(n.parentId, added); }
  }
  for (const id of Object.keys(current.nodes)) if (!target.nodes[id]) node(id);
  return s;
}

/**
 * Umfang einer Bibliotheksübernahme (`writeLibraryImport`): geschriebene und entfernte Knoten, Eltern neuer Knoten und
 * die Instanzen, die den ersetzten Komponenten folgen (wie `followChangedComponents`: auch Instanzen der Komponenten,
 * in denen eine betroffene Instanz steckt – transitiv).
 */
export function importScope(doc: MoqliDocument, r: LibraryImport): Scope {
  const { s, node, parent } = collector(doc);
  const added = new Map<NodeId, Node>();
  for (const n of r.nodes) if (!doc.nodes[n.id]) added.set(n.id, n);
  const incoming = new Map(r.nodes.map((n) => [n.id, n]));
  for (const n of r.nodes) {
    const old = doc.nodes[n.id];
    if (!old) { parent(n.parentId, added); continue; }
    node(n.id);
    if (old.parentId !== n.parentId) { node(old.parentId); parent(n.parentId, added); }
  }
  for (const id of r.remove) node(id);
  // Nachziehen: ersetzte Komponenten → ihre Instanzen → Komponenten, in denen diese stecken → deren Instanzen …
  const replaced = r.nodes.filter((n) => n.type === "component" && doc.nodes[n.id]).map((n) => n.id);
  if (!replaced.length) return withReferencedPages(doc, s, r.nodes);
  const index = instanceIndex(doc);
  for (const n of r.nodes) if (n.type === "instance" && n.component) { const l = index.get(n.component.componentId) ?? []; l.push(n.id); index.set(n.component.componentId, l); }
  const lookup = (id: NodeId) => incoming.get(id) ?? doc.nodes[id];
  const host = (id: NodeId): NodeId | undefined => {
    let p = lookup(id)?.parentId;
    for (let i = 0; p && i < 1000; i++) {
      const n = lookup(p);
      if (!n || n.type === "page" || n.type === "document") return undefined;
      if (n.type === "component") return n.id;
      p = n.parentId;
    }
    return undefined;
  };
  const done = new Set<NodeId>(), seen = new Set<NodeId>();
  let level = replaced;
  while (level.length) {
    const next: NodeId[] = [];
    for (const cid of level) {
      if (done.has(cid)) continue;
      done.add(cid);
      for (const iid of index.get(cid) ?? []) {
        if (seen.has(iid)) continue;
        seen.add(iid);
        if (doc.nodes[iid]) node(iid);
        const h = host(iid);
        if (h && !done.has(h)) next.push(h);
      }
    }
    level = next;
  }
  return withReferencedPages(doc, s, r.nodes);
}

/**
 * Seiten, auf die die Seiten des Umfangs (transitiv) verweisen, mit aufnehmen: Das Nachziehen von Instanzen löst deren
 * Komponenten samt verschachtelter Instanzen auf – auch Komponenten auf anderen Seiten (z. B. Kopien einer
 * vorgelagerten Bibliothek). Wie die Hülle einer Seite (`ComponentUsageIndex.referencedPages`), aus dem Dokument.
 */
export function withReferencedPages(doc: MoqliDocument, s: Scope, extra: Node[] = []): Scope {
  const pageOf = new Map<NodeId, NodeId | null>();
  const page = (id: NodeId): NodeId | null => {
    const chain: NodeId[] = [];
    let found: NodeId | null = null;
    for (let cur: NodeId | null | undefined = id, i = 0; cur && i < 10_000; i++) {
      const known = pageOf.get(cur);
      if (known !== undefined) { found = known; break; }
      const n: Node | undefined = doc.nodes[cur];
      if (!n || n.type === "document") break;
      chain.push(cur);
      if (n.type === "page") { found = cur; break; }
      cur = n.parentId;
    }
    for (const c of chain) pageOf.set(c, found);
    return found;
  };
  // Verweise je Seite (eine Runde über alle Knoten)
  const refs = new Map<NodeId, Set<NodeId>>();
  const note = (n: Node, pg: NodeId | null) => {
    if (!pg || (n.type !== "instance" && !n.componentProps && !n.component)) return;
    const l = nodeRefs(n);
    if (!l.length) return;
    let set = refs.get(pg);
    if (!set) refs.set(pg, (set = new Set()));
    for (const x of l) set.add(x);
  };
  for (const n of Object.values(doc.nodes)) note(n, page(n.id));
  const start = new Set<NodeId>();
  for (const id of s.nodes) { const pg = page(id); if (pg) start.add(pg); }
  // neue Knoten (z. B. neue Instanzen in übernommenen Komponenten) verweisen von ihrer Seite aus
  for (const n of extra) if (!doc.nodes[n.id]) { const pg = n.parentId ? page(n.parentId) : null; if (pg) { start.add(pg); note(n, pg); } }
  const seen = new Set<NodeId>();
  const queue = [...start];
  while (queue.length) {
    const pg = queue.pop()!;
    if (seen.has(pg)) continue;
    seen.add(pg);
    for (const r of refs.get(pg) ?? []) { const q = page(r); if (q && !seen.has(q)) queue.push(q); }
  }
  for (const pg of seen) s.nodes.add(pg);
  return s;
}
