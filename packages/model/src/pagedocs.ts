/**
 * Seitenweise Live-Dokumente (ADR 0006, Option D; Design in docs/19a): ein Kopf-Y.Doc je Datei und ein Y.Doc je Seite.
 *
 * Kopf-Y.Doc (gleiche Struktur wie das bisherige Datei-Y.Doc, siehe crdt.ts):
 *   meta        name, rootId, modelVersion, source, colorProfile, `paged` (Formatstand der Aufteilung)
 *   nodes       Wurzel, Seitenknoten (Name, Reihenfolge, Eigenschaften) und Knoten außerhalb jeder Seite
 *   paths       nur Pfade, die keine Seite benutzt (Stile, verwaiste Pfade) – Seitenpfade liegen in den Seiten-Docs
 *   variables, variableCollections, styles, assets, languages, translations, dataSources, annotationCategories
 *   pageStats   Seiten-ID → { nodes } (Knotenzahl, für Seitenzähler und Größenwächter)
 *
 * Seiten-Y.Doc:
 *   meta        kind = "page", pageId, paged
 *   nodes       alle Nachfahren der Seite (flach wie im Kopf; der Seitenknoten selbst liegt im Kopf)
 *   paths       die von diesen Knoten benutzten Pfade (Glyphen, Vektoren). Pfade sind unveränderlich je ID
 *               (Inhaltshash bzw. feste Herkunft) und werden nur ergänzt – daher dürfen sie in mehreren Seiten-Docs
 *               gleichzeitig liegen; beim Zusammenführen gilt der erste Eintrag.
 *   moved       Knoten-ID → { to, op, root } – Grabsteine von Knoten, die eine Server-Operation auf eine andere Seite
 *               verschoben hat (siehe crosspage.ts). Die Knoten-Maps bleiben bis `purgeMoved` erhalten, damit späte
 *               Änderungen anderer Clients weitergeleitet werden können; Leser blenden sie aus.
 *
 * Gleiche Map-Namen wie im Datei-Y.Doc: `setNodeFields`, `insertNodes`, `upsertNodes`, `findCycles` aus crdt.ts
 * arbeiten unverändert auf Seiten-Docs.
 */
import * as Y from "yjs";
import { buildChildIndex, type MoqliDocument, type Node, type NodeId } from "./index.ts";
import { findCycles, fromYDoc, populateYDoc, readYNode } from "./crdt.ts";
import { COMPACT_FORMAT, compactNodeYMap } from "./compactnodes.ts";

/** Formatstand der Aufteilung (meta.paged) */
export const PAGED_FORMAT = 1;

/** Schreibgeschützte Spiegelung von crdt.ts (dort nicht exportiert) */
export const HEAD_TABLES = ["paths", "variables", "variableCollections", "styles", "assets", "languages", "translations", "dataSources", "annotationCategories"] as const;
export type HeadTable = (typeof HEAD_TABLES)[number];

export interface PageDocs {
  head: Y.Doc;
  pages: Map<NodeId, Y.Doc>;
}

export interface MovedMark {
  /** Zielseite */
  to: NodeId;
  /** Kennung der Operation (für Undo, Protokoll und `purgeMoved`) */
  op: string;
  /** Wurzel des verschobenen Teilbaums (Eltern/Lage werden dann nicht weitergeleitet) */
  root: boolean;
}

export const nodesMap = (yd: Y.Doc) => yd.getMap<Y.Map<unknown>>("nodes");
export const pathsMap = (yd: Y.Doc) => yd.getMap<string>("paths");
export const movedMap = (yd: Y.Doc) => yd.getMap<MovedMark>("moved");
export const metaMap = (yd: Y.Doc) => yd.getMap<unknown>("meta");
export const pageStatsMap = (yd: Y.Doc) => yd.getMap<{ nodes: number }>("pageStats");

/** Ist das Y.Doc ein Kopf (bereits aufgeteilt)? */
export function isHeadDoc(yd: Y.Doc): boolean {
  const m = metaMap(yd);
  return m.get("paged") !== undefined && m.get("kind") !== "page";
}

/** Seiten-ID eines Seiten-Docs (undefined bei Kopf- oder Datei-Docs) */
export function pageIdOf(yd: Y.Doc): NodeId | undefined {
  const m = metaMap(yd);
  return m.get("kind") === "page" ? (m.get("pageId") as NodeId) : undefined;
}

/** Knoten aus seiner Y.Map lesen: dieselbe Funktion wie in crdt.ts (Pflichtlisten ergänzen) */
export { readYNode };

function nodeYMap(n: Node): Y.Map<unknown> {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(n)) if (v !== undefined) m.set(k, v);
  return m;
}

/** Sichtbare (nicht verschobene) Knoten eines Seiten-Docs */
export function readPageNodes(page: Y.Doc): Record<NodeId, Node> {
  const moved = movedMap(page);
  const out: Record<NodeId, Node> = {};
  nodesMap(page).forEach((m, id) => { if (!moved.has(id)) out[id] = readYNode(m); });
  return out;
}

/** Ist der Knoten im Seiten-Doc vorhanden und nicht verschoben? */
export function hasLiveNode(page: Y.Doc, id: NodeId): boolean {
  return nodesMap(page).has(id) && !movedMap(page).has(id);
}

/** Pfad-IDs (`pathId`), die in einem Wert vorkommen (rekursiv: Geometrie, Glyphen, abgeleitete Werte in Instanzen) */
export function collectPathIds(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value)) { for (const v of value) collectPathIds(v, out); return out; }
  for (const [k, v] of Object.entries(value)) {
    if (k === "pathId" && typeof v === "string") out.add(v);
    else if (v && typeof v === "object") collectPathIds(v, out);
  }
  return out;
}

/** 32-Bit-Hash (FNV-1a) – für reproduzierbare Client-IDs der Umwandlung */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/**
 * Neues Y.Doc; mit `seed` schreibt es mit einer daraus abgeleiteten Client-ID (gleiche Eingabe → byte-gleiche Updates,
 * zwei gleichzeitige Umwandlungen verschmelzen spurlos). Danach erhält das Doc eine zufällige Client-ID, damit
 * spätere Änderungen nicht mit der Umwandlung kollidieren.
 */
function seededDoc(seed: string | undefined, key: string, fill: (yd: Y.Doc) => void): Y.Doc {
  const yd = new Y.Doc();
  const fresh = yd.clientID;
  if (seed !== undefined) yd.clientID = fnv(`${seed}|${key}`);
  fill(yd);
  yd.clientID = fresh;
  return yd;
}

/**
 * Seiten-Doc aus Knoten und Pfaden anlegen. `compact`: kompaktes Knotenformat (compactnodes.ts, Schalter
 * `MOQLI_COMPACT_PAGES`, Strang R) – `meta.compact` wird vor den Knoten gesetzt.
 */
export function newPageDoc(pageId: NodeId, nodes: Iterable<Node>, paths: Record<string, string>, seed?: string, compact = false): Y.Doc {
  return seededDoc(seed, `page:${pageId}`, (yd) => yd.transact(() => {
    const meta = metaMap(yd);
    meta.set("kind", "page"); meta.set("pageId", pageId); meta.set("paged", PAGED_FORMAT);
    if (compact) meta.set("compact", COMPACT_FORMAT);
    const nm = nodesMap(yd);
    for (const n of nodes) nm.set(n.id, compact ? compactNodeYMap(n) : nodeYMap(n));
    const pm = pathsMap(yd);
    for (const [k, v] of Object.entries(paths)) pm.set(k, v);
  }, "import"));
}

/** Seiten unter der Wurzel (in Reihenfolge) */
export function pageIdsOf(doc: MoqliDocument, children = buildChildIndex(doc)): NodeId[] {
  return (children.get(doc.rootId) ?? []).filter((n) => n.type === "page").map((n) => n.id);
}

/**
 * Aufteilung eines Dokuments vorbereiten, ohne alle Seiten-Docs auf einmal anzulegen: `head()` und `page(id)` bauen je ein
 * Y.Doc (byte-gleich zu `splitToPageDocs` bei gleichem `seed`). Der Server schreibt so Seite für Seite in die Ablage,
 * statt die ganze Datei gleichzeitig als Y.Docs zu halten.
 */
export function planPageSplit(doc: MoqliDocument, opts: { seed?: string; compact?: boolean } = {}): {
  pageIds: NodeId[]; head: () => Y.Doc; page: (pageId: NodeId) => Y.Doc;
  /** Knoten (Reihenfolge wie im Seiten-Doc) und benutzte Pfade einer Seite, ohne ein Y.Doc zu bauen */
  content: (pageId: NodeId) => { nodes: Node[]; paths: Record<string, string> };
} {
  const children = buildChildIndex(doc);
  const pageIds = pageIdsOf(doc, children);
  const inPage = new Set<NodeId>();
  const pageNodes = new Map<NodeId, Node[]>();
  for (const p of pageIds) {
    const list: Node[] = [];
    const stack = (children.get(p) ?? []).map((c) => c.id);
    while (stack.length) {
      const id = stack.pop()!;
      if (inPage.has(id)) continue;
      inPage.add(id);
      list.push(doc.nodes[id]!);
      for (const c of children.get(id) ?? []) stack.push(c.id);
    }
    pageNodes.set(p, list);
  }
  // Pfade: je Seite die benutzten; der Kopf behält, was keine Seite benutzt
  const usedByPages = new Set<string>();
  const pagePaths = new Map<NodeId, Record<string, string>>();
  for (const p of pageIds) {
    const ids = new Set<string>();
    for (const n of pageNodes.get(p)!) collectPathIds(n, ids);
    const paths: Record<string, string> = {};
    for (const id of ids) if (doc.paths[id] !== undefined) { paths[id] = doc.paths[id]!; usedByPages.add(id); }
    pagePaths.set(p, paths);
  }
  return {
    pageIds,
    page: (p) => newPageDoc(p, pageNodes.get(p) ?? [], pagePaths.get(p) ?? {}, opts.seed, !!opts.compact),
    content: (p) => ({ nodes: pageNodes.get(p) ?? [], paths: pagePaths.get(p) ?? {} }),
    head: () => {
      const headPaths: Record<string, string> = {};
      for (const [k, v] of Object.entries(doc.paths)) if (!usedByPages.has(k)) headPaths[k] = v;
      const headNodes: Record<NodeId, Node> = {};
      for (const n of Object.values(doc.nodes)) if (!inPage.has(n.id)) headNodes[n.id] = n;
      return newHeadDoc({ ...doc, nodes: headNodes, paths: headPaths }, pageIds.map((p) => [p, pageNodes.get(p)!.length]), opts.seed, !!opts.compact);
    },
  };
}

/**
 * Kopf-Y.Doc aus einem Dokument, das nur noch die Kopfknoten (Wurzel, Seitenknoten, Knoten außerhalb jeder Seite) und
 * die Pfade enthält, die keine Seite benutzt; `pageStats` = Knotenzahl je Seite in Seitenreihenfolge. Byte-gleich zu
 * `planPageSplit(…).head()` bei gleichem Inhalt und `seed` – für Aufteilungen, die das ganze Dokument nie gleichzeitig
 * im Speicher haben (Server: Seite für Seite aus der Ablage v2).
 */
export function newHeadDoc(headDoc: MoqliDocument, pageStats: Iterable<readonly [NodeId, number]>, seed?: string, compactPages = false): Y.Doc {
  return seededDoc(seed, "head", (yd) => {
    populateYDoc(yd, headDoc, "import");
    yd.transact(() => {
      metaMap(yd).set("paged", PAGED_FORMAT);
      // Seiten-Docs dieser Datei sind kompakt (der Kopf selbst nie): neue Seiten folgen dem
      if (compactPages) metaMap(yd).set("compactPages", COMPACT_FORMAT);
      const stats = pageStatsMap(yd);
      for (const [p, n] of pageStats) stats.set(p, { nodes: n });
    }, "import");
  });
}

/**
 * Dokument in Kopf und Seiten aufteilen (verlustfrei: `joinPageDocs(splitToPageDocs(d))` ist gleich `d`).
 * `seed` (z. B. Datei-ID + Basisversion) macht die Updates reproduzierbar.
 */
export function splitToPageDocs(doc: MoqliDocument, opts: { seed?: string; compact?: boolean } = {}): PageDocs {
  const plan = planPageSplit(doc, opts);
  const pages = new Map<NodeId, Y.Doc>();
  for (const p of plan.pageIds) pages.set(p, plan.page(p));
  return { head: plan.head(), pages };
}

/**
 * Kopf und Seiten-Docs zu einem Dokument zusammenführen. Seiten ohne Doc fehlen im Ergebnis (Teilmenge laden ist
 * erlaubt); verschobene Knoten (Grabsteine) werden ausgelassen.
 */
export function joinPageDocs(head: Y.Doc, pages: Map<NodeId, Y.Doc> | Iterable<[NodeId, Y.Doc]>): MoqliDocument {
  const doc = fromYDoc(head);
  const nodes = doc.nodes;
  const paths = doc.paths;
  for (const [, page] of pages) {
    Object.assign(nodes, readPageNodes(page));
    pathsMap(page).forEach((v, k) => { if (paths[k] === undefined) paths[k] = v; });
  }
  return doc;
}

/**
 * Bestehenden Live-Stand (ein Y.Doc je Datei) in Kopf und Seiten umwandeln. Idempotent: Ist `ydoc` schon ein Kopf,
 * bleibt alles, wie es ist (`migrated: false`); mit gleichem `seed` liefert die Umwandlung byte-gleiche Updates.
 * Der Aufrufer hebt die Modellversion vorher an (`migrateYDoc`) und hält den Stand fest („erst festschreiben, dann
 * aufteilen“, docs/19a).
 */
export function migrateLiveToPageDocs(ydoc: Y.Doc, opts: { seed?: string; pages?: Map<NodeId, Y.Doc>; compact?: boolean } = {}): PageDocs & { migrated: boolean } {
  if (isHeadDoc(ydoc)) return { head: ydoc, pages: opts.pages ?? new Map(), migrated: false };
  if (pageIdOf(ydoc)) throw new Error("Seiten-Doc kann nicht umgewandelt werden");
  return { ...splitToPageDocs(fromYDoc(ydoc), { seed: opts.seed, compact: opts.compact }), migrated: true };
}

/**
 * Zyklen in einem Seiten-Doc lösen (gleichzeitiges Umhängen): Der Knoten mit der kleinsten ID kommt oben auf die
 * Seite. Jedes Replikat kommt zum selben Ergebnis (wie `repairCycles` für Datei-Docs).
 */
export function repairPageCycles(page: Y.Doc, candidates?: Iterable<NodeId>): number {
  const cycles = findCycles(page, candidates);
  if (!cycles.length) return 0;
  const pageId = pageIdOf(page)!;
  const nodes = nodesMap(page);
  page.transact(() => {
    for (const c of cycles) {
      const m = nodes.get(c[0]!)!;
      m.set("parentId", pageId);
      m.set("position", `~cycle:${c[0]}`);
    }
  }, "repair");
  return cycles.length;
}

/** Knotenzahl je Seite im Kopf nachführen (Server nach Änderungen an einem Seiten-Doc) */
export function updatePageStats(head: Y.Doc, pageId: NodeId, page: Y.Doc, origin: unknown = "server") {
  const moved = movedMap(page);
  let n = 0;
  nodesMap(page).forEach((_m, id) => { if (!moved.has(id)) n++; });
  const stats = pageStatsMap(head);
  if (stats.get(pageId)?.nodes !== n) head.transact(() => stats.set(pageId, { nodes: n }), origin);
}

/** Änderungen an Knoten eines Docs, die während `fn` passieren: ID → geänderte Felder (null = ganzer Knoten neu/gelöscht) */
export type NodeChanges = Map<NodeId, Set<string> | null>;

/** `fn` ausführen und die Knotenänderungen am Doc sammeln (z. B. um ein Client-Update weiterzuleiten) */
export function collectNodeChanges(yd: Y.Doc, fn: () => void): NodeChanges {
  const out: NodeChanges = new Map();
  const nodes = nodesMap(yd);
  const obs = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    for (const e of events) {
      if (e.target === nodes) { for (const k of (e as Y.YMapEvent<unknown>).keysChanged) out.set(k, null); continue; }
      const id = e.path[0];
      if (typeof id !== "string" || out.get(id) === null) continue;
      const set = out.get(id) ?? new Set<string>();
      if (e instanceof Y.YMapEvent) for (const k of e.keysChanged) set.add(k);
      out.set(id, set);
    }
  };
  nodes.observeDeep(obs);
  try { fn(); } finally { nodes.unobserveDeep(obs); }
  return out;
}

/**
 * Updates, die `fn` an den Docs erzeugt (je Doc eines, leere ausgelassen) – für atomares Speichern und Verteilen einer
 * seitenübergreifenden Server-Operation in einer DB-Transaktion.
 */
export function captureDocUpdates<T>(docs: Iterable<Y.Doc>, fn: () => T): { result: T; updates: Map<Y.Doc, Uint8Array> } {
  // über das Ereignis „update“ statt Zustandsvektoren: reines Löschen ändert den Zustandsvektor nicht
  const list = [...new Set(docs)];
  const got = new Map<Y.Doc, Uint8Array[]>();
  const offs = list.map((d) => {
    const h = (u: Uint8Array) => { const a = got.get(d) ?? []; a.push(u); got.set(d, a); };
    d.on("update", h);
    return () => d.off("update", h);
  });
  let result: T;
  try { result = fn(); } finally { for (const off of offs) off(); }
  const updates = new Map<Y.Doc, Uint8Array>();
  for (const [d, us] of got) updates.set(d, us.length === 1 ? us[0]! : Y.mergeUpdates(us));
  return { result, updates };
}
