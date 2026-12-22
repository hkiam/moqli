/**
 * Lesen aus einem Live-Dokument (Y.Doc) ohne Vollumwandlung (docs/19, Phase 4). `fromYDoc` legt für jeden Knoten ein
 * neues Objekt an; bei Dateien mit 100.000 Knoten hält jede solche Kopie viele Megabyte. Die Werte der Felder teilen
 * sich alle Kopien mit dem Y.Doc (JSON-Werte werden nicht kopiert) – sie dürfen deshalb nie verändert werden.
 *
 *   eachNodeOfYDoc      Knoten nacheinander einzeln (je Knoten ein kurzlebiges Objekt)
 *   skeletonOfYDoc      Gerüst mit wenigen Feldern je Knoten (Struktur, Bibliotheksbezug …)
 *   lazyDocumentOfYDoc  Dokument, dessen Knoten erst beim Zugriff umgewandelt werden (gezielte Zugriffe)
 *   childIndexOfYDoc    Kinderindex dazu, ebenfalls erst beim Zugriff
 *   instanceIndexOfYDoc Instanzen je Komponente
 *   refreshFromYDoc     ein Dokument nach gezielten Schreibvorgängen nachführen (nur die betroffenen Knoten)
 */
import type * as Y from "yjs";
import type { MoqliDocument, Node, NodeId } from "./index.ts";
import { readYNode, tablesOfYDoc, YDOC_TABLES, type YDocTable } from "./crdt.ts";
import { nodeField } from "./compactnodes.ts";

const nodesOf = (yd: Y.Doc) => yd.getMap<Y.Map<unknown>>("nodes");

function head(yd: Y.Doc) {
  const meta = yd.getMap<unknown>("meta");
  const source = meta.get("source") as MoqliDocument["source"] | undefined;
  const colorProfile = meta.get("colorProfile") as MoqliDocument["colorProfile"] | undefined;
  return {
    modelVersion: (meta.get("modelVersion") as number | undefined) ?? 0,
    name: (meta.get("name") as string | undefined) ?? "",
    rootId: (meta.get("rootId") as string | undefined) ?? "",
    ...(source ? { source } : {}),
    ...(colorProfile && colorProfile !== "srgb" ? { colorProfile } : {}),
  };
}

/** Alle Knoten nacheinander, jeder als eigenes kurzlebiges Objekt (wie in fromYDoc, aber nie alle zugleich) */
export function eachNodeOfYDoc(yd: Y.Doc, fn: (n: Node) => void) {
  nodesOf(yd).forEach((m) => fn(readYNode(m)));
}

/** Ein Knoten wie in fromYDoc (undefined, wenn es ihn nicht gibt) */
export function nodeOfYDoc(yd: Y.Doc, id: NodeId): Node | undefined {
  const m = nodesOf(yd).get(id);
  return m ? readYNode(m) : undefined;
}

/**
 * Gerüst des Dokuments: Knoten nur mit `id` und den genannten Feldern, dazu die genannten Tabellen (übrige leer).
 * Für Abfragen, die nur Struktur und wenige Felder brauchen; ein Bruchteil des Speichers einer Vollumwandlung.
 */
export function skeletonOfYDoc(yd: Y.Doc, fields: readonly (keyof Node)[], tables: readonly YDocTable[] = []): MoqliDocument {
  const nodes: Record<NodeId, Node> = {};
  nodesOf(yd).forEach((m, id) => {
    const n: Record<string, unknown> = { id };
    for (const f of fields) { const v = m.get(f); if (v !== undefined) n[f] = v; }
    nodes[id] = n as unknown as Node;
  });
  return { ...head(yd), nodes, paths: {}, assets: {}, variables: {}, variableCollections: {}, ...tablesOfYDoc(yd, tables) } as MoqliDocument;
}

/**
 * Dokument, dessen Knoten erst beim Zugriff (`doc.nodes[id]`) umgewandelt und dann gemerkt werden. Für Vorgänge, die
 * gezielt wenige Knoten lesen (Instanzen neu legen); wer über alle Knoten läuft, wandelt damit doch alles um.
 * Stand ist das Y.Doc beim jeweiligen ersten Zugriff – nach Schreibvorgängen eine neue Ansicht anlegen.
 */
export function lazyDocumentOfYDoc(yd: Y.Doc): MoqliDocument {
  const ynodes = nodesOf(yd);
  const cache = new Map<NodeId, Node>();
  const get = (id: string): Node | undefined => {
    let n = cache.get(id);
    if (!n) {
      const m = ynodes.get(id);
      if (!m) return undefined;
      cache.set(id, (n = readYNode(m)));
    }
    return n;
  };
  const nodes = new Proxy({} as Record<NodeId, Node>, {
    get: (_t, k) => (typeof k === "string" ? get(k) : undefined),
    has: (_t, k) => typeof k === "string" && ynodes.has(k),
    ownKeys: () => [...ynodes.keys()],
    getOwnPropertyDescriptor: (_t, k) => (typeof k === "string" && ynodes.has(k) ? { value: get(k), enumerable: true, configurable: true, writable: false } : undefined),
    set: () => false,
    deleteProperty: () => false,
  });
  return { ...head(yd), nodes, ...(tablesOfYDoc(yd, YDOC_TABLES) as Pick<MoqliDocument, YDocTable>) };
}

/**
 * Kinderindex eines Y.Doc wie buildChildIndex (gleiche Reihenfolge), aber die Knoten einer Liste werden erst
 * beim Abruf aus `doc` (meist lazyDocumentOfYDoc) geholt. Gelesen werden beim ersten Abruf nur Eltern und Position.
 */
export function childIndexOfYDoc(yd: Y.Doc, doc: MoqliDocument): Map<NodeId, Node[]> {
  return new LazyChildIndex(yd, doc);
}

class LazyChildIndex extends Map<NodeId, Node[]> {
  private ids: Map<NodeId, NodeId[]> | undefined;
  constructor(private readonly yd: Y.Doc, private readonly doc: MoqliDocument) { super(); }
  private scan(): Map<NodeId, NodeId[]> {
    if (this.ids) return this.ids;
    const lists = new Map<NodeId, { id: NodeId; position: string }[]>();
    nodesOf(this.yd).forEach((m, id) => {
      const parent = m.get("parentId") as NodeId | null | undefined;
      if (parent === null || parent === undefined) return;
      let l = lists.get(parent);
      if (!l) lists.set(parent, (l = []));
      l.push({ id, position: m.get("position") as string });
    });
    this.ids = new Map();
    for (const [p, l] of lists) {
      l.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
      this.ids.set(p, l.map((x) => x.id));
    }
    return this.ids;
  }
  override get(id: NodeId): Node[] | undefined {
    if (super.has(id)) return super.get(id);
    const l = this.scan().get(id);
    if (!l) return undefined;
    const out = l.map((x) => this.doc.nodes[x]!).filter(Boolean);
    super.set(id, out);
    return out;
  }
  override has(id: NodeId): boolean { return this.scan().has(id); }
  /** Für Durchläufe über alle Einträge: alle Listen anlegen */
  private fill() { for (const id of this.scan().keys()) this.get(id); }
  override get size() { return this.scan().size; }
  override keys() { this.fill(); return super.keys(); }
  override values() { this.fill(); return super.values(); }
  override entries() { this.fill(); return super.entries(); }
  override [Symbol.iterator]() { this.fill(); return super[Symbol.iterator](); }
  override forEach(fn: (value: Node[], key: NodeId, map: Map<NodeId, Node[]>) => void, thisArg?: unknown) { this.fill(); super.forEach(fn, thisArg); }
}

/** Instanzen je Komponente (IDs, Reihenfolge wie im Y.Doc) – liest nur Typ und Komponentenbezug */
export function instanceIndexOfYDoc(yd: Y.Doc): Map<NodeId, NodeId[]> {
  const out = new Map<NodeId, NodeId[]>();
  nodesOf(yd).forEach((m, id) => {
    if (m.get("type") !== "instance") return;
    const cid = (nodeField(m, "component") as { componentId?: NodeId } | undefined)?.componentId;
    if (!cid) return;
    let l = out.get(cid);
    if (!l) out.set(cid, (l = []));
    l.push(id);
  });
  return out;
}

/**
 * Dokument nach gezielten Schreibvorgängen ins Y.Doc nachführen: nur die genannten Knoten (geändert, neu oder
 * gelöscht) und Tabellen neu lesen. Ergebnis wie fromYDoc, kostet aber nur eine flache Kopie der Knotentabelle.
 */
export function refreshFromYDoc(yd: Y.Doc, doc: MoqliDocument, nodeIds: Iterable<NodeId>, tables: readonly YDocTable[] = []): MoqliDocument {
  const ynodes = nodesOf(yd);
  let nodes = doc.nodes;
  let copied = false;
  for (const id of nodeIds) {
    if (!copied) { nodes = { ...doc.nodes }; copied = true; }
    const m = ynodes.get(id);
    if (m) nodes[id] = readYNode(m); else delete nodes[id];
  }
  const out: MoqliDocument = { ...doc, nodes };
  if (tables.length) {
    const fresh = tablesOfYDoc(yd, tables) as Record<string, unknown>;
    const o = out as unknown as Record<string, unknown>;
    for (const t of tables) { if (t in fresh) o[t] = fresh[t]; else delete o[t]; }
  }
  return out;
}
