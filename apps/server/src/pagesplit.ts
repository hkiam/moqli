/**
 * Aufteilen eines Dokuments in Kopf + Seiten-Y.Docs für den seitenweisen Live-Stand (docs/19a, docs/19 Phase 3,
 * Strang L) – außerhalb des Hauptthreads.
 *
 * Das Aufteilen einer 100k-Datei kostet mehrere Sekunden reine Rechenzeit (Einlesen, Y.Doc je Seite, Kodieren,
 * Packen). Im Hauptthread blockierte das die Ereignisschleife für alle Nutzer (gemessen bis 2,5 s, ohne v1-Kopie bis 5 s).
 * `splitLive` rechnet deshalb als reiner Generator: Er liefert die fertig kodierten und gepackten Stände je Seite, dann
 * Kopf und Nutzungsindex, zuletzt die Hülle der Startseite. `runSplit` führt ihn in einem eigenen Worker-Thread aus
 * (eigener Heap; ein Speicherüberlauf beendet nur den Worker) bzw. – in Tests oder als Rückfall – im Hauptthread mit
 * Abgabe an die Ereignisschleife nach jeder Nachricht. Der Hauptthread schreibt nur noch Blobs und die DB.
 *
 * Quellen:
 *   - `v2`: Manifest + Seiten-Blobs der Ablage v2 – Seite für Seite, ohne das ganze Dokument zu parsen oder
 *     (ohne v1-Kopie) im Hauptthread zusammenzusetzen,
 *   - `client`: gepacktes Browser-Dokument (Dateien ohne Manifest),
 *   - `v1live`: bisheriger Live-Stand als ein Y.Doc (Basisstand + Updates) – wird erst festgeschrieben (`v1base`),
 *   - `paged`: seitenweiser Live-Stand einer älteren Modellversion (Kopf + Seiten, jeweils Basisstand + Updates).
 *
 * Gleiche Eingabe und gleicher Seed ergeben byte-gleiche Stände wie `planPageSplit` im Hauptthread (Test
 * `seiten-aufteilen.test.ts`); aus der Ablage v2 entstehen inhaltsgleiche Docs (Schlüsselreihenfolge kann abweichen).
 */
import { Worker } from "node:worker_threads";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  ComponentUsageIndex, fromYDoc, joinPageDocs, migrateDocument, migrateYDoc, MODEL_VERSION, newHeadDoc, pageClosureOf,
  planPageSplit, Y,
  type MoqliDocument, type Node, type NodeId, type PageContent,
} from "@moqli/model";
import { encodeIndexSync } from "./liveindex.ts";
import { documentOf, PageBlob, type ManifestV2 } from "./storagev2.ts";

/** Basisstand (gzip) und Updates eines Y.Docs, wie sie in Ablage und `live_updates` liegen */
export interface RawDoc { base?: Uint8Array | undefined; updates: Uint8Array[] }

export type SplitSource =
  | { kind: "v2"; manifest: ManifestV2; /** Prüfsumme → Seiten-Blob (gzip) */ pages: Record<string, Uint8Array> }
  | { kind: "client"; gz: Uint8Array }
  | { kind: "v1live"; doc: RawDoc }
  | { kind: "paged"; head: RawDoc; pages: { pageId: NodeId; doc?: RawDoc | undefined }[] };

export interface SplitTask {
  source: SplitSource;
  /**
   * Nur Ablage v2, für parallele Worker: `only` = nur diese Seiten-Docs bauen (keine Kopf-/Index-/Hüllennachrichten),
   * `skip` = diese Seiten-Docs nicht bauen (rechnet ein anderer Worker), sonst alles.
   */
  pages?: { only?: NodeId[] | undefined; skip?: NodeId[] | undefined } | undefined;
  /** Seed der Umwandlung (reproduzierbare Client-IDs, siehe `planPageSplit`) */
  seed: string;
  /** Dokumente älterer Modellversion als 5 brauchen die Geometrie aus dem Volldokument – das kann nur der Hauptthread */
  legacyGeometry?: boolean;
  /** Seiten-Docs im kompakten Knotenformat (compactnodes.ts, Schalter MOQLI_COMPACT_PAGES, Strang R) */
  compact?: boolean;
}

export type SplitMessage =
  /** Hauptthread rechnet selbst (ältere Modellversion mit Geometrie aus dem Volldokument) */
  | { t: "legacy" }
  /** `v1live`: festgeschriebener Basisstand des bisherigen Datei-Y.Docs (vor dem Aufteilen ablegen) */
  | { t: "v1base"; gz: Uint8Array; encoded: number }
  | { t: "page"; pageId: NodeId; gz: Uint8Array; encoded: number }
  /** `closurePage`: Seite, deren Hülle zuletzt folgt (wie der Browser sie zuerst öffnet) */
  | { t: "head"; state: Uint8Array; gz: Uint8Array; closurePage?: NodeId | undefined }
  /** Inhalt von `files/<id>/live/index.json.gz` (gzip) */
  | { t: "index"; gz: Uint8Array }
  | { t: "closure"; pageId: NodeId; json: Uint8Array };

/** Kopie mit eigenem Speicher: Node-Buffer teilen sich oft einen Pool, der sich nicht übertragen lässt */
const own = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);
/**
 * Stufe 1: bei der Bibliotheksseite einer 100k-Datei (≈ 100 MB Stand) 0,2 s statt 0,8 s bei ≈ 30 % mehr Bytes; die
 * Basisstände sind ohnehin Zwischenstände (Verdichten schreibt sie neu)
 */
const gz = (b: Uint8Array) => own(gzipSync(b, { level: 1 }));
const enc = new TextEncoder();

/** Y.Doc aus Basisstand und Updates (Herkunft „load“ wie `LiveDocs.readDoc`) */
function readRaw(r: RawDoc): Y.Doc {
  const yd = new Y.Doc();
  if (r.base) Y.applyUpdate(yd, gunzipSync(r.base), "load");
  for (const u of r.updates) Y.applyUpdate(yd, u, "load");
  return yd;
}

/** Was der Browser zuerst öffnet (livesync.ts `LiveSession.open` ohne gewünschte Seite) */
function startPage(pageIds: NodeId[], nodeOf: (id: NodeId) => Node | undefined): NodeId | undefined {
  return pageIds.find((id) => !nodeOf(id)?.internal) ?? pageIds[0];
}

/** Knoten wie `readYNode` sie aus dem Seiten-Doc liest (Pflichtlisten ergänzt) – für die Hülle */
const asRead = (n: Node): Node => (Array.isArray(n.fills) && Array.isArray(n.effects) ? n : { ...n, fills: Array.isArray(n.fills) ? n.fills : [], effects: Array.isArray(n.effects) ? n.effects : [] });
const pageContent = (c: { nodes: Node[]; paths: Record<string, string> }): PageContent => {
  const nodes: Record<NodeId, Node> = {};
  for (const n of c.nodes) nodes[n.id] = asRead(n);
  return { nodes, paths: c.paths };
};

/** Seiten-Doc kodieren und freigeben */
function pageMessage(pageId: NodeId, pd: Y.Doc): SplitMessage {
  const state = Y.encodeStateAsUpdate(pd);
  pd.destroy();
  return { t: "page", pageId, gz: gz(state), encoded: state.length };
}

function* finish(head: Y.Doc, index: ComponentUsageIndex, closurePage: NodeId | undefined, read: (pageId: NodeId) => PageContent | undefined): Generator<SplitMessage> {
  const state = own(Y.encodeStateAsUpdate(head));
  // Index wie `LiveDocs.saveIndex` direkt nach dem Aufteilen (keine Updates: seq 0)
  const indexGz = own(encodeIndexSync(0, index));
  yield { t: "head", state, gz: gz(state), closurePage };
  yield { t: "index", gz: indexGz };
  if (closurePage === undefined) return;
  // Pfade wie `leanClosure` (Strang T): ohne die der Seite selbst
  const pkg = pageClosureOf({ headDoc: fromYDoc(head), index, read, pageId: closurePage, ownPaths: false });
  yield { t: "closure", pageId: closurePage, json: own(enc.encode(JSON.stringify(pkg))) };
}

/** Ganzes Dokument aufteilen (wie bisher `LiveDocs.splitAndStore`) */
function* splitWhole(doc: MoqliDocument, seed: string, compact = false): Generator<SplitMessage> {
  const plan = planPageSplit(doc, { seed, compact });
  const index = new ComponentUsageIndex();
  for (const pid of plan.pageIds) {
    // Index aus den Knoten wie gelesen (gleich wie `setPage` am Seiten-Doc, ohne es erneut zu lesen)
    index.setPageNodes(pid, plan.content(pid).nodes);
    yield pageMessage(pid, plan.page(pid));
  }
  const closurePage = startPage(plan.pageIds, (id) => doc.nodes[id]);
  yield* finish(plan.head(), index, closurePage, (pid) => pageContent(plan.content(pid)));
}

/**
 * Aus der Ablage v2 Seite für Seite: je Seite nur ihr Blob, das Seiten-Doc entsteht wie bei `planPageSplit` auf dem
 * ganzen Dokument (gleiche Knoten in gleicher Reihenfolge, gleiche Pfade), der Kopf aus Manifest, Seitenknoten, losen
 * Knoten und den Pfaden, die keine Seite benutzt.
 */
function* splitV2(m: ManifestV2, blobs: Record<string, Uint8Array>, seed: string, sel: SplitTask["pages"] = {}, compact = false): Generator<SplitMessage> {
  const only = sel.only && new Set(sel.only), skip = new Set(sel.skip ?? []);
  const blob = (sha: string) => {
    const b = blobs[sha];
    if (!b) throw new Error(`Seite ${sha.slice(0, 12)} fehlt`);
    return new PageBlob(gunzipSync(b));
  };
  if ((m.head.modelVersion ?? 0) < MODEL_VERSION) {
    // ältere Modellversion: Anheben braucht das ganze Dokument
    const nodes: Record<NodeId, Node> = { [m.root.id]: m.root };
    const paths: Record<string, string> = {};
    for (const p of m.pages) {
      nodes[p.id] = p.node;
      const b = blob(p.sha);
      for (let i = 0; i < b.parts; i++) { const part = b.part(i); for (const n of part.nodes) nodes[n.id] = n; Object.assign(paths, part.paths); }
    }
    for (const n of m.loose) nodes[n.id] = n;
    Object.assign(paths, m.paths);
    if (!only) yield* splitWhole(migrateDocument(documentOf(m, nodes, paths)), seed, compact);
    return;
  }
  const index = new ComponentUsageIndex();
  // Reihenfolge wie im zusammengesetzten Dokument (`assembleDocument`): Wurzel, je Seite Seitenknoten und Teile, lose Knoten
  const headNodes: Record<NodeId, Node> = { [m.root.id]: m.root };
  const allPaths: Record<string, string> = {};
  const used = new Set<string>();
  const stats: [NodeId, number][] = [];
  const contents = new Map<NodeId, PageContent>();
  const pageIds: NodeId[] = [];
  for (const p of m.pages) {
    headNodes[p.id] = p.node;
    if (only && !only.has(p.id)) continue;
    const b = blob(p.sha);
    const nodes: Record<NodeId, Node> = {};
    const partPaths: Record<string, string> = {};
    for (let i = 0; i < b.parts; i++) { const part = b.part(i); for (const n of part.nodes) nodes[n.id] = n; Object.assign(partPaths, part.paths); }
    Object.assign(allPaths, partPaths);
    if (p.node.type !== "page") { Object.assign(headNodes, nodes); continue; } // kein Seitenknoten: Teilbaum gehört zum Kopf
    pageIds.push(p.id);
    // Teil-Dokument aus Wurzel, Seite und ihrem Teilbaum: `planPageSplit` baut daraus dasselbe Seiten-Doc
    const plan = planPageSplit(documentOf(m, { [m.root.id]: m.root, [p.id]: p.node, ...nodes }, { ...m.paths, ...partPaths }), { seed, compact });
    const c = plan.content(p.id);
    for (const k of Object.keys(c.paths)) used.add(k);
    stats.push([p.id, c.nodes.length]);
    if (!only) { contents.set(p.id, pageContent(c)); index.setPageNodes(p.id, c.nodes); }
    if (!skip.has(p.id)) yield pageMessage(p.id, plan.page(p.id));
  }
  if (only) return;
  for (const n of m.loose) headNodes[n.id] = n;
  Object.assign(allPaths, m.paths);
  // Pfade, die nur Figma-Rohdaten benutzen (Vollform), liegen in Seiten-Blobs, gehören aber wie bisher zum Kopf
  const headPaths: Record<string, string> = {};
  for (const [k, v] of Object.entries(allPaths)) if (!used.has(k)) headPaths[k] = v;
  const head = newHeadDoc(documentOf(m, headNodes, headPaths), stats, seed, compact);
  yield* finish(head, index, startPage(pageIds, (id) => headNodes[id]), (pid) => contents.get(pid));
}

/** Aufteilen als Folge von Nachrichten (siehe Dateikopf); läuft im Worker oder im Hauptthread */
export function* splitLive(task: SplitTask): Generator<SplitMessage> {
  const src = task.source;
  if (src.kind === "v2") {
    if (task.legacyGeometry && (src.manifest.head.modelVersion ?? 0) < 5) { yield { t: "legacy" }; return; }
    yield* splitV2(src.manifest, src.pages, task.seed, task.pages, !!task.compact);
    return;
  }
  if (src.kind === "client") {
    const stored = JSON.parse(gunzipSync(src.gz).toString("utf8")) as MoqliDocument;
    if (task.legacyGeometry && (stored.modelVersion ?? 0) < 5) { yield { t: "legacy" }; return; }
    yield* splitWhole(migrateDocument(stored), task.seed, !!task.compact);
    return;
  }
  if (src.kind === "v1live") {
    // wie `loadV1` + `v1ToPaged`: Modellversion anheben, festschreiben, dann aufteilen
    const yd = readRaw(src.doc);
    const was = (yd.getMap<unknown>("meta").get("modelVersion") as number | undefined) ?? 0;
    if (task.legacyGeometry && was < 5) { yd.destroy(); yield { t: "legacy" }; return; }
    migrateYDoc(yd);
    const state = Y.encodeStateAsUpdate(yd);
    yield { t: "v1base", gz: gz(state), encoded: state.length };
    const doc = fromYDoc(yd);
    yd.destroy();
    yield* splitWhole(doc, task.seed, !!task.compact);
    return;
  }
  // seitenweiser Stand älterer Modellversion: zusammensetzen (wie `LiveDocs.joined`), anheben, neu aufteilen
  const head = readRaw(src.head);
  const pages = src.pages.map(({ pageId, doc }) => [pageId, doc ? readRaw(doc) : new Y.Doc()] as [NodeId, Y.Doc]);
  const doc = joinPageDocs(head, pages);
  head.destroy();
  for (const [, d] of pages) d.destroy();
  yield* splitWhole(migrateDocument(doc), task.seed, !!task.compact);
}

// ---------- Ausführen ----------

export interface SplitRunOptions {
  /** im Worker-Thread rechnen (Server); sonst im Hauptthread mit Abgabe nach jeder Nachricht (Tests, Rückfall) */
  worker: boolean;
  /** Heap-Grenze des Workers (MB) */
  memoryMb?: number | undefined;
  log?: ((msg: string, err?: unknown) => void) | undefined;
}

const tick = () => new Promise<void>((r) => setImmediate(r));

/** Im Hauptthread: Generator Schritt für Schritt, zwischen den Nachrichten an die Ereignisschleife abgeben */
async function* runInline(task: SplitTask): AsyncGenerator<SplitMessage> {
  await tick();
  for (const m of splitLive(task)) { yield m; await tick(); }
}

/** Läuft der Prozess schon mit tsx (Server, CLI)? Sonst (Vitest) lädt der Worker tsx selbst. */
const hasTsx = () => [...process.execArgv, process.env["NODE_OPTIONS"] ?? ""].some((a) => /tsx/.test(a));

/** Worker-Thread als Nachrichtenquelle; Abbruch (`return`) beendet den Worker */
async function* runWorker(task: SplitTask, opts: SplitRunOptions, signal?: AbortSignal): AsyncGenerator<SplitMessage> {
  const w = new Worker(new URL("./pagesplitworker.ts", import.meta.url), {
    workerData: task,
    ...(hasTsx() ? {} : { execArgv: [...process.execArgv, "--import", "tsx"] }),
    ...(opts.memoryMb ? { resourceLimits: { maxOldGenerationSizeMb: opts.memoryMb } } : {}),
  });
  signal?.addEventListener("abort", () => void w.terminate());
  const queue: SplitMessage[] = [];
  let failure: Error | undefined;
  let ended = false;
  let wake: (() => void) | undefined;
  const poke = () => { const f = wake; wake = undefined; f?.(); };
  w.on("message", (m: SplitMessage | { t: "done" }) => { if (m.t === "done") ended = true; else queue.push(m); poke(); });
  w.once("error", (e: Error & { code?: string }) => {
    failure = e.code === "ERR_WORKER_OUT_OF_MEMORY" ? new Error(`zu wenig Arbeitsspeicher zum Aufteilen in Seiten (Grenze ${opts.memoryMb} MB, einstellbar mit MOQLI_IMPORT_MEMORY_MB)`) : e;
    poke();
  });
  w.once("exit", (code) => { if (!ended && !failure) failure = new Error(`Aufteilen in Seiten abgebrochen (Code ${code})`); ended = true; poke(); });
  try {
    for (;;) {
      if (queue.length) { yield queue.shift()!; continue; }
      if (failure) throw failure;
      if (ended) return;
      await new Promise<void>((r) => { wake = r; });
    }
  } finally {
    void w.terminate();
  }
}

/**
 * Mehrere Worker (große Dateien, Ablage v2): Der erste rechnet Kopf, Index und Hülle (er liest dafür alle Seiten, baut
 * aber nur die ihm zugeteilten Seiten-Docs), die übrigen bauen nur ihre Seiten-Docs. Seiten kommen, sobald sie fertig
 * sind; Kopf, Index und Hülle erst, wenn alle anderen Worker fertig sind – nach `index` ist also alles abgelegt.
 */
async function* runParallel(tasks: SplitTask[], opts: SplitRunOptions): AsyncGenerator<SplitMessage> {
  const stop = new AbortController();
  type Step = { i: number; r: IteratorResult<SplitMessage> };
  const its = tasks.map((t) => runWorker(t, opts, stop.signal));
  const pending = new Map<number, Promise<Step>>();
  const pull = (i: number) => pending.set(i, its[i]!.next().then((r) => ({ i, r })));
  its.forEach((_, i) => pull(i));
  const held: SplitMessage[] = [];
  try {
    while (pending.size) {
      const { i, r } = await Promise.race(pending.values());
      if (r.done) {
        pending.delete(i);
        if (![...pending.keys()].some((k) => k > 0)) yield* held.splice(0);
        continue;
      }
      pull(i);
      const m = r.value;
      if (m.t === "legacy") { yield m; return; }
      if (i === 0 && (m.t === "head" || m.t === "index" || m.t === "closure") && [...pending.keys()].some((k) => k > 0)) held.push(m);
      else yield m;
    }
  } finally {
    // alle Worker beenden; noch wartende Schritte enden dann mit „abgebrochen“ – das interessiert hier nicht mehr
    stop.abort();
    for (const p of pending.values()) p.catch(() => {});
  }
}

/** Standardzahl der Worker je Aufteilung (MOQLI_SPLIT_WORKERS; 1 = ein Worker) */
export const SPLIT_WORKERS = Math.max(1, Number(process.env["MOQLI_SPLIT_WORKERS"]) || 2);

/**
 * Seiten auf Worker verteilen (größte zuerst auf den am wenigsten belasteten). Der erste Worker liest ohnehin alle
 * Seiten (Index, Hülle) und startet deshalb mit einem Vorlauf von 40 % der Knoten. Liefert je Worker die Seiten, deren
 * Seiten-Docs er baut; bei kleinen Dateien bzw. älterer Modellversion nur einen Worker.
 */
export function planWorkers(m: ManifestV2, workers: number): NodeId[][] | undefined {
  if (workers < 2 || (m.head.modelVersion ?? 0) < MODEL_VERSION) return undefined;
  const pages = m.pages.filter((p) => p.node.type === "page");
  const total = pages.reduce((s, p) => s + p.nodeCount, 0);
  if (total < 10_000) return undefined;
  const bins = Array.from({ length: workers }, (_, i) => ({ load: i === 0 ? total * 0.4 : 0, pages: [] as NodeId[] }));
  for (const p of [...pages].sort((x, y) => y.nodeCount - x.nodeCount)) {
    const b = bins.reduce((x, y) => (y.load < x.load ? y : x));
    b.load += p.nodeCount;
    b.pages.push(p.id);
  }
  return bins.some((b, i) => i > 0 && b.pages.length) ? bins.map((b) => b.pages) : undefined;
}

/** Aufteilen ausführen: Nachrichten in der Reihenfolge des Generators (bei mehreren Workern Seiten in Ankunftsreihenfolge) */
export function runSplit(task: SplitTask, opts: SplitRunOptions & { workers?: number | undefined }): AsyncGenerator<SplitMessage> {
  if (!opts.worker) return runInline(task);
  const src = task.source;
  const plan = src.kind === "v2" ? planWorkers(src.manifest, opts.workers ?? SPLIT_WORKERS) : undefined;
  if (!plan || src.kind !== "v2") return runWorker(task, opts);
  const helpers = plan.slice(1).filter((ids) => ids.length);
  const blobsOf = (ids: NodeId[]) => {
    const want = new Set(ids);
    const out: Record<string, Uint8Array> = {};
    for (const p of src.manifest.pages) if (want.has(p.id)) out[p.sha] = src.pages[p.sha]!;
    return out;
  };
  return runParallel([
    { ...task, pages: { skip: helpers.flat() } },
    ...helpers.map((ids) => ({ ...task, source: { ...src, pages: blobsOf(ids) }, pages: { only: ids } })),
  ], opts);
}
