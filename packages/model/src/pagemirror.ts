/**
 * Teilspiegel über Kopf-Y.Doc + beliebige geladene Seiten-Y.Docs (ADR 0006, docs/19a Abschnitt 3): hält ein
 * unveränderliches `PartialDocument` synchron, wie `DocMirror` für das Datei-Y.Doc.
 *
 * - Knoten aus Kopf und geladenen Seiten sind „lebendig“ (bearbeitbar, `docFor(id)` nennt das Y.Doc zum Schreiben).
 * - Die Abhängigkeitshülle anderer Seiten (Hauptkomponenten, Swap-Ziele …) kommt als Paket vom Server
 *   (`setClosure`, Teil-Updates mit `applyClosureDelta`) und wird schreibgeschützt eingemischt (`isReadOnly`).
 *   Lebendige Knoten haben Vorrang; wird eine Seite entladen, greift für ihre Knoten wieder die Hülle.
 * - Verschobene Knoten (Grabsteine, siehe crosspage.ts) werden ausgeblendet.
 *
 * Aktualisierung ohne Kopie je Transaktion: Änderungen werden als schmutzige IDs gesammelt; `flush()` baut daraus
 * EINEN neuen Stand (Kopie der Knotentabelle des Teilspiegels – O(geladene Knoten), nicht O(Datei)). Im Modus
 * „transaction“ (Standard, wie DocMirror) nach jeder Transaktion, im Modus „manual“ ruft der Aufrufer `flush()` z. B.
 * je Animationsbild – dann kosten beliebig viele Transaktionen (Fernänderungen in Serie) zusammen eine Kopie.
 */
import * as Y from "yjs";
import type { Node, NodeId } from "./index.ts";
import type { PartialDocument } from "./partial.ts";
import { fromYDoc } from "./crdt.ts";
import { recordLineage } from "./lineage.ts";
import { HEAD_TABLES, metaMap, movedMap, nodesMap, pageStatsMap, pathsMap, readYNode, repairPageCycles, type HeadTable } from "./pagedocs.ts";

type Listener = (doc: PartialDocument, changed: Set<NodeId>, origin: unknown) => void;
const HEAD = "\u0000head";

export interface ClosurePackage {
  nodes: Record<NodeId, Node> | Node[];
  paths?: Record<string, string>;
}

interface Attached { ydoc: Y.Doc; off: () => void }

export class PageDocMirror {
  doc: PartialDocument;
  private readonly pages = new Map<NodeId, Attached>();
  private readonly owner = new Map<NodeId, string>();
  private closure = new Map<NodeId, Node>();
  private closurePaths: Record<string, string> = {};
  private readonly dirtyNodes = new Set<NodeId>();
  private readonly dirtyPaths = new Set<string>();
  private readonly dirtyTables = new Map<HeadTable, Set<string>>();
  private dirtyMeta = false;
  private dirtyInfo = false;
  private pendingOrigin: unknown = undefined;
  private readonly listeners = new Set<Listener>();
  private readonly headOff: () => void;
  /** Zahl der Veröffentlichungen (für Messungen und Tests) */
  flushes = 0;

  constructor(readonly head: Y.Doc, private readonly opts: { flush?: "transaction" | "manual" } = {}) {
    const d = fromYDoc(head);
    nodesMap(head).forEach((_m, id) => this.owner.set(id, HEAD));
    this.doc = { ...d, partial: { pages: [], nodeCounts: this.nodeCounts() } };
    this.headOff = this.attach(head, HEAD);
  }

  // ---------- Quellen ----------

  /** Seiten-Doc einbinden (Seite geladen); ihre Knoten verdrängen gleichnamige Hüllenknoten */
  addPage(pageId: NodeId, ydoc: Y.Doc) {
    if (this.pages.has(pageId)) this.removePage(pageId);
    const moved = movedMap(ydoc);
    nodesMap(ydoc).forEach((_m, id) => { if (!moved.has(id)) { this.owner.set(id, pageId); this.dirtyNodes.add(id); } });
    pathsMap(ydoc).forEach((_v, k) => this.dirtyPaths.add(k));
    this.pages.set(pageId, { ydoc, off: this.attach(ydoc, pageId) });
    this.dirtyInfo = true;
    this.auto("load");
  }

  /** Seite entladen (Speicher freigeben); für ihre Knoten gilt danach wieder die Hülle, sofern vorhanden */
  removePage(pageId: NodeId) {
    const a = this.pages.get(pageId);
    if (!a) return;
    a.off();
    this.pages.delete(pageId);
    for (const [id, o] of this.owner) if (o === pageId) this.dirtyNodes.add(id);
    pathsMap(a.ydoc).forEach((_v, k) => this.dirtyPaths.add(k));
    this.dirtyInfo = true;
    this.auto("unload");
  }

  /** Hülle vollständig ersetzen (Paket vom Server; enthaltene lebendige Knoten werden ignoriert) */
  setClosure(pkg: ClosurePackage) {
    for (const id of this.closure.keys()) this.dirtyNodes.add(id);
    for (const k of Object.keys(this.closurePaths)) this.dirtyPaths.add(k);
    const list = Array.isArray(pkg.nodes) ? pkg.nodes : Object.values(pkg.nodes);
    this.closure = new Map(list.map((n) => [n.id, n]));
    for (const id of this.closure.keys()) this.dirtyNodes.add(id);
    this.closurePaths = { ...pkg.paths };
    for (const k of Object.keys(this.closurePaths)) this.dirtyPaths.add(k);
    this.auto("closure");
  }

  /** Teil-Update der Hülle (z. B. Hauptkomponente auf einer anderen Seite geändert) */
  applyClosureDelta(delta: { upsert?: Node[]; remove?: NodeId[]; paths?: Record<string, string> }) {
    for (const n of delta.upsert ?? []) { this.closure.set(n.id, n); this.dirtyNodes.add(n.id); }
    for (const id of delta.remove ?? []) if (this.closure.delete(id)) this.dirtyNodes.add(id);
    for (const [k, v] of Object.entries(delta.paths ?? {})) { this.closurePaths[k] = v; this.dirtyPaths.add(k); }
    this.auto("closure");
  }

  /** geladene Seiten */
  get loadedPages(): NodeId[] { return [...this.pages.keys()]; }

  /** Knoten stammt aus der Hülle (nicht bearbeitbar)? */
  isReadOnly(id: NodeId): boolean { return !this.owner.has(id) && this.closure.has(id); }

  /** Y.Doc, in das Änderungen am Knoten geschrieben werden (Kopf oder Seite); undefined bei Hüllen- oder fehlenden Knoten */
  docFor(id: NodeId): Y.Doc | undefined {
    const o = this.owner.get(id);
    return o === HEAD ? this.head : o ? this.pages.get(o)?.ydoc : undefined;
  }

  /** Seite eines lebendigen Knotens (undefined für Kopfknoten und Hülle) */
  pageOf(id: NodeId): NodeId | undefined {
    const o = this.owner.get(id);
    return o && o !== HEAD ? o : undefined;
  }

  // ---------- Beobachten ----------

  private attach(ydoc: Y.Doc, key: string): () => void {
    const nodes = nodesMap(ydoc);
    const isHead = key === HEAD;
    let trChanged: Set<NodeId> | undefined;
    const mark = (id: NodeId) => { this.dirtyNodes.add(id); (trChanged ??= new Set()).add(id); };
    const onNodes = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      for (const e of events) {
        if (e.target === nodes) for (const k of (e as Y.YMapEvent<unknown>).keysChanged) mark(k);
        else { const id = e.path[0]; if (typeof id === "string") mark(id); }
      }
    };
    const onMoved = (e: { keysChanged: Set<string> }) => { for (const k of e.keysChanged) mark(k); };
    const onPaths = (e: { keysChanged: Set<string> }) => { for (const k of e.keysChanged) this.dirtyPaths.add(k); };
    const onTable = (t: HeadTable) => (e: { keysChanged: Set<string> }) => {
      const s = this.dirtyTables.get(t) ?? new Set<string>();
      for (const k of e.keysChanged) s.add(k);
      this.dirtyTables.set(t, s);
    };
    const onMeta = () => { this.dirtyMeta = true; };
    const onStats = () => { this.dirtyInfo = true; };
    const onAfter = (tr: Y.Transaction) => {
      const changed = trChanged;
      trChanged = undefined;
      // Zyklen nach fremden Änderungen sofort reparieren (die Reparatur-Transaktion veröffentlicht dann)
      if (!isHead && changed && !tr.local && repairPageCycles(ydoc, changed)) return;
      this.pendingOrigin = tr.origin;
      if ((this.opts.flush ?? "transaction") === "transaction") this.flush();
    };
    nodes.observeDeep(onNodes);
    ydoc.on("afterTransaction", onAfter);
    const offs: (() => void)[] = [() => nodes.unobserveDeep(onNodes), () => ydoc.off("afterTransaction", onAfter)];
    if (isHead) {
      const handlers = HEAD_TABLES.filter((t) => t !== "paths").map((t) => [ydoc.getMap(t), onTable(t)] as const);
      for (const [m, h] of handlers) m.observe(h);
      metaMap(ydoc).observe(onMeta);
      pageStatsMap(ydoc).observe(onStats);
      offs.push(() => { for (const [m, h] of handlers) m.unobserve(h); metaMap(ydoc).unobserve(onMeta); pageStatsMap(ydoc).unobserve(onStats); });
    } else {
      movedMap(ydoc).observe(onMoved);
      offs.push(() => movedMap(ydoc).unobserve(onMoved));
    }
    pathsMap(ydoc).observe(onPaths);
    offs.push(() => pathsMap(ydoc).unobserve(onPaths));
    return () => { for (const o of offs) o(); };
  }

  private auto(origin: unknown) {
    this.pendingOrigin = origin;
    if ((this.opts.flush ?? "transaction") === "transaction") this.flush();
  }

  // ---------- Auflösen ----------

  private live(src: string, id: NodeId): Y.Map<unknown> | undefined {
    if (src === HEAD) return nodesMap(this.head).get(id);
    const a = this.pages.get(src);
    if (!a || movedMap(a.ydoc).has(id)) return undefined;
    return nodesMap(a.ydoc).get(id);
  }

  private compute(id: NodeId): Node | undefined {
    const cur = this.owner.get(id);
    if (cur) { const m = this.live(cur, id); if (m) return readYNode(m); }
    for (const src of [HEAD, ...this.pages.keys()]) {
      if (src === cur) continue;
      const m = this.live(src, id);
      if (m) { this.owner.set(id, src); return readYNode(m); }
    }
    this.owner.delete(id);
    return this.closure.get(id);
  }

  private pathValue(k: string): string | undefined {
    const h = pathsMap(this.head).get(k);
    if (h !== undefined) return h;
    for (const a of this.pages.values()) { const v = pathsMap(a.ydoc).get(k); if (v !== undefined) return v; }
    return this.closurePaths[k];
  }

  private nodeCounts(): Record<NodeId, number> {
    const out: Record<NodeId, number> = {};
    pageStatsMap(this.head).forEach((v, k) => { out[k] = v.nodes; });
    return out;
  }

  /** Gesammelte Änderungen als neuen Stand veröffentlichen (eine Kopie der Knotentabelle) */
  flush() {
    if (!this.dirtyNodes.size && !this.dirtyPaths.size && !this.dirtyTables.size && !this.dirtyMeta && !this.dirtyInfo) return;
    const prev = this.doc;
    let next: PartialDocument = prev;
    const changed = new Set<NodeId>();
    if (this.dirtyNodes.size) {
      const nodes = { ...prev.nodes };
      for (const id of this.dirtyNodes) {
        const v = this.compute(id);
        if (v) nodes[id] = v; else if (id in nodes) delete nodes[id]; else continue;
        changed.add(id);
      }
      next = { ...next, nodes };
    }
    if (this.dirtyPaths.size) {
      const paths = { ...prev.paths };
      for (const k of this.dirtyPaths) { const v = this.pathValue(k); if (v === undefined) delete paths[k]; else paths[k] = v; }
      next = { ...next, paths };
    }
    for (const [t, keys] of this.dirtyTables) {
      const map = this.head.getMap<unknown>(t);
      const table = { ...(prev[t] as Record<string, unknown> | undefined) };
      for (const k of keys) { const v = map.get(k); if (v === undefined) delete table[k]; else table[k] = v; }
      next = { ...next, [t]: table };
    }
    if (this.dirtyMeta) {
      const m = metaMap(this.head);
      next = { ...next, name: (m.get("name") as string | undefined) ?? "", modelVersion: (m.get("modelVersion") as number | undefined) ?? 0, rootId: (m.get("rootId") as string | undefined) ?? "" };
      const cp = m.get("colorProfile") as PartialDocument["colorProfile"];
      if (cp && cp !== "srgb") next.colorProfile = cp; else delete next.colorProfile;
      const src = m.get("source") as PartialDocument["source"];
      if (src) next.source = src; else delete next.source;
    }
    if (this.dirtyInfo) next = { ...next, partial: { pages: [...this.pages.keys()], nodeCounts: this.nodeCounts() } };
    this.dirtyNodes.clear(); this.dirtyPaths.clear(); this.dirtyTables.clear(); this.dirtyMeta = false; this.dirtyInfo = false;
    if (next === prev) return;
    recordLineage(next, prev, changed);
    this.doc = next;
    this.flushes++;
    const origin = this.pendingOrigin;
    this.pendingOrigin = undefined;
    for (const l of this.listeners) l(next, changed, origin);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  destroy() {
    this.headOff();
    for (const a of this.pages.values()) a.off();
    this.pages.clear();
    this.listeners.clear();
  }
}
