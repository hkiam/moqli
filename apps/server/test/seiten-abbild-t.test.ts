/**
 * Strang T (docs/19 Phase 5): Schlankes Abbild geänderter Seiten. Ruht eine geänderte Seite bzw. verlässt sie den
 * Speicher, legt der Server ihre Knoten zusätzlich als Teile wie in der Ablage v2 ab (livesnapshot.ts), gültig bis zum
 * nächsten Update der Seite. Lesepfade (ganzes Dokument, Seitenpaket, Hülle, Index, MCP-Lesen) lesen geänderte, nicht
 * geladene Seiten dann wie unveränderte – ohne Y.Doc. Geprüft wird:
 *   - Ergebnisse == Gesamtsicht bzw. `pageClosure`/`pagePackage` über alle Seiten-Docs (zweite Instanz, bisheriger Weg);
 *   - dabei wird keine Seite als Y.Doc gelesen (`readDoc` für Seiten) und keine geladen;
 *   - ein neues Update macht das Abbild ungültig (kein veralteter Stand), danach entsteht ein neues;
 *   - die Hülle lädt die eigene Seite nicht (Verweise aus dem Index), auch wenn Seiten der Hülle geladen sind;
 *   - Index nach einem Neustart aus dem Abbild == Index über die Seiten-Docs;
 *   - Worker und Hauptthread erzeugen dasselbe Abbild;
 *   - Formatwechsel (Strang Z, kompakt ↔ bisher) macht vorhandene Abbilder ungültig, gelesen wird der neue Stand.
 * Läuft im Standard (kompakte Seiten-Docs) und mit MOQLI_COMPACT_PAGES=0.
 */
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildChildIndex, hullPaths as modelHullPaths, ComponentUsageIndex, encodeUpdate, nodesMap, pageClosure, pagePackage,
  readYNode, setNodeFields, Y, type MoqliDocument, type Node,
} from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { LiveDocs } from "../src/livedoc.ts";
import { clearStoredResults } from "../src/livepages.ts";
import { abbildBlobKey, abbildConfig, abbildStats, readSnapshot } from "../src/livesnapshot.ts";
import { clearPackageCaches } from "../src/pagepackage.ts";
import { scopedReadOff, scopedReadOn, scopedReadStats } from "../src/scopedread.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type Client, type TestApp } from "./helpers.ts";

const canon = (d: unknown) => JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));
const byId = (nodes: Node[]) => canon([...nodes].sort((a, b) => (a.id < b.id ? -1 : 1)));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

/** Pfade der Hülle: die, die Hüllenknoten, Kopfknoten und Stile benutzen (ohne die der eigenen Seite, Strang T) */
const hullPaths = (want: { nodes: Node[]; paths: Record<string, string> }, doc: MoqliDocument) => modelHullPaths(want.nodes, doc, want.paths);

describe("Schlankes Abbild geänderter Seiten (Strang T)", () => {
  let t: TestApp;
  let c: Client;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "";
  let pages: { id: string; name: string; internal: boolean; nodeCount: number }[] = [];
  let libPage = "";
  let screen = "";
  const minBefore = abbildConfig.minBytes;
  /** Seiten, die die Instanz als Y.Doc aus Basisstand und Updates las (Lesen ohne Abbild bzw. Laden) */
  let pageReads = 0;

  const live = () => t.services.live as Internals;
  const loadedPages = () => t.services.live.stats().files.find((f) => f.fileId === fileId)?.paged?.pages ?? 0;
  /** zweite Instanz über derselben Ablage: rechnet auf dem bisherigen Weg (alle Seiten-Docs laden) */
  const reference = () => new LiveDocs({ sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub, pageDocs: "auto" }) as Internals;
  const oracle = async () => {
    const r = reference();
    const pl = await r.openPaged(fileId);
    const index = await r.ensureIndex(pl);
    await r.loadAll(pl);
    return { doc: await r.joined(pl) as MoqliDocument, index: index as ComponentUsageIndex, closure: (pageId: string) => pageClosure({ head: pl.head.ydoc, index, load: (pid: string) => pl.pages.get(pid)?.ydoc, pageId }), pagesOf: pl.pages as Map<string, { ydoc: Y.Doc }> };
  };

  /** Seite wie ein Client ändern: Stand holen, `fn` darauf, Unterschied schieben */
  const editPage = async (pageId: string, fn: (yd: Y.Doc) => void) => {
    const docId = `page:${pageId}`;
    const yd = new Y.Doc();
    const res = await c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(docId)}`);
    expect(res.statusCode, res.body).toBe(200);
    Y.applyUpdate(yd, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
    const sv = Y.encodeStateVector(yd);
    fn(yd);
    const r = await c.post(`/api/files/${fileId}/sync/${encodeURIComponent(docId)}`, { update: encodeUpdate(Y.encodeStateAsUpdate(yd, sv)), clientId: "t-test" });
    expect(r.statusCode, r.body).toBe(200);
    await t.services.live.settle(fileId);
  };
  const firstOfType = (yd: Y.Doc, type: string) => {
    let id = "";
    nodesMap(yd).forEach((m, k) => { if (!id && m.get("type") === type) id = k; });
    return id;
  };
  const renameComponent = (name: string) => editPage(libPage, (yd) => {
    const id = firstOfType(yd, "component");
    setNodeFields(yd, id, { name, size: { ...readYNode(nodesMap(yd).get(id)!).size, x: readYNode(nodesMap(yd).get(id)!).size.x + 3 } }, "local");
  });

  /** Dokument, Hülle und Paket jeder Seite, gefilterte Abfrage – gleich dem bisherigen Weg */
  const compareAll = async (label: string) => {
    clearStoredResults();
    clearPackageCaches();
    const o = await oracle();
    const lean = (await t.services.live.document(fileId)).doc;
    expect(canon(lean), `${label}: Dokument`).toEqual(canon(o.doc));
    const children = buildChildIndex(o.doc);
    for (const p of pages) {
      const got = (await c.get(`/api/files/${fileId}/closure/${encodeURIComponent(p.id)}`)).json() as { nodes: Node[]; paths: Record<string, string> };
      const want = o.closure(p.id);
      expect(byId(got.nodes), `${label}: Hülle ${p.name}`).toEqual(byId(want.nodes));
      expect(canon(got.paths), `${label}: Pfade der Hülle ${p.name}`).toEqual(canon(hullPaths(want, o.doc)));
      const pkg = (await t.services.live.packageDocument(fileId, { pagesOf: [p.id] }))!.doc;
      const wantPkg = pagePackage(o.doc, children, [p.id]);
      expect(canon(pkg.nodes), `${label}: Paket ${p.name}`).toEqual(canon(wantPkg.nodes));
      expect(canon(pkg.paths), `${label}: Pfade des Pakets ${p.name}`).toEqual(canon(wantPkg.paths));
      expect(pkg.partial?.nodeCounts?.[libPage], `${label}: Knotenzahl der Bibliotheksseite`).toBe(Object.values(o.doc.nodes).filter((n) => n.id !== libPage && isUnder(o.doc, n.id, libPage)).length);
    }
    const filtered = await t.services.live.filteredDocument(fileId, (n) => n.type === "component", `komponenten-${label}`);
    expect(Object.values(filtered.nodes).filter((n) => n.type === "component").map((n) => n.id).sort(), `${label}: Komponenten`).toEqual(Object.values(o.doc.nodes).filter((n) => n.type === "component").map((n) => n.id).sort());
    return o;
  };
  const isUnder = (doc: MoqliDocument, id: string, page: string) => {
    let cur: string | null | undefined = id;
    for (let i = 0; cur && i < 1000; i++) { if (cur === page) return true; cur = doc.nodes[cur]?.parentId; }
    return false;
  };

  beforeAll(async () => {
    abbildConfig.minBytes = 0;
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    c = ctx.owner;
    const big = generateBigfile({ nodes: 3000, seed: 11, name: "Strang T" });
    const body = multipartBody("strang-t.moqli", moqliFile(big));
    const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
    expect(up.statusCode, up.body).toBe(201);
    fileId = (up.json() as { id: string }[])[0]!.id;
    expect((await c.put(`/api/files/${fileId}/live/format`, { pageDocs: true })).statusCode).toBe(200);
    pages = ((await c.get(`/api/files/${fileId}`)).json() as { pages: typeof pages }).pages;
    libPage = pages.find((p) => p.internal)!.id;
    screen = pages.find((p) => !p.internal && p.nodeCount > 0)!.id;
    // Seiten, die diese Instanz als Y.Doc liest (Laden und einmaliges Lesen gehen beide über readDoc)
    const readDoc = live().readDoc.bind(live());
    live().readDoc = (f: string, docId: string, ...rest: unknown[]) => { if (f === fileId && docId.startsWith("page:")) pageReads++; return readDoc(f, docId, ...rest); };
  }, 120_000);
  afterAll(async () => { abbildConfig.minBytes = minBefore; scopedReadOn.clear(); await t.services.live.snapshotsSettled(); await t?.close(); });

  it("ruhende geänderte Seiten: Abbild beim Einschlafen, danach Lesen ohne Y.Doc und gleich der Gesamtsicht", async () => {
    await editPage(screen, (yd) => { setNodeFields(yd, firstOfType(yd, "frame"), { name: "Umbenannt (T)" }, "local"); });
    await renameComponent("Knopf (T)");
    const l = live().loaded.get(fileId);
    expect(l.dirtyPages.has(libPage)).toBe(true);
    const b0 = abbildStats.built;
    expect(await live().sleepIdle(0, fileId)).toBeGreaterThanOrEqual(2);
    await t.services.live.snapshotsSettled();
    expect(abbildStats.built - b0, "Abbilder beim Einschlafen").toBeGreaterThanOrEqual(2);
    expect(await t.services.blobs.get(abbildBlobKey(fileId, libPage))).toBeDefined();
    expect(loadedPages()).toBe(0);
    pageReads = 0;
    await compareAll("ruhend");
    expect(pageReads, "keine Seite als Y.Doc gelesen").toBe(0);
    expect(loadedPages(), "keine Seite geladen").toBe(0);
  }, 180_000);

  it("Entladen mit ausstehenden Updates: Abbild aus Basisstand + Updates, danach wie unverändert gelesen", async () => {
    await renameComponent("Knopf (T2)");
    expect(live().loaded.get(fileId).pages.has(libPage)).toBe(true);
    const b0 = abbildStats.built;
    await t.services.live.unload(fileId);
    await t.services.live.snapshotsSettled();
    expect(abbildStats.built - b0, "Abbild beim Entladen").toBeGreaterThanOrEqual(1);
    pageReads = 0;
    const o = await compareAll("entladen");
    expect(Object.values(o.doc.nodes).some((n) => n.name === "Knopf (T2)")).toBe(true);
    expect(pageReads, "keine Seite als Y.Doc gelesen").toBe(0);
    // Index nach dem Neustart: aus dem Abbild (in Portionen) == Index über die Seiten-Docs
    const ix = live().loaded.get(fileId).index as ComponentUsageIndex;
    expect(canon(ix.snapshot())).toEqual(canon(ComponentUsageIndex.fromPageDocs([...o.pagesOf].map(([pid, e]) => [pid, e.ydoc] as [string, Y.Doc])).snapshot()));
  }, 180_000);

  it("Gültigkeit: ein neues Update macht das Abbild ungültig, gelesen wird der neue Stand", async () => {
    await t.services.live.unload(fileId);
    await t.services.live.snapshotsSettled();
    const beforeGz = (await t.services.blobs.get(abbildBlobKey(fileId, libPage)))!;
    const before = await readSnapshot(beforeGz);
    // Änderung über einen zweiten Weg (Instanz ohne Abbild-Vorbereitung beim Entladen): Abbild in der Ablage ist alt
    const other = reference();
    const pl = await other.openPaged(fileId);
    await other.serial(fileId, async () => {
      const e = await other.pageEntry(pl, libPage);
      const r = await other.collect(pl, () => { setNodeFields(e.ydoc, firstOfType(e.ydoc, "component"), { name: "Knopf (T3)" }, "server"); });
      await other.recordPaged(null, pl, r.lists);
    });
    // das Schreiben räumt das Abbild auf (Strang AC); hier liegt es wie nach gescheitertem Aufräumen noch da
    await other.snapshotsSettled();
    await t.services.blobs.put(abbildBlobKey(fileId, libPage), beforeGz, "application/gzip");
    const s0 = abbildStats.stale;
    const doc = (await t.services.live.document(fileId)).doc;
    expect(Object.values(doc.nodes).some((n) => n.name === "Knopf (T3)"), "neuer Stand, nicht das alte Abbild").toBe(true);
    expect(abbildStats.stale - s0, "altes Abbild erkannt").toBeGreaterThanOrEqual(1);
    const after = await readSnapshot((await t.services.blobs.get(abbildBlobKey(fileId, libPage)))!);
    expect(after.key).not.toBe(before.key);
    await compareAll("nach Update");
  }, 180_000);

  it("Hülle: eigene Seite bleibt ungeladen; geladene Seiten der Hülle liefern nur ihre Teile – gleich `pageClosure`", async () => {
    await t.services.live.unload(fileId);
    const l = await live().openPaged(fileId);
    // Bibliotheksseite geladen (jemand bearbeitet sie), Bildschirmseite nicht
    await live().serial(fileId, () => live().pageEntry(l, libPage));
    const o = await oracle();
    for (const p of pages) {
      const got = (await c.get(`/api/files/${fileId}/closure/${encodeURIComponent(p.id)}`)).json() as { nodes: Node[]; paths: Record<string, string> };
      const want = o.closure(p.id);
      expect(byId(got.nodes), `Hülle ${p.name}`).toEqual(byId(want.nodes));
      expect(canon(got.paths), `Pfade der Hülle ${p.name}`).toEqual(canon(hullPaths(want, o.doc)));
    }
    expect([...live().loaded.get(fileId).pages.keys()], "nur die Bibliotheksseite geladen").toEqual([libPage]);
    // mit zusätzlichen Teilbäumen (Strang F): Komponente der Bibliotheksseite
    const comp = Object.values(o.doc.nodes).find((n) => n.type === "component" && isUnder(o.doc, n.id, libPage))!;
    const got = (await c.get(`/api/files/${fileId}/closure/${encodeURIComponent(screen)}?with=${encodeURIComponent(comp.id)}`)).json() as { nodes: Node[] };
    const r = reference();
    const pl = await r.openPaged(fileId);
    const index = await r.ensureIndex(pl);
    await r.loadAll(pl);
    const want = pageClosure({ head: pl.head.ydoc, index, load: (pid: string) => pl.pages.get(pid)?.ydoc, pageId: screen, extraRoots: [comp.id] });
    expect(byId(got.nodes)).toEqual(byId(want.nodes));
  }, 180_000);

  it("MCP-Lesen an Knoten geänderter, nicht geladener Seiten: gleich dem ganzen Dokument, ohne Y.Doc", async () => {
    await t.services.live.unload(fileId);
    await t.services.live.snapshotsSettled();
    scopedReadOn.add(fileId);
    const doc = (await t.services.live.document(fileId)).doc;
    const ids = [screen, ...Object.values(doc.nodes).filter((n) => n.type === "instance").slice(0, 3).map((n) => n.id), Object.values(doc.nodes).find((n) => n.type === "component")!.id];
    pageReads = 0;
    for (const nodeId of ids) {
      for (const [name, input] of [["get_node", { nodeId, depth: 2 }], ["get_texts", { nodeId }], ["measure", { nodeId }]] as const) {
        const p0 = scopedReadStats.packages;
        const a = await c.post(`/api/q/${name}`, { fileId, ...input });
        expect(scopedReadStats.packages - p0, `${name}: Seitenpaket`).toBeGreaterThan(0);
        scopedReadOff.add(fileId);
        try {
          const b = await c.post(`/api/q/${name}`, { fileId, ...input });
          expect(a.statusCode).toBe(b.statusCode);
          expect(canon(a.json()), `${name} ${nodeId}`).toEqual(canon(b.json()));
        } finally { scopedReadOff.delete(fileId); t.services.docs.evict(fileId); }
      }
    }
    scopedReadOn.delete(fileId);
  }, 180_000);

  it("Formatwechsel (Strang Z): vorhandene Abbilder werden ungültig, gelesen wird der neue Stand", async () => {
    const compact = (await c.get(`/api/files/${fileId}/live/info`)).json().compactPages === 1;
    await renameComponent("Knopf (Z1)");
    await t.services.live.unload(fileId);
    await t.services.live.snapshotsSettled();
    const vorher = await readSnapshot((await t.services.blobs.get(abbildBlobKey(fileId, libPage)))!);
    // hin ins andere Format, dort ändern, zurück ins Format des Servers (jeder Wechsel teilt neu auf)
    expect(await t.services.live.convertFormat(fileId, !compact)).toEqual({ paged: true, compactPages: !compact });
    await renameComponent("Knopf (Z2)");
    expect(await t.services.live.convertFormat(fileId, compact)).toEqual({ paged: true, compactPages: compact });
    await t.services.live.unload(fileId);
    await t.services.live.snapshotsSettled();
    const doc = (await t.services.live.document(fileId)).doc;
    expect(Object.values(doc.nodes).some((n) => n.name === "Knopf (Z2)"), "Stand nach dem Wechsel").toBe(true);
    expect(Object.values(doc.nodes).some((n) => n.name === "Knopf (Z1)"), "kein altes Abbild").toBe(false);
    const nachher = await readSnapshot((await t.services.blobs.get(abbildBlobKey(fileId, libPage)))!);
    expect(nachher.key, "Abbild gehört zum neuen Stand").not.toBe(vorher.key);
    await compareAll("nach Formatwechsel");
  }, 240_000);

  it("Worker und Hauptthread erzeugen dasselbe Abbild", async () => {
    await t.services.live.unload(fileId);
    await t.services.live.snapshotsSettled();
    const main = await readSnapshot((await t.services.blobs.get(abbildBlobKey(fileId, libPage)))!);
    await t.services.blobs.put(abbildBlobKey(fileId, libPage), Buffer.from("kaputt"), "application/gzip");
    const w = new LiveDocs({ sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub, pageDocs: "auto", offload: { worker: true } }) as Internals;
    const l = await w.openPaged(fileId);
    const snap = await w.snapshotOf(l, libPage);
    expect(snap).toBeDefined();
    expect(snap.key).toBe(main.key);
    expect(Buffer.compare(snap.raw, main.raw)).toBe(0);
    // ganze Seite in der Reihenfolge des Seiten-Docs (wie `readPage` aus dem Doc; get_prototype mit `limit` hängt daran)
    const o = await oracle();
    const yd = o.pagesOf.get(libPage)!.ydoc;
    const order = [...nodesMap(yd).keys()].filter((id) => !!(snap.header.parts as { ids: string[] }[]).some((p) => p.ids.includes(id)));
    expect(Object.keys((await snap.readAll()).nodes)).toEqual(order);
  }, 180_000);
});
