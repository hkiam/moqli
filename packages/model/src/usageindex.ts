/**
 * Index Komponente → Instanzen über alle Seiten (ADR 0006, docs/19a Abschnitt 5) und Nachziehen von Instanzen auf
 * anderen Seiten nach einer Komponentenänderung.
 *
 * Der Index kennt je Knoten Seite und Elternknoten sowie die Verweise (`nodeRefs`: Hauptkomponente, Swap-Ziele,
 * Eigenschaftswerte, Ersatz). Verschachtelte Nutzung (Instanz von A in Komponente B, Instanz von B auf Seite P) ergibt
 * sich beim Abfragen über die Elternkette zur umschließenden Komponente. Er wird je Seite aus Seiten-Doc-Updates
 * nachgeführt (`updateNodes`, `track`) und ist als JSON speicherbar – der Server braucht dafür keine Seite im Speicher.
 */
import * as Y from "yjs";
import { buildChildIndex, type MoqliDocument, type Node, type NodeId } from "./index.ts";
import { fromYDoc, upsertNodes } from "./crdt.ts";
import { followChangedComponents } from "./instancelayout.ts";
import { collectPathsAndImages, nodeRefs, pagePackage } from "./partial.ts";
import { movedMap, nodesMap, pathsMap, readPageNodes, readYNode } from "./pagedocs.ts";

/** Eintrag je Knoten: Seite, Elternknoten, Komponente ja/nein, Verweise (`nodeRefs`) */
export interface UsageEntry { page: NodeId; parent: NodeId | null; component: boolean; refs: string[] }
type Entry = UsageEntry;

export interface UsageSnapshot {
  nodes: Record<NodeId, Entry>;
}

const isComponentType = (t: unknown) => t === "component" || t === "component-set";

export class ComponentUsageIndex {
  private readonly entries = new Map<NodeId, Entry>();
  /** Verweis → (Knoten → Seite) */
  private readonly users = new Map<string, Map<NodeId, NodeId>>();
  private readonly byPage = new Map<NodeId, Set<NodeId>>();

  /** Index über Seiten-Docs (vollständig neu) */
  static fromPageDocs(pages: Map<NodeId, Y.Doc> | Iterable<[NodeId, Y.Doc]>): ComponentUsageIndex {
    const ix = new ComponentUsageIndex();
    for (const [id, d] of pages) ix.setPage(id, d);
    return ix;
  }

  /** Index über ein ganzes Dokument (Seiten sind die Kinder der Wurzel) */
  static fromDocument(doc: MoqliDocument): ComponentUsageIndex {
    const ix = new ComponentUsageIndex();
    const pageOf = new Map<NodeId, NodeId>();
    const find = (id: NodeId): NodeId | undefined => {
      const path: NodeId[] = [];
      let cur: NodeId | null | undefined = id;
      let page: NodeId | undefined;
      for (let i = 0; cur && i < 10_000; i++) {
        const known = pageOf.get(cur);
        if (known) { page = known; break; }
        const n: Node | undefined = doc.nodes[cur];
        if (!n) break;
        if (n.type === "page") { page = n.id; break; }
        path.push(cur);
        cur = n.parentId;
      }
      if (page) for (const p of path) pageOf.set(p, page);
      return page;
    };
    for (const n of Object.values(doc.nodes)) {
      if (n.type === "page" || n.type === "document") continue;
      const page = find(n.id);
      if (page) ix.put(n, page);
    }
    return ix;
  }

  private drop(id: NodeId) {
    const e = this.entries.get(id);
    if (!e) return;
    for (const r of e.refs) { const u = this.users.get(r); u?.delete(id); if (u && !u.size) this.users.delete(r); }
    this.byPage.get(e.page)?.delete(id);
    this.entries.delete(id);
  }

  private put(n: Node, page: NodeId) {
    this.drop(n.id);
    const refs = [...new Set(nodeRefs(n))];
    this.entries.set(n.id, { page, parent: n.parentId, component: isComponentType(n.type), refs });
    for (const r of refs) { let u = this.users.get(r); if (!u) this.users.set(r, (u = new Map())); u.set(n.id, page); }
    let s = this.byPage.get(page);
    if (!s) this.byPage.set(page, (s = new Set()));
    s.add(n.id);
  }

  /** Seite vollständig (neu) einlesen */
  setPage(pageId: NodeId, page: Y.Doc) {
    this.setPageNodes(pageId, Object.values(readPageNodes(page)));
  }

  /** Seite vollständig (neu) aus ihren sichtbaren Knoten einlesen – ohne Seiten-Doc (gleiches Ergebnis wie `setPage`) */
  setPageNodes(pageId: NodeId, nodes: Iterable<Node>) {
    this.removePage(pageId);
    for (const n of nodes) this.put(n, pageId);
  }

  /** Einträge der Knoten einer Seite (z. B. für ein Abbild der Seite, Strang T) – Verweise sortiert wie `snapshot` */
  pageEntries(pageId: NodeId): Record<NodeId, UsageEntry> {
    const out: Record<NodeId, UsageEntry> = {};
    for (const id of this.byPage.get(pageId) ?? []) { const e = this.entries.get(id)!; out[id] = { ...e, refs: [...e.refs].sort() }; }
    return out;
  }

  /** Alle Einträge in Abschnitten zu höchstens `size` Knoten (Speichern in Portionen, Server) */
  *entryChunks(size: number): Generator<Record<NodeId, UsageEntry>> {
    let out: Record<NodeId, UsageEntry> = {};
    let n = 0;
    for (const [id, e] of this.entries) {
      out[id] = { ...e, refs: [...e.refs] };
      if (++n >= size) { yield out; out = {}; n = 0; }
    }
    if (n) yield out;
  }

  /** Knoten, die der Index der Seite zuordnet */
  pageNodeIds(pageId: NodeId): NodeId[] { return [...(this.byPage.get(pageId) ?? [])]; }

  /** Alle Verweise der Knoten einer Seite – ohne die Seite zu lesen (Hülle, Strang T) */
  pageRefs(pageId: NodeId): Set<string> {
    const out = new Set<string>();
    for (const id of this.byPage.get(pageId) ?? []) for (const r of this.entries.get(id)!.refs) out.add(r);
    return out;
  }

  /**
   * Seite in Portionen neu einlesen (Server, Strang T): erst `dropNodes` mit den bisherigen Knoten, dann `putEntries` mit
   * den Einträgen aus einem Abbild – zusammen gleich `setPage`/`setPageNodes`, aber ohne die Seite zu lesen.
   */
  dropNodes(ids: Iterable<NodeId>) { for (const id of ids) this.drop(id); }

  putEntries(entries: Record<NodeId, UsageEntry>) {
    for (const [id, e] of Object.entries(entries)) {
      this.drop(id);
      const refs = [...e.refs];
      this.entries.set(id, { page: e.page, parent: e.parent, component: e.component, refs });
      for (const r of refs) { let u = this.users.get(r); if (!u) this.users.set(r, (u = new Map())); u.set(id, e.page); }
      let s = this.byPage.get(e.page);
      if (!s) this.byPage.set(e.page, (s = new Set()));
      s.add(id);
    }
  }

  /** Seite entfernen (gelöscht) */
  removePage(pageId: NodeId) {
    for (const id of [...(this.byPage.get(pageId) ?? [])]) this.drop(id);
    this.byPage.delete(pageId);
  }

  /** Geänderte Knoten einer Seite nachführen (IDs z. B. aus `collectNodeChanges`) */
  updateNodes(pageId: NodeId, page: Y.Doc, ids: Iterable<NodeId>) {
    const nodes = nodesMap(page), moved = movedMap(page);
    for (const id of ids) {
      const m = nodes.get(id);
      if (!m || moved.has(id)) { if (this.entries.get(id)?.page === pageId) this.drop(id); continue; }
      this.put(readYNode(m), pageId);
    }
  }

  /** Seiten-Doc beobachten und den Index laufend nachführen; liefert die Abmeldung */
  track(pageId: NodeId, page: Y.Doc): () => void {
    const nodes = nodesMap(page), moved = movedMap(page);
    const onNodes = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      const ids = new Set<NodeId>();
      for (const e of events) {
        if (e.target === nodes) for (const k of (e as Y.YMapEvent<unknown>).keysChanged) ids.add(k);
        else if (typeof e.path[0] === "string") ids.add(e.path[0]);
      }
      this.updateNodes(pageId, page, ids);
    };
    const onMoved = (e: { keysChanged: Set<string> }) => this.updateNodes(pageId, page, e.keysChanged);
    nodes.observeDeep(onNodes);
    moved.observe(onMoved);
    return () => { nodes.unobserveDeep(onNodes); moved.unobserve(onMoved); };
  }

  /** Seite eines Knotens laut Index */
  pageOf(id: NodeId): NodeId | undefined { return this.entries.get(id)?.page; }

  /**
   * Seiten, die eine Seite (transitiv über Verweise) zum Darstellen braucht, samt ihr selbst – dieselben Seiten, die
   * `pageClosure` liest, aber ohne eine Seite zu laden.
   */
  referencedPages(pageId: NodeId): Set<NodeId> {
    const seen = new Set<NodeId>();
    const queue = [pageId];
    while (queue.length) {
      const p = queue.pop()!;
      if (seen.has(p)) continue;
      seen.add(p);
      for (const id of this.byPage.get(p) ?? []) for (const r of this.entries.get(id)!.refs) {
        const rp = this.entries.get(r)?.page;
        if (rp && !seen.has(rp)) queue.push(rp);
      }
    }
    return seen;
  }

  /** Knoten, die direkt auf `ref` verweisen, je Seite */
  usersOf(ref: NodeId): Map<NodeId, NodeId[]> {
    const out = new Map<NodeId, NodeId[]>();
    for (const [id, page] of this.users.get(ref) ?? []) { const l = out.get(page); if (l) l.push(id); else out.set(page, [id]); }
    return out;
  }

  /** nächste umschließende Komponente (bzw. Set) eines Knotens, ohne den Knoten selbst */
  enclosingComponent(id: NodeId): NodeId | undefined {
    let cur = this.entries.get(id)?.parent ?? null;
    for (let i = 0; cur && i < 10_000; i++) {
      const e = this.entries.get(cur);
      if (!e) return undefined;
      if (e.component) return cur;
      cur = e.parent;
    }
    return undefined;
  }

  /**
   * Betroffene von einer Änderung an `componentIds`: direkte und verschachtelte Nutzer je Seite (Instanzen von
   * Komponenten, die eine geänderte Komponente enthalten, zählen mit) und die transitiv betroffenen Komponenten.
   */
  affectedBy(componentIds: Iterable<NodeId>): { pages: Map<NodeId, Set<NodeId>>; components: Set<NodeId> } {
    const pages = new Map<NodeId, Set<NodeId>>();
    const components = new Set<NodeId>();
    const queue = [...componentIds];
    while (queue.length) {
      const c = queue.pop()!;
      if (components.has(c)) continue;
      components.add(c);
      // Varianten: Set-Knoten gilt mit als geändert (Verweise auf das Set)
      const parent = this.entries.get(c)?.parent;
      if (parent && this.entries.get(parent)?.component) queue.push(parent);
      for (const [id, page] of this.users.get(c) ?? []) {
        let s = pages.get(page);
        if (!s) pages.set(page, (s = new Set()));
        s.add(id);
        const enc = this.enclosingComponent(id);
        if (enc) queue.push(enc);
      }
    }
    return { pages, components };
  }

  /** Seiten, auf denen eine der Komponenten (auch verschachtelt) benutzt wird */
  pagesAffectedBy(componentIds: Iterable<NodeId>): NodeId[] {
    return [...this.affectedBy(componentIds).pages.keys()].sort();
  }

  /** kanonischer Stand (Vergleich inkrementell == neu berechnet, Speichern) */
  snapshot(): UsageSnapshot {
    const nodes: Record<NodeId, Entry> = {};
    for (const id of [...this.entries.keys()].sort()) { const e = this.entries.get(id)!; nodes[id] = { ...e, refs: [...e.refs].sort() }; }
    return { nodes };
  }

  toJSON(): UsageSnapshot { return this.snapshot(); }

  static fromJSON(s: UsageSnapshot): ComponentUsageIndex {
    const ix = new ComponentUsageIndex();
    for (const [id, e] of Object.entries(s.nodes)) {
      ix.entries.set(id, { ...e, refs: [...e.refs] });
      for (const r of e.refs) { let u = ix.users.get(r); if (!u) ix.users.set(r, (u = new Map())); u.set(id, e.page); }
      let p = ix.byPage.get(e.page);
      if (!p) ix.byPage.set(e.page, (p = new Set()));
      p.add(id);
    }
    return ix;
  }
}

/**
 * Seiten lesen und zu Teil-Dokumenten zusammensetzen: Kopf + Seite + alle Seiten, auf deren Knoten sie (transitiv)
 * verweist (über den Index gefunden). Gelesene Seiten werden gemerkt.
 */
/** Inhalt einer Seite für Hülle und Nachziehen: sichtbare Knoten (wie `readPageNodes`) und Pfade des Seiten-Docs */
export interface PageContent { nodes: Record<NodeId, Node>; paths: Record<string, string> }

const readPageContent = (load: (pageId: NodeId) => Y.Doc | undefined) => (p: NodeId): PageContent | undefined => {
  const d = load(p);
  return d ? { nodes: readPageNodes(d), paths: pathsMap(d).toJSON() as Record<string, string> } : undefined;
};

function pageLoader(headDoc: MoqliDocument, index: ComponentUsageIndex, readPage: (pageId: NodeId) => PageContent | undefined) {
  const cache = new Map<NodeId, PageContent>();
  const read = (p: NodeId) => {
    let c = cache.get(p);
    if (!c) { c = readPage(p) ?? { nodes: {}, paths: {} }; cache.set(p, c); }
    return c;
  };
  return {
    nodesOf: (p: NodeId) => read(p).nodes,
    assemble(page: NodeId, more: NodeId[] = []): MoqliDocument {
      const nodes: Record<NodeId, Node> = { ...headDoc.nodes };
      const paths: Record<string, string> = { ...headDoc.paths };
      const loaded = new Set<NodeId>();
      const queue = [page, ...more];
      while (queue.length) {
        const p = queue.pop()!;
        if (loaded.has(p)) continue;
        loaded.add(p);
        const c = read(p);
        Object.assign(nodes, c.nodes);
        for (const [k, v] of Object.entries(c.paths)) if (paths[k] === undefined) paths[k] = v;
        for (const n of Object.values(c.nodes)) for (const r of nodeRefs(n)) {
          const rp = index.pageOf(r);
          if (rp && !loaded.has(rp)) queue.push(rp);
        }
      }
      return { ...headDoc, nodes, paths };
    },
  };
}

/**
 * Abhängigkeitshülle einer Seite aus Seiten-Docs (Server → Browser, `setClosure`): Knoten anderer Seiten, die zum
 * Darstellen der Seite nötig sind (wie `pagePackage`, ohne die Seite selbst und ohne Kopfknoten), samt benutzter Pfade.
 */
export function pageClosure(input: { head: Y.Doc; index: ComponentUsageIndex; load: (pageId: NodeId) => Y.Doc | undefined; pageId: NodeId; extraRoots?: NodeId[] }): { nodes: Node[]; paths: Record<string, string> } {
  return pageClosureOf({ headDoc: fromYDoc(input.head), index: input.index, read: readPageContent(input.load), pageId: input.pageId, ...(input.extraRoots ? { extraRoots: input.extraRoots } : {}) });
}

/**
 * Hülle wie `pageClosure`, aber aus Seiteninhalten statt Seiten-Docs (Server: gleich beim Aufteilen, ohne die Seiten-Docs
 * erneut zu laden). `read` liefert, was `readPageNodes`/`pathsMap` am Seiten-Doc lesen würden.
 */
export function pageClosureOf(input: { headDoc: MoqliDocument; index: ComponentUsageIndex; read: (pageId: NodeId) => PageContent | undefined; pageId: NodeId; extraRoots?: NodeId[]; ownPaths?: boolean }): { nodes: Node[]; paths: Record<string, string> } {
  const headDoc = input.headDoc;
  const loader = pageLoader(headDoc, input.index, input.read);
  // zusätzliche Teilbäume (Strang F: Komponenten anderer Seiten zum Einfügen) samt ihrer Seiten und deren Verweisen
  const extra = input.extraRoots ?? [];
  const doc = loader.assemble(input.pageId, extra.map((id) => input.index.pageOf(id)).filter((p): p is NodeId => !!p));
  const pkg = pagePackage(doc, buildChildIndex(doc), [input.pageId], extra);
  const own = loader.nodesOf(input.pageId);
  const nodes = Object.values(pkg.nodes).filter((n) => !own[n.id] && !headDoc.nodes[n.id]);
  return { nodes, paths: input.ownPaths === false ? hullPaths(nodes, headDoc, pkg.paths) : pkg.paths };
}

/**
 * Pfade einer Hülle ohne die der eigenen Seite (wie der Server sie seit Strang T liefert): die, die Hüllenknoten,
 * Wurzel, Seitenknoten und Stile benutzen. Die eigenen Pfade stehen im Seiten-Doc. `headDoc` darf auch das ganze
 * Dokument sein.
 */
export function hullPaths(nodes: Iterable<Node>, headDoc: MoqliDocument, paths: Record<string, string>): Record<string, string> {
  const used = new Set<string>(), images = new Set<string>();
  for (const n of nodes) collectPathsAndImages(n, used, images);
  // wie `pagePackage`: Wurzel und ihre direkten Kinder (Seiten) flach
  for (const n of Object.values(headDoc.nodes)) if (n.id === headDoc.rootId || n.parentId === headDoc.rootId) collectPathsAndImages(n, used, images);
  for (const st of Object.values(headDoc.styles ?? {})) collectPathsAndImages(st, used, images);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(paths)) if (used.has(k)) out[k] = v;
  return out;
}

export interface FollowAcrossPagesInput {
  head: Y.Doc;
  index: ComponentUsageIndex;
  /** Seiten-Doc laden (Server: aus dem Speicher oder der Ablage) */
  load: (pageId: NodeId) => Y.Doc | undefined;
  /** geänderte Hauptkomponenten → ihr Wurzelknoten VOR der Änderung (nachher = Stand im Seiten-Doc) */
  changed: Record<NodeId, Node>;
  /** Seiten, die ausgelassen werden (z. B. die Seite der Änderung – dort zieht der Editor selbst nach) */
  skip?: Iterable<NodeId>;
  /** Sicherung gegen unendliche Wellen (zyklische Komponenten) */
  maxWaves?: number;
}

/**
 * Instanz-Aktualisierungen je Seite nach Komponentenänderungen (wie `followChangedComponents` im Editor, aber über
 * Seiten-Docs): Je betroffener Seite wird ein Teil-Dokument aus Kopf, Seite und den Seiten ihrer Hülle zusammengesetzt
 * und `followChangedComponents` gerechnet. Ändern sich dabei Knoten in einer Komponente (verschachtelte Instanz), folgen
 * deren Instanzen in der nächsten Welle. Die Docs bleiben unverändert – anwenden mit `applyNodePatches`.
 */
export function followComponentsAcrossPages(input: FollowAcrossPagesInput): { patches: Map<NodeId, Record<NodeId, Partial<Node>>>; components: NodeId[] } {
  const { index, load } = input;
  const skip = new Set(input.skip ?? []);
  const loader = pageLoader(fromYDoc(input.head), index, readPageContent(load));
  const nodesOfPage = loader.nodesOf;
  const overlay = new Map<NodeId, Node>(); // bereits nachgezogene Knoten (alle Seiten)
  /** Kopf + Seite + Seiten der Hülle, mit bisherigen Nachzügen */
  const assemble = (page: NodeId): MoqliDocument => {
    const d = loader.assemble(page);
    for (const [id, n] of overlay) if (d.nodes[id]) d.nodes[id] = n;
    return d;
  };
  const patches = new Map<NodeId, Record<NodeId, Partial<Node>>>();
  const done = new Set<NodeId>();
  let wave = new Map(Object.entries(input.changed));
  for (let w = 0; wave.size && w < (input.maxWaves ?? 16); w++) {
    const next = new Map<NodeId, Node>();
    const byPage = new Map<NodeId, Set<NodeId>>();
    for (const c of wave.keys()) {
      done.add(c);
      for (const [p] of index.usersOf(c)) { const s = byPage.get(p) ?? new Set(); s.add(c); byPage.set(p, s); }
    }
    for (const [page, comps] of byPage) {
      const after = assemble(page);
      const before = { ...after, nodes: { ...after.nodes } };
      for (const c of comps) before.nodes[c] = wave.get(c)!;
      const out = followChangedComponents(before, after, comps);
      const own = nodesOfPage(page);
      for (const [id, patch] of Object.entries(out)) {
        if (!own[id]) continue; // Instanzen anderer Seiten rechnet deren eigene Runde
        const prev = overlay.get(id) ?? own[id]!;
        overlay.set(id, { ...prev, ...patch });
        if (!skip.has(page)) { const pp = patches.get(page) ?? {}; pp[id] = { ...pp[id], ...patch }; patches.set(page, pp); }
        const enc = index.enclosingComponent(id);
        if (enc && !done.has(enc) && !wave.has(enc) && !next.has(enc)) next.set(enc, after.nodes[enc] ?? own[enc]!);
      }
    }
    wave = next;
  }
  return { patches, components: [...done] };
}

/** Nachzüge auf ein Seiten-Doc anwenden (fehlende oder verschobene Knoten werden übergangen) */
export function applyNodePatches(page: Y.Doc, patches: Record<NodeId, Partial<Node>>, origin: unknown = "follow") {
  const nodes = nodesMap(page), moved = movedMap(page);
  const list: Node[] = [];
  for (const [id, p] of Object.entries(patches)) {
    const m = nodes.get(id);
    if (!m || moved.has(id)) continue;
    const n = { ...readYNode(m), ...p };
    for (const [k, v] of Object.entries(p)) if (v === undefined) delete (n as unknown as Record<string, unknown>)[k];
    list.push(n);
  }
  if (list.length) upsertNodes(page, list, origin);
}
