/**
 * Aufteilen in Seiten-Y.Docs außerhalb des Hauptthreads (pagesplit.ts, docs/19 Phase 3, Strang L): Jede Quelle (Browser-
 * Dokument, Ablage v2, alter Live-Stand, seitenweiser Live-Stand) und jede Ausführung (Hauptthread, ein Worker, mehrere
 * Worker) ergibt dieselben Seiten-Docs, denselben Kopf, denselben Index und dieselbe Hülle wie das bisherige Aufteilen
 * mit `planPageSplit` im Hauptthread – bei gleichem Seed byte-gleich.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ComponentUsageIndex, fromYDoc, hullPaths, migrateDocument, packGlyphs, pageClosure, pageStatsMap, pathsMap, planPageSplit, readPageNodes, toYDoc, Y,
  type MoqliDocument, type NodeId,
} from "@moqli/model";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { clientDocumentGz } from "../src/documents.ts";
import { importMoqli } from "../src/moqli-file.ts";
import { planWorkers, runSplit, splitLive, type SplitMessage, type SplitSource, type SplitTask } from "../src/pagesplit.ts";
import { assembleDocument, PageBlob, splitDocument } from "../src/storagev2.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const canon = (d: unknown) => JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));
const SEED = "datei@3";

interface Result { pages: Map<NodeId, Uint8Array>; head: Uint8Array; index: unknown; closure?: { pageId: NodeId; nodes: unknown[]; paths: unknown } }

/** bisheriges Aufteilen (`LiveDocs.splitAndStore` vor Strang L) */
function reference(doc: MoqliDocument, seed = SEED): Result {
  const plan = planPageSplit(doc, { seed });
  const index = new ComponentUsageIndex();
  const docs = new Map<NodeId, Y.Doc>();
  const pages = new Map<NodeId, Uint8Array>();
  for (const pid of plan.pageIds) {
    const pd = plan.page(pid);
    pages.set(pid, Y.encodeStateAsUpdate(pd));
    index.setPage(pid, pd);
    docs.set(pid, pd);
  }
  const head = plan.head();
  const start = plan.pageIds.find((id) => !doc.nodes[id]?.internal) ?? plan.pageIds[0]!;
  const c = pageClosure({ head, index, load: (pid) => docs.get(pid), pageId: start });
  // seit Strang T ohne die Pfade der eigenen Seite (die stehen im Seiten-Doc)
  const closure = { pageId: start, nodes: c.nodes, paths: hullPaths(c.nodes, doc, c.paths) };
  return { pages, head: Y.encodeStateAsUpdate(head), index: index.toJSON(), closure };
}

function collect(msgs: Iterable<SplitMessage>): Result {
  const r: Result = { pages: new Map(), head: new Uint8Array(), index: undefined };
  for (const m of msgs) {
    if (m.t === "page") { expect(r.pages.has(m.pageId)).toBe(false); r.pages.set(m.pageId, gunzipSync(m.gz)); expect(r.pages.get(m.pageId)!.length).toBe(m.encoded); }
    else if (m.t === "head") { r.head = m.state; expect(gunzipSync(m.gz)).toEqual(Buffer.from(m.state)); }
    else if (m.t === "index") {
      // abgelegte Form in Abschnitten (liveindex.ts, Strang T): Kopfzeile, dann je Zeile Einträge
      const [h, ...lines] = gunzipSync(m.gz).toString("utf8").split("\n");
      expect(JSON.parse(h!)).toMatchObject({ v: 2, seq: 0 });
      const ix = new ComponentUsageIndex();
      for (const l of lines) ix.putEntries(JSON.parse(l));
      r.index = ix.toJSON();
    }
    else if (m.t === "closure") r.closure = { pageId: m.pageId, ...(JSON.parse(Buffer.from(m.json).toString("utf8")) as { nodes: unknown[]; paths: unknown }) };
  }
  return r;
}
async function collectAsync(it: AsyncIterable<SplitMessage>): Promise<Result> {
  const all: SplitMessage[] = [];
  for await (const m of it) all.push(m);
  return collect(all);
}

const ydoc = (state: Uint8Array) => { const d = new Y.Doc(); Y.applyUpdate(d, state); return d; };
/** Inhalt eines Seiten-Docs bzw. Kopfs (Reihenfolge egal) */
const pageView = (state: Uint8Array) => { const d = ydoc(state); return canon({ meta: d.getMap("meta").toJSON(), nodes: readPageNodes(d), paths: pathsMap(d).toJSON() }); };
const headView = (state: Uint8Array) => { const d = ydoc(state); return canon({ doc: fromYDoc(d), stats: pageStatsMap(d).toJSON(), meta: d.getMap("meta").toJSON() }); };
const closureView = (c: Result["closure"]) => c && canon({ pageId: c.pageId, nodes: [...c.nodes].sort((a, b) => ((a as { id: string }).id < (b as { id: string }).id ? -1 : 1)), paths: c.paths });

function expectBytesEqual(a: Result, b: Result) {
  // parallele Worker liefern Seiten in Ankunftsreihenfolge
  expect([...a.pages.keys()].sort()).toEqual([...b.pages.keys()].sort());
  for (const [pid, s] of a.pages) expect(Buffer.from(b.pages.get(pid)!).equals(Buffer.from(s)), `Seite ${pid}`).toBe(true);
  expect(Buffer.from(b.head).equals(Buffer.from(a.head))).toBe(true);
  expect(b.index).toEqual(a.index);
  expect(closureView(b.closure)).toEqual(closureView(a.closure));
}
function expectSameContent(a: Result, b: Result) {
  expect([...b.pages.keys()].sort()).toEqual([...a.pages.keys()].sort());
  for (const [pid, s] of a.pages) expect(pageView(b.pages.get(pid)!), `Seite ${pid}`).toEqual(pageView(s));
  expect(headView(b.head)).toEqual(headView(a.head));
  expect(b.index).toEqual(a.index);
  expect(closureView(b.closure)).toEqual(closureView(a.closure));
}

/** wie der Server das gespeicherte Browser-Dokument liest (`newPaged`) */
const fromClientGz = (gz: Uint8Array) => migrateDocument(JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument);

function v2Source(doc: MoqliDocument): Extract<SplitSource, { kind: "v2" }> {
  const s = splitDocument(doc, { ext: false });
  return { kind: "v2", manifest: s.manifest, pages: Object.fromEntries(s.pages.map((p) => [p.sha, gzipSync(p.bytes)])) };
}
async function assembled(src: Extract<SplitSource, { kind: "v2" }>): Promise<MoqliDocument> {
  const d = await assembleDocument(src.manifest, { page: async (sha) => new PageBlob(gunzipSync(src.pages[sha]!)), ext: async () => ({}) }, "client");
  // wie `readClientDocument` ohne v1-Kopie: gepackt serialisiert, dann wie in `newPaged` gelesen
  return fromClientGz(gzipSync(JSON.stringify(packGlyphs(d))));
}

describe("Aufteilen in Seiten-Y.Docs außerhalb des Hauptthreads (Strang L)", () => {
  const small = generateBigfile({ nodes: 3000, seed: 3 }).doc;
  const big = generateBigfile({ nodes: 12_000, seed: 5 }).doc;

  it("Browser-Dokument: byte-gleich zum bisherigen Aufteilen (Seiten, Kopf, Index, Hülle der Startseite)", () => {
    const gz = clientDocumentGz(small);
    const ref = reference(fromClientGz(gz));
    expect(ref.pages.size).toBeGreaterThan(2);
    expect(ref.closure!.nodes.length).toBeGreaterThan(0);
    expectBytesEqual(ref, collect(splitLive({ source: { kind: "client", gz }, seed: SEED })));
  });

  it("Ablage v2 Seite für Seite: byte-gleich zum zusammengesetzten Dokument, inhaltsgleich zum Original", async () => {
    const src = v2Source(small);
    const got = collect(splitLive({ source: src, seed: SEED }));
    expectBytesEqual(reference(await assembled(src)), got);
    expectSameContent(reference(fromClientGz(clientDocumentGz(small))), got);
  });

  it("alter Live-Stand (ein Y.Doc mit Updates) und seitenweiser Stand ergeben dasselbe", () => {
    const doc = fromClientGz(clientDocumentGz(small));
    const ref = reference(fromYDoc(toYDoc(doc)));
    const yd = toYDoc(doc);
    const base = gzipSync(Y.encodeStateAsUpdate(yd));
    const sv = Y.encodeStateVector(yd);
    yd.getMap<Y.Map<unknown>>("nodes").get(doc.rootId)!.set("name", "geändert");
    const upd = Y.encodeStateAsUpdate(yd, sv);
    const v1 = collect(splitLive({ source: { kind: "v1live", doc: { base, updates: [upd] } }, seed: SEED }));
    expect(readHeadNode(v1.head, doc.rootId)).toBe("geändert");
    expectSameContent(reference(fromYDoc(yd)), v1);
    // seitenweiser Stand (Kopf + Seiten aus dem bisherigen Aufteilen) setzt sich zusammen und teilt sich gleich auf
    const paged = collect(splitLive({
      source: { kind: "paged", head: { base: gzipSync(ref.head), updates: [] }, pages: [...ref.pages].map(([pageId, s]) => ({ pageId, doc: { base: gzipSync(s), updates: [] } })) },
      seed: SEED,
    }));
    expectSameContent(ref, paged);
  });

  it("Worker: ein und mehrere Worker liefern dasselbe wie der Hauptthread", async () => {
    const src = v2Source(big);
    const plan = planWorkers(src.manifest, 3)!;
    expect(plan).toBeDefined();
    expect(plan.flat().sort()).toEqual(src.manifest.pages.filter((p) => p.node.type === "page").map((p) => p.id).sort());
    const inline = await collectAsync(runSplit({ source: src, seed: SEED }, { worker: false }));
    const task: SplitTask = { source: src, seed: SEED };
    expectBytesEqual(inline, await collectAsync(runSplit(task, { worker: true, workers: 1 })));
    expectBytesEqual(inline, await collectAsync(runSplit(task, { worker: true, workers: 3 })));
    // Browser-Dokument im Worker
    const gz = clientDocumentGz(big);
    expectBytesEqual(reference(fromClientGz(gz)), await collectAsync(runSplit({ source: { kind: "client", gz }, seed: SEED }, { worker: true })));
  }, 120_000);

  it("Worker-Fehler kommt beim Aufrufer an (kaputte Quelle)", async () => {
    await expect(collectAsync(runSplit({ source: { kind: "client", gz: gzipSync("kein json") }, seed: SEED }, { worker: true }))).rejects.toThrow();
  }, 60_000);
});

function readHeadNode(state: Uint8Array, id: string) {
  return ydoc(state).getMap<Y.Map<unknown>>("nodes").get(id)?.get("name");
}

describe("Erstes Öffnen im Server mit Worker (Strang L)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    t = await testApp({}, { splitWorker: true });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });

  it("Ablage v2 → Seiten-Docs; Hülle der Startseite kommt aus dem Aufteilen und gleicht der neu berechneten", async () => {
    const b = generateBigfile({ nodes: 12_000, seed: 9 });
    const meta = await importMoqli(t.services.db, t.services.files, ctx.projectId, ctx.ownerId, moqliFile(b), "Groß");
    const info = (await ctx.owner.put(`/api/files/${meta.id}/live/format`, { pageDocs: true })).json() as { paged: number; pages: { id: string; internal: boolean; nodes: number }[] };
    expect(info.paged).toBe(1);
    const start = info.pages.find((p) => !p.internal)!.id;
    const first = await ctx.owner.get(`/api/files/${meta.id}/closure/${encodeURIComponent(start)}`);
    expect(first.statusCode).toBe(200);
    const head = await ctx.owner.get(`/api/files/${meta.id}/sync/head`);
    expect(head.statusCode).toBe(200);
    // ganzes Dokument aus Kopf + Seiten gleicht dem gespeicherten
    const stored = fromClientGz((await t.services.files.readClientDocument(meta.id))!);
    expect(canon((await t.services.live.document(meta.id)).doc.nodes)).toEqual(canon(stored.nodes));
    // nach dem Entladen rechnet der Server die Hülle selbst aus den Seiten-Docs
    await t.services.live.unload(meta.id);
    const again = await ctx.owner.get(`/api/files/${meta.id}/closure/${encodeURIComponent(start)}`);
    const view = (r: typeof first) => { const j = r.json() as { nodes: { id: string }[]; paths: unknown }; return canon({ nodes: j.nodes.sort((x, y) => (x.id < y.id ? -1 : 1)), paths: j.paths }); };
    expect(view(first)).toEqual(view(again));
    expect((first.json() as { nodes: unknown[] }).nodes.length).toBeGreaterThan(0);
  }, 120_000);
});
