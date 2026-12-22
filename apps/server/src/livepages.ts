/**
 * Seitenweise Live-Stände lesen, ohne alle Seiten-Docs zu laden (docs/19 Phase 4, Strang K).
 *
 * Ein Seiten-Doc kostet im Server-Heap rund 10 KB je Knoten (Y.Doc); die interne Bibliotheksseite einer großen Datei
 * allein ≈ 1 GB. Lesende Vorgänge brauchen die Docs aber nur für Seiten, die seit der gespeicherten Version geändert
 * sein können (`PagedLive.dirtyPages`). Alle anderen Seiten gleichen dem gespeicherten Stand und werden aus der Ablage
 * v2 gelesen (Seiten-Blobs, nur die nötigen Teile) und danach wieder freigegeben. Quelle je Seite:
 *
 *   - **live**: Seiten-Doc ist geladen (z. B. abonniert) – maßgeblich, wird nur gelesen (Pakete und Hülle: nur die
 *     nötigen Teilbäume, Strang T);
 *   - **stored**: Seite unverändert seit der gespeicherten Version und die Ablage hat v2 im aktuellen Modellstand;
 *   - **abbild**: geänderte, nicht geladene Seite mit schlankem Abbild (livesnapshot.ts, Strang T) – gelesen wie eine
 *     gespeicherte Seite, nur die nötigen Teile, ohne Y.Doc;
 *   - **peek**: geänderte, nicht geladene kleine Seite (bzw. Abbild gescheitert) – Doc einmal aus Basisstand und
 *     Updates lesen, nicht im Zwischenspeicher halten.
 *
 * Ergebnisse sind gleich denen aus der Gesamtsicht (`LiveDocs.document`); Tests vergleichen beide Wege.
 */
import {
  buildChildIndex, fromYDoc, MODEL_VERSION, movedMap, nodeField, nodesMap, pagePackage, pathsMap, readPageNodes, readYNode,
  type ComponentUsageIndex, type MoqliDocument, type Node, type NodeId, type PartialDocument, type Y,
} from "@moqli/model";
import type { FileStore } from "./storage.ts";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { clientNode, packageSource, PageBlob, type ManifestV2, type V2Page, type V2Part, type V2PartData } from "./storagev2.ts";
import type { PagedLive } from "./livepaged.ts";
import { loadPart as storedPart, manifestFor } from "./pagepackage.ts";
import { yieldLoop, type SnapshotBlob } from "./livesnapshot.ts";
import type { LivePartPage, LiveParts } from "./savecompute.ts";

/** Was livepages.ts von LiveDocs braucht (Zugriff auf eine geöffnete seitenweise Datei) */
export interface PagedAccess {
  live: PagedLive;
  files: Pick<FileStore, "get" | "readManifest" | "readV2Page" | "readV2PageGz">;
  /** Seiten in der Reihenfolge des Kopfs */
  pages(): NodeId[];
  /** Seiten-Doc laden und im Zwischenspeicher halten (wie bisher) */
  load(pageId: NodeId): Promise<Y.Doc>;
  /** Seiten-Doc einmal lesen, ohne es zu halten (undefined: Seite hat kein Doc) */
  peek(pageId: NodeId): Promise<Y.Doc | undefined>;
  /**
   * schlankes Abbild einer nicht geladenen Seite (gleich ihrem abgelegten Stand; bei Bedarf im Worker erzeugt) –
   * undefined: kleine Seite oder kein Abbild möglich (dann `peek`)
   */
  snapshot?(pageId: NodeId): Promise<SnapshotBlob | undefined>;
  /**
   * gespeicherter Stand: schon geladen (DocumentService.peekSettled) bzw. mit `load` bei Bedarf laden (für das ganze
   * Dokument: einmal laden und danach teilen statt bei jedem Zusammensetzen alle Seiten-Blobs zu parsen); undefined →
   * aus den Seiten-Blobs
   */
  saved?(load: boolean): Promise<SavedDocument | undefined>;
}

/** Geladenes gespeichertes Dokument (Knoten werden geteilt, nie verändert) */
export interface SavedDocument { version: number; document: MoqliDocument; children: Map<NodeId, Node[]> }

/** Gespeicherter Stand, aus dem unveränderte Seiten gelesen werden dürfen */
export interface StoredPages { m: ManifestV2; byId: Map<NodeId, V2Page>; saved?: SavedDocument }

/** Knoten des Kopfs eines ganzen Dokuments (wie `planPageSplit`): alles außerhalb der Teilbäume unter den Seiten */
export function headNodeIds(doc: MoqliDocument): Set<NodeId> {
  const children = buildChildIndex(doc);
  const inPage = new Set<NodeId>();
  for (const p of children.get(doc.rootId) ?? []) {
    if (p.type !== "page") continue;
    const stack = (children.get(p.id) ?? []).map((c) => c.id);
    while (stack.length) {
      const id = stack.pop()!;
      if (inPage.has(id)) continue;
      inPage.add(id);
      for (const c of children.get(id) ?? []) stack.push(c.id);
    }
  }
  return new Set(Object.keys(doc.nodes).filter((id) => !inPage.has(id)));
}

/** Inhalt einer Seite (ohne den Seitenknoten selbst, der gehört zum Kopf) */
export interface PageContent { pageId: NodeId; nodes: Record<NodeId, Node>; paths: Record<string, string>; from: "live" | "stored" | "abbild" | "peek" }

/**
 * Gespeicherter Stand für den Basisstand des Live-Dokuments – nur, wenn er v2 hat, zur Basisversion gehört und im
 * aktuellen Modellstand vorliegt (sonst weichen die Seiten-Docs schon durch das Anheben ab).
 */
export async function storedPages(a: Pick<PagedAccess, "live" | "files" | "saved">, opts: { load?: boolean } = {}): Promise<StoredPages | undefined> {
  const { live } = a;
  if (!live.dirtyPages) return undefined;
  const base = live.baseVersion;
  if ((await a.files.get(live.fileId))?.version !== base) return undefined;
  const m = await manifestFor(a.files, live.fileId, base).catch(() => undefined);
  if (!m || (m.head.modelVersion ?? 0) !== MODEL_VERSION) return undefined;
  // inzwischen neu festgeschrieben? Dann gehört das Manifest womöglich schon zur nächsten Version
  if (live.baseVersion !== base || (await a.files.get(live.fileId))?.version !== base) return undefined;
  const saved = await a.saved?.(!!opts.load).catch(() => undefined);
  return { m, byId: new Map(m.pages.map((p) => [p.id, p])), ...(saved && saved.version === base && saved.document.modelVersion === MODEL_VERSION ? { saved } : {}) };
}

/** Darf die Seite aus der Ablage gelesen werden? */
export function isStoredClean(live: PagedLive, stored: StoredPages | undefined, pageId: NodeId): stored is StoredPages {
  return !!stored && !!live.dirtyPages && !live.dirtyPages.has(pageId) && !live.deleted.has(pageId) && stored.byId.has(pageId);
}

/**
 * Inhalt einer gespeicherten Seite aus dem schon geladenen gespeicherten Dokument: dieselben Knoten wie im Seiten-Blob
 * (Teilbäume unter der Seite, ohne Figma-Rohdaten wie `clientNode`), Pfade laut Manifest – ohne etwas zu parsen; die
 * Knotenobjekte werden mit dem Dokument geteilt (Aufrufer verändern sie nie).
 */
function fromSaved(saved: SavedDocument, p: V2Page): { nodes: Record<NodeId, Node>; paths: Record<string, string> } | undefined {
  if (!saved.document.nodes[p.id]) return undefined;
  const nodes: Record<NodeId, Node> = {};
  const stack = (saved.children.get(p.id) ?? []).map((c) => c.id);
  while (stack.length) {
    const id = stack.pop()!;
    if (nodes[id]) continue;
    const n = saved.document.nodes[id];
    if (!n) continue;
    nodes[id] = clientNode(n);
    for (const c of saved.children.get(id) ?? []) stack.push(c.id);
  }
  const paths: Record<string, string> = {};
  for (const k of p.uses.paths) { const v = saved.document.paths[k]; if (v !== undefined) paths[k] = v; }
  return { nodes, paths };
}

/** Alle Teile einer gespeicherten Seite (ohne Zwischenspeicher – die Teile gehen nach dem Lesen wieder) */
async function readStored(files: PagedAccess["files"], fileId: string, p: V2Page, saved?: SavedDocument): Promise<{ nodes: Record<NodeId, Node>; paths: Record<string, string> }> {
  const s = saved && fromSaved(saved, p);
  if (s) return s;
  const blob = await files.readV2Page(fileId, p.sha);
  const nodes: Record<NodeId, Node> = {};
  const paths: Record<string, string> = {};
  for (let i = 0; i < blob.parts; i++) {
    const part = blob.part(i);
    for (const n of part.nodes) nodes[n.id] = n;
    Object.assign(paths, part.paths);
  }
  return { nodes, paths };
}

const fromDoc = (pageId: NodeId, yd: Y.Doc, from: PageContent["from"]): PageContent =>
  ({ pageId, nodes: readPageNodes(yd), paths: pathsMap(yd).toJSON() as Record<string, string>, from });

/**
 * Eine Seite lesen: geladenes Doc, sonst gespeicherter Stand, sonst ihr Abbild (Strang T), sonst einmal aus Basisstand
 * und Updates (nicht gehalten). Synchron gelesen wird nur das geladene Doc; Aufrufer halten dafür die Reihenfolge je
 * Datei ein (LiveDocs.serial).
 */
export async function readPage(a: PagedAccess, stored: StoredPages | undefined, pageId: NodeId): Promise<PageContent> {
  const e = a.live.pages.get(pageId);
  if (e) return fromDoc(pageId, e.ydoc, "live");
  if (isStoredClean(a.live, stored, pageId)) return { pageId, ...(await readStored(a.files, a.live.fileId, stored.byId.get(pageId)!, stored.saved)), from: "stored" };
  const snap = await a.snapshot?.(pageId);
  // inzwischen geladen (Aufrufer außerhalb der Reihe): das Doc ist maßgeblich
  const e2 = a.live.pages.get(pageId);
  if (e2) return fromDoc(pageId, e2.ydoc, "live");
  if (snap) return { pageId, ...(await snap.readAll()), from: "abbild" };
  const yd = await a.peek(pageId);
  if (!yd) return { pageId, nodes: {}, paths: {}, from: "peek" };
  try { return fromDoc(pageId, yd, "peek"); } finally { yd.destroy(); }
}

/**
 * Ganzes Dokument aus Kopf und Seiten, ohne Seiten-Docs dafür zu laden (unveränderte Seiten aus der Ablage).
 * Gleich `joined` in livedoc.ts (Knoten und Pfade; Reihenfolge der Schlüssel kann abweichen).
 */
export async function assembleLean(a: PagedAccess, stored?: StoredPages): Promise<MoqliDocument> {
  stored ??= await storedPages(a);
  const doc = fromYDoc(a.live.head.ydoc);
  for (const p of a.pages()) {
    const c = await readPage(a, stored, p);
    Object.assign(doc.nodes, c.nodes);
    for (const [k, v] of Object.entries(c.paths)) if (doc.paths[k] === undefined) doc.paths[k] = v;
  }
  return doc;
}

/** Knoten je Portion beim Lesen geladener Seiten für das Speichern (≈ 10–20 ms je Portion bei 100k-Dateien) */
export const PARTS_CHUNK = 2000;

/**
 * Für „Version speichern“ (Strang AF): dieselben Teile wie `assembleLean`, aber ohne sie im Hauptthread
 * zusammenzusetzen – unveränderte, nicht geladene Seiten nur als Prüfsumme (der Speicher-Worker entpackt den Blob
 * selbst), geladene Seiten in Portionen gelesen (dazwischen gibt der Hauptthread ab; die Warteschlange der Datei hält
 * der Aufrufer, die Docs ändern sich also nicht). Der Worker setzt daraus genau das Dokument von `assembleLean` zusammen.
 */
export async function liveParts(a: PagedAccess, stored: StoredPages, chunk = PARTS_CHUNK): Promise<LiveParts> {
  const head = fromYDoc(a.live.head.ydoc);
  const pages: LivePartPage[] = [];
  for (const p of a.pages()) {
    const e = a.live.pages.get(p);
    if (e) { pages.push(await nodesInPortions(e.ydoc, chunk)); continue; }
    if (isStoredClean(a.live, stored, p)) { pages.push({ kind: "stored", sha: stored.byId.get(p)!.sha }); continue; }
    // geänderte, nicht geladene Seite (Abbild bzw. einmal gelesen) – selten, der Aufrufer lädt geänderte Seiten vorher
    const c = await readPage(a, stored, p);
    pages.push({ kind: "nodes", chunks: [c.nodes], paths: c.paths });
    await yieldLoop();
  }
  return { kind: "live-parts", head, pages };
}

/** Wie `readPageNodes` (gleiche Reihenfolge), in Portionen zu `chunk` Knoten */
async function nodesInPortions(yd: Y.Doc, chunk: number): Promise<LivePartPage> {
  const moved = movedMap(yd);
  const map = nodesMap(yd);
  const chunks: Record<NodeId, Node>[] = [];
  let cur: Record<NodeId, Node> = {}, n = 0;
  for (const [id, m] of map.entries()) {
    if (moved.has(id)) continue;
    cur[id] = readYNode(m as Y.Map<unknown>);
    if (++n >= chunk) { chunks.push(cur); cur = {}; n = 0; await yieldLoop(); }
  }
  if (n || !chunks.length) chunks.push(cur);
  return { kind: "nodes", chunks, paths: pathsMap(yd).toJSON() as Record<string, string> };
}

/**
 * Kopf plus nur die Knoten, für die `keep` gilt – Seite für Seite gelesen, nie alle Seiten zugleich. Für Abfragen, die
 * aus dem ganzen Dokument nur wenige Knoten brauchen (Schriften: Texte, Code-Links: Bibliothekskomponenten, Tokens).
 */
export async function filteredLean(a: PagedAccess, keep: (n: Node) => boolean, key?: string): Promise<MoqliDocument> {
  const stored = await storedPages(a);
  const doc = fromYDoc(a.live.head.ydoc);
  for (const p of a.pages()) for (const n of await mapPage(a, stored, p, key, (c) => Object.values(c.nodes).filter(keep))) doc.nodes[n.id] = n;
  return doc;
}

/**
 * Ergebnisse je gespeicherter Seite und Abfrage (`key`), unveränderlich je Prüfsumme des Seiten-Blobs: Abfragen wie
 * Schriften oder Code-Links lesen die große Bibliotheksseite dann nur einmal je Version. Nur für kleine Ergebnisse.
 */
const storedResults = new Map<string, unknown>();
const STORED_RESULTS_MAX = 2048;

/** `fn` über den Inhalt einer Seite; bei unveränderten Seiten mit `key` gemerkt (auch wenn ihr Doc geladen ist) */
export async function mapPage<T>(a: PagedAccess, stored: StoredPages | undefined, pageId: NodeId, key: string | undefined, fn: (c: PageContent) => T): Promise<T> {
  if (key && !a.live.pages.has(pageId) && !isStoredClean(a.live, stored, pageId) && a.snapshot) {
    // geänderte, nicht geladene Seite mit Abbild: gemerkt je Revision des Abbilds (Strang T)
    const snap = await a.snapshot(pageId);
    if (snap && !a.live.pages.has(pageId)) {
      const k = `${a.live.fileId}/abbild:${pageId}@${snap.key}|${key}`;
      if (storedResults.has(k)) return remembered<T>(k);
      const v = fn({ pageId, ...(await snap.readAll()), from: "abbild" });
      remember(k, v);
      return v;
    }
  }
  if (!key || !isStoredClean(a.live, stored, pageId)) return fn(await readPage(a, stored, pageId));
  const k = `${a.live.fileId}/${stored.byId.get(pageId)!.sha}|${key}`;
  if (storedResults.has(k)) return remembered<T>(k);
  const e = a.live.pages.get(pageId);
  const v = fn(e ? fromDoc(pageId, e.ydoc, "live") : { pageId, ...(await readStored(a.files, a.live.fileId, stored.byId.get(pageId)!, stored.saved)), from: "stored" });
  remember(k, v);
  return v;
}

const gunzipAsync = promisify(gunzip);
/** Berichte lesen gespeicherte Seiten einzeln nacheinander (über alle Dateien), damit sie Bearbeiten nicht ausbremsen */
let backgroundChain: Promise<unknown> = Promise.resolve();
function inBackground<T>(fn: () => Promise<T>): Promise<T> {
  const next = backgroundChain.then(fn, fn);
  backgroundChain = next.catch(() => {});
  return next;
}

/**
 * Wie `readStored`, aber rücksichtsvoll: entpackt im Thread-Pool und gibt zwischen den Teilen den Hauptthread frei
 * (Bibliotheksseite eines großen Designsystems: einige Sekunden Rechenzeit, sonst am Stück).
 */
async function readStoredGently(files: PagedAccess["files"], fileId: string, p: V2Page, saved?: SavedDocument): Promise<{ nodes: Record<NodeId, Node>; paths: Record<string, string> }> {
  const s = saved && fromSaved(saved, p);
  if (s) return s;
  const blob = new PageBlob(await gunzipAsync(await files.readV2PageGz(fileId, p.sha)));
  const nodes: Record<NodeId, Node> = {};
  const paths: Record<string, string> = {};
  for (let i = 0; i < blob.parts; i++) {
    if (i > 0) await yieldLoop();
    const part = blob.part(i);
    for (const n of part.nodes) nodes[n.id] = n;
    Object.assign(paths, part.paths);
  }
  return { nodes, paths };
}

/**
 * Wie `mapPage`, aber eine unveränderte, nicht geladene Seite wird erst im gelieferten Nachlauf gelesen und ausgewertet:
 * Ihr Inhalt hängt nur an der Prüfsumme (Ablage v2) und braucht den Live-Stand nicht. So kann `LiveDocs.mapPages` die
 * Warteschlange der Datei vorher freigeben – Berichte über alle Seiten (Schriften, Variablen, Ganzdatei-Index) hielten
 * sonst bei großen Dateien je Seite Sekunden lang Bearbeiten-Start, Abgleich und Hülle auf (großes Designsystem im Betrieb: 3 × ≈ 10 s).
 */
export async function mapPageDeferred<T>(a: PagedAccess, stored: StoredPages | undefined, pageId: NodeId, key: string | undefined, fn: (c: PageContent) => T): Promise<() => Promise<T>> {
  if (key && !a.live.pages.has(pageId) && isStoredClean(a.live, stored, pageId)) {
    const p = stored.byId.get(pageId)!;
    const k = `${a.live.fileId}/${p.sha}|${key}`;
    if (storedResults.has(k)) { const v = remembered<T>(k); return async () => v; }
    const { files } = a, fileId = a.live.fileId, saved = stored.saved;
    return () => inBackground(async () => {
      if (storedResults.has(k)) return remembered<T>(k);
      const v = fn({ pageId, ...(await readStoredGently(files, fileId, p, saved)), from: "stored" });
      remember(k, v);
      return v;
    });
  }
  const v = await mapPage(a, stored, pageId, key, fn);
  return async () => v;
}

function remembered<T>(k: string): T {
  const v = storedResults.get(k) as T;
  storedResults.delete(k);
  storedResults.set(k, v);
  return v;
}

function remember(k: string, v: unknown) {
  storedResults.set(k, v);
  while (storedResults.size > STORED_RESULTS_MAX) storedResults.delete(storedResults.keys().next().value!);
}

/** Merkspeicher leeren (Tests) */
export function clearStoredResults() { storedResults.clear(); }

/**
 * `fn` über eine Seite eines gespeicherten Stands (Ablage v2) ohne Live-Stand – dateiweite Abfragen ohne
 * Live-Änderungen (allpages.ts, Strang AK). Gemerkt je Prüfsumme und `key` im selben Merkspeicher wie `mapPage`
 * (gleiche Seite, gleiches Ergebnis); gelesen rücksichtsvoll nacheinander wie in `mapPageDeferred`.
 */
export async function mapStoredPage<T>(files: PagedAccess["files"], fileId: string, p: V2Page, key: string, fn: (c: PageContent) => T): Promise<T> {
  const k = `${fileId}/${p.sha}|${key}`;
  if (storedResults.has(k)) return remembered<T>(k);
  return inBackground(async () => {
    if (storedResults.has(k)) return remembered<T>(k);
    const v = fn({ pageId: p.id, ...(await readStoredGently(files, fileId, p)), from: "stored" });
    remember(k, v);
    return v;
  });
}

/**
 * Teile eines geladenen Seiten-Docs wie in der Ablage v2 (Teilbaum je direktem Kind der Seite, zuletzt ein Rest), ohne
 * die Knoten zu lesen: nur die Elternverweise (Strang T). Gelesen wird beim Zugriff nur der Teil – eine Komponente der
 * geladenen Bibliotheksseite statt aller 70k Knoten. Die Pfade der Seite kommen einmal mit dem ersten gelesenen Teil
 * (`packageSource` sammelt alle Pfade in einer Tabelle).
 */
function docParts(yd: Y.Doc, pageId: NodeId): { parts: V2Part[]; nodeCount: number; part: (qi: number) => V2PartData } {
  const nodes = nodesMap(yd), moved = movedMap(yd);
  const kids = new Map<NodeId, NodeId[]>();
  const all: NodeId[] = [];
  nodes.forEach((m, id) => {
    if (moved.has(id)) return;
    all.push(id);
    const p = nodeField(m, "parentId") as NodeId | null | undefined;
    if (p === null || p === undefined) return;
    const l = kids.get(p);
    if (l) l.push(id); else kids.set(p, [id]);
  });
  const seen = new Set<NodeId>();
  const parts: V2Part[] = [];
  for (const top of kids.get(pageId) ?? []) {
    if (seen.has(top)) continue;
    const ids: NodeId[] = [];
    const stack = [top];
    while (stack.length) {
      const x = stack.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      ids.push(x);
      for (const c of kids.get(x) ?? []) stack.push(c);
    }
    parts.push({ id: top, ids });
  }
  parts.push({ id: pageId, ids: all.filter((id) => !seen.has(id)) });
  let pathsGiven = false;
  return {
    parts, nodeCount: all.length,
    part: (qi) => {
      const list = parts[qi]!.ids.map((id) => readYNode(nodes.get(id)!));
      const paths = pathsGiven ? {} : (pathsMap(yd).toJSON() as Record<string, string>);
      pathsGiven = true;
      return { nodes: list, paths };
    },
  };
}

/** Seite ohne bekannte Teile (laut Index nicht gebraucht) */
const pageRef = (n: Node): V2Page => ({ id: n.id, node: n, sha: "", nodeCount: 0, parts: [{ id: n.id, ids: [] }], uses: { components: [], paths: [], images: [] } });

/**
 * Manifest über den Live-Stand (Kopf live, Seiten je nach Quelle) samt Leser je Teil – Grundlage für `packageSource`
 * bei Paket und Hülle. Seiten in `need` werden mit ihren Teilen eingetragen (geladen: Teile des Docs; unverändert:
 * Ablage v2; geändert: Abbild, sonst einmal ganz gelesen); andere geänderte Seiten werden nur beim Zugriff ganz gelesen.
 * `exclude`: Seite ohne Teile eintragen (Hülle: die eigene Seite – ihre Verweise kommen aus dem Index).
 */
async function liveManifest(a: PagedAccess, stored: StoredPages, head: MoqliDocument, need: Set<NodeId>, exclude?: NodeId) {
  const { live } = a;
  const pages: V2Page[] = [];
  const read = new Map<number, (qi: number) => V2PartData>();
  const lazy = new Map<number, NodeId>();
  const storedIndex = new Map(stored.m.pages.map((p, i) => [p.id, i]));
  let t = performance.now();
  for (const p of a.pages()) {
    const node = head.nodes[p];
    if (!node) continue;
    const i = pages.length;
    const e = live.pages.get(p);
    if (p === exclude) {
      pages.push({ ...pageRef(node), parts: [] });
    } else if (e) {
      // geladenes Doc: Teile über die Elternverweise, gelesen erst beim Zugriff (die Reihenfolge im Paket bestimmt
      // `pagePackage`, nicht die der Teile)
      const dp = docParts(e.ydoc, p);
      read.set(i, dp.part);
      pages.push({ ...pageRef(node), nodeCount: dp.nodeCount, parts: dp.parts });
    } else if (isStoredClean(live, stored, p)) {
      pages.push({ ...stored.byId.get(p)!, node });
    } else if (need.has(p)) {
      // geändert und nicht geladen, aber gebraucht: Abbild (nur die nötigen Teile), sonst einmal ganz lesen (nicht halten)
      const snap = await a.snapshot?.(p);
      if (snap && !live.pages.has(p)) {
        read.set(i, (qi) => snap.part(qi));
        pages.push({ ...pageRef(node), nodeCount: snap.header.nodeCount, parts: snap.header.parts });
      } else {
        const c = await readPage(a, stored, p);
        const part = { nodes: Object.values(c.nodes), paths: c.paths };
        read.set(i, () => part);
        pages.push({ ...pageRef(node), nodeCount: part.nodes.length, parts: [{ id: p, ids: part.nodes.map((n) => n.id) }] });
      }
    } else {
      // laut Index nicht gebraucht; falls doch (z. B. Verweis auf die Seite selbst), beim Zugriff einmal lesen
      lazy.set(i, p);
      pages.push(pageRef(node));
    }
    if (performance.now() - t > 15) { await yieldLoop(); t = performance.now(); }
  }
  const pageSet = new Set(pages.map((p) => p.id));
  const vm: ManifestV2 = {
    ...stored.m, head: (({ nodes: _n, paths: _p, ...rest }) => rest)(head), root: head.nodes[head.rootId]!,
    loose: Object.values(head.nodes).filter((n) => n.id !== head.rootId && !pageSet.has(n.id)),
    paths: head.paths, pages,
  };
  const loadPart = async (pi: number, qi: number): Promise<V2PartData> => {
    const r = read.get(pi);
    if (r) return r(qi);
    const lp = lazy.get(pi);
    if (lp !== undefined) { const c = await readPage(a, stored, lp); return { nodes: Object.values(c.nodes), paths: c.paths }; }
    return storedPart(a.files, live.fileId, stored.m, storedIndex.get(pages[pi]!.id)!, qi);
  };
  return { vm, pages, lazy, loadPart };
}

/**
 * Abhängigkeitshülle einer Seite (wie `pageClosure`): Knoten anderer Seiten, die die Seite zum Darstellen braucht,
 * samt der Pfade, die diese Knoten benutzen. Die eigene Seite wird dafür nicht gelesen (Strang T): ihre Verweise stehen
 * im Komponenten-Index, und die Hülle ergibt sich als Paket der Verweisziele (samt deren Hülle) ohne die eigene Seite –
 * dieselben Knoten wie `pagePackage` über die ganze Seite. Andere Seiten liefern nur die nötigen Teile: unveränderte aus
 * der Ablage v2, geladene aus ihrem Doc, geänderte aus ihrem Abbild. Pfade der eigenen Knoten fehlen (sie stehen im
 * Seiten-Doc, das der Browser ohnehin lädt). Ohne v2 bzw. bei unbekanntem Änderungsstand gibt sie undefined zurück (dann
 * wie bisher über die Seiten-Docs).
 */
export async function leanClosure(a: PagedAccess, index: ComponentUsageIndex, pageId: NodeId, extraRoots: NodeId[] = []): Promise<{ nodes: Node[]; paths: Record<string, string> } | undefined> {
  const stored = await storedPages(a);
  if (!stored) return undefined;
  const head = fromYDoc(a.live.head.ydoc);
  // Seiten, die die Hülle braucht; zusätzliche Teilbäume (Strang F) bringen ihre Seite und deren Verweise mit
  const need = new Set(index.referencedPages(pageId));
  for (const r of extraRoots) { const rp = index.pageOf(r); if (rp) for (const p of index.referencedPages(rp)) need.add(p); }
  const roots = [...extraRoots, ...index.pageRefs(pageId)];
  await yieldLoop();
  const { vm, loadPart } = await liveManifest(a, stored, head, need, pageId);
  const src = await packageSource(vm, loadPart, [pageId], roots);
  await yieldLoop();
  const pkg = pagePackage(src.doc, buildChildIndex(src.doc), [pageId], roots.filter((id) => !!src.doc.nodes[id]));
  return { nodes: Object.values(pkg.nodes).filter((n) => !head.nodes[n.id] && index.pageOf(n.id) !== pageId), paths: pkg.paths };
}

/**
 * Einzelne Knoten des Live-Stands (Strang AC), ohne Paket und Hülle: Seite laut Komponenten-Index, gelesen wird nur der
 * Teil, der den Knoten enthält – geladenes Doc direkt, unveränderte Seite aus der Ablage v2, geänderte aus ihrem Abbild.
 * Für Abfragen, die von Knoten anderer Seiten nur Felder wie den Namen brauchen (get_node: Prototyp-Ziele). Unbekannte
 * IDs fehlen (wie im ganzen Dokument). undefined: Änderungsstand unbekannt bzw. eine geänderte Seite ohne Abbild – dann
 * über das Paket.
 */
export async function liveNodes(a: PagedAccess, index: ComponentUsageIndex, ids: NodeId[]): Promise<Map<NodeId, Node> | undefined> {
  const stored = await storedPages(a);
  if (!stored) return undefined;
  const { live } = a;
  const head = fromYDoc(live.head.ydoc);
  const out = new Map<NodeId, Node>();
  const byPage = new Map<NodeId, NodeId[]>();
  for (const id of new Set(ids)) {
    const h = head.nodes[id];
    if (h) { out.set(id, h); continue; }
    const p = index.pageOf(id);
    if (p) byPage.set(p, [...(byPage.get(p) ?? []), id]);
  }
  const storedIndex = new Map(stored.m.pages.map((p, i) => [p.id, i]));
  /** Knoten aus Teilen (Teil je Knoten über die Teil-Liste), jeder Teil einmal gelesen */
  const fromParts = async (parts: V2Part[], want: NodeId[], read: (qi: number) => V2PartData | Promise<V2PartData>) => {
    const wanted = new Set(want);
    const qis = new Set<number>();
    parts.forEach((pt, qi) => { if (pt.ids.some((x) => wanted.has(x))) qis.add(qi); });
    for (const qi of qis) for (const n of (await read(qi)).nodes) if (wanted.has(n.id)) out.set(n.id, n);
  };
  for (const [p, want] of byPage) {
    const e = live.pages.get(p);
    if (e) {
      const nodes = nodesMap(e.ydoc), moved = movedMap(e.ydoc);
      for (const id of want) { const m = nodes.get(id); if (m && !moved.has(id)) out.set(id, readYNode(m)); }
    } else if (isStoredClean(live, stored, p)) {
      const sp = stored.byId.get(p)!;
      const saved = stored.saved;
      if (saved?.document.nodes[sp.id]) { for (const id of want) { const n = saved.document.nodes[id]; if (n) out.set(id, clientNode(n)); } }
      else await fromParts(sp.parts, want, (qi) => storedPart(a.files, live.fileId, stored.m, storedIndex.get(p)!, qi));
    } else {
      const snap = await a.snapshot?.(p);
      if (!snap || live.pages.has(p)) return undefined;
      await fromParts(snap.header.parts, want, (qi) => snap.part(qi));
    }
  }
  return out;
}

/**
 * Knotenzahl je Seite wie im zusammengesetzten Live-Dokument: Teilbaum unter der Seite ohne den Seitenknoten (Strang AJ,
 * `get_dump` erster Abschnitt der ganzen Datei). Aus den Teilen, ohne Knoten zu lesen: unveränderte Seiten laut
 * Manifest, geladene über die Elternverweise, geänderte aus dem Kopf ihres Abbilds; der Rest-Teil (Knoten ohne Weg zur
 * Seite) zählt nicht. Nur eine geänderte Seite ohne Abbild wird einmal ganz gelesen. Dazu der Kopf.
 * undefined: Änderungsstand unbekannt bzw. keine Ablage v2.
 */
export async function livePageCounts(a: PagedAccess): Promise<{ head: MoqliDocument; counts: Map<NodeId, number> } | undefined> {
  const stored = await storedPages(a);
  if (!stored) return undefined;
  const head = fromYDoc(a.live.head.ydoc);
  const { pages, loadPart } = await liveManifest(a, stored, head, new Set(a.pages()));
  const counts = new Map<NodeId, number>();
  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i]!;
    const subtree = pg.parts.filter((pt) => pt.id !== pg.id);
    if (subtree.length || pg.parts.length !== 1 || !pg.nodeCount) { counts.set(pg.id, subtree.reduce((s, pt) => s + pt.ids.length, 0)); continue; }
    // ganz gelesene Seite (ein Teil mit allen Knoten): Teilbaum über die Elternverweise zählen
    const { nodes } = await loadPart(i, 0);
    const kids = new Map<NodeId, NodeId[]>();
    for (const n of nodes) if (n.parentId) { const l = kids.get(n.parentId); if (l) l.push(n.id); else kids.set(n.parentId, [n.id]); }
    const seen = new Set<NodeId>();
    const stack = [...(kids.get(pg.id) ?? [])];
    while (stack.length) { const x = stack.pop()!; if (seen.has(x)) continue; seen.add(x); for (const c of kids.get(x) ?? []) stack.push(c); }
    counts.set(pg.id, seen.size);
  }
  return { head, counts };
}

/** Zähler für Tests und Messungen: Seitenpakete des Live-Stands bzw. Rückfälle (Änderungsstand unbekannt) */
export const livePackageStats = { packages: 0, fallbacks: 0 };

/** Anfrage für ein Seitenpaket des Live-Stands: ganze Seiten und/oder Teilbäume einzelner Knoten (samt Hülle) */
export interface LivePackageRequest {
  pages?: NodeId[];
  /** Teilbäume dieser Knoten (wie `extraRoots` von `pagePackage`) */
  nodes?: NodeId[];
  /** ganze Seiten dieser Knoten (Seite laut Index; eine Seiten-ID steht für sich selbst) */
  pagesOf?: NodeId[];
  /**
   * zusätzlich alle Knoten der Datei, für die `test` gilt – nur die Knoten selbst, ohne Teilbaum und Eltern (z. B.
   * gebundene Knoten für Bindungs-Folgen). `key` benennt den Filter: Treffer unveränderter Seiten werden je Version
   * gemerkt (nur für Filter mit wenigen Treffern).
   */
  keep?: { key: string; test: (n: Node) => boolean };
  /** benutzte Komponenten in Sets mit allen Varianten (`pagePackage`-Option, Strang V: Code erzeugen, Code Connect) */
  fullSets?: boolean;
}

/**
 * Seitenpaket des Live-Stands (docs/19 Phase 4, Strang S): Kopf (Wurzel, alle Seitenknoten flach, Tabellen), die
 * angefragten Seiten bzw. Teilbäume samt Abhängigkeitshülle – wie `pagePackage` auf dem ganzen Live-Dokument
 * (`document()`), aber ohne es zusammenzusetzen, ohne den gespeicherten Stand ganz zu laden und ohne Seiten-Docs zu
 * laden. Quellen je Seite wie bei `liveManifest`: geladenes Doc (nur nötige Teile), unveränderte Seite aus der Ablage v2
 * (nur die nötigen Teile, gemerkt je Prüfsumme), geänderte nicht geladene Seiten aus ihrem Abbild bzw. einmal gelesen
 * (nur die, die Seite bzw. Hülle laut Index brauchen). Knoten werden mit Merkspeichern geteilt – nie verändern.
 * Knoten werden über den Index ihrer Seite zugeordnet; unbekannte IDs fehlen im Paket (wie im ganzen Dokument).
 * undefined: Änderungsstand unbekannt bzw. keine Ablage v2 (dann `document()`).
 */
export async function livePackage(a: PagedAccess, index: ComponentUsageIndex, req: LivePackageRequest): Promise<PartialDocument | undefined> {
  const stored = await storedPages(a);
  if (!stored) { livePackageStats.fallbacks++; return undefined; }
  livePackageStats.packages++;
  const { live } = a;
  const head = fromYDoc(live.head.ydoc);
  const isPage = (p: NodeId) => head.nodes[p]?.type === "page" && head.nodes[p]!.parentId === head.rootId;
  // Adressen in Instanzen („Instanz;Pfad“): die Instanz zählt (ihre Hülle bringt die Komponente mit)
  const top = (id: string) => id.split(";")[0]!;
  const pageIds = [...new Set([...(req.pages ?? []), ...(req.pagesOf ?? []).map((id) => (isPage(top(id)) ? top(id) : index.pageOf(top(id)) ?? ""))])].filter(isPage);
  const nodeIds = [...new Set((req.nodes ?? []).map(top))].filter((id) => !!head.nodes[id] || index.pageOf(id) !== undefined);
  // Seiten, deren Inhalt das Paket braucht: angefragte, die der Knoten und alles, worauf sie (transitiv) verweisen
  const want = new Set<NodeId>(pageIds);
  for (const id of nodeIds) { const p = index.pageOf(id); if (p) want.add(p); }
  const need = new Set<NodeId>();
  for (const p of want) for (const q of index.referencedPages(p)) need.add(q);
  const { vm, pages, lazy, loadPart } = await liveManifest(a, stored, head, need);
  const opts = req.fullSets ? { fullSets: true } : {};
  const src = await packageSource(vm, loadPart, pageIds, nodeIds, opts);
  const pkg = pagePackage(src.doc, buildChildIndex(src.doc), pageIds, nodeIds, opts);
  if (req.keep) {
    const nodes = { ...pkg.nodes };
    for (const p of a.pages()) for (const n of await mapPage(a, stored, p, `keep:${req.keep.key}`, (c) => Object.values(c.nodes).filter(req.keep!.test))) nodes[n.id] ??= n;
    pkg.nodes = nodes;
  }
  // Knotenzahlen je Seite wie im ganzen Dokument (geladene/gelesene Seiten gezählt, übrige laut Manifest)
  const counts: Record<NodeId, number> = {};
  pages.forEach((p, i) => { if (!lazy.has(i)) counts[p.id] = p.nodeCount; });
  return { ...pkg, partial: { pages: pkg.partial?.pages ?? pageIds, nodeCounts: counts } };
}

