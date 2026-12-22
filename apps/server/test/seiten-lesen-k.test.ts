/**
 * Strang K (docs/19 Phase 4): Lesende Abfragen auf seitenweisen Live-Ständen ohne Seiten-Docs zu laden. Ergebnis
 * seitenweise (unveränderte Seiten aus der Ablage v2, livepages.ts) == Ergebnis aus der Gesamtsicht (alle Seiten-Docs,
 * bisheriger Weg) – frisch, nach Änderungen (auch Nachziehen über Seiten), nach Neustart, nach Verdichten und nach
 * dem Festschreiben.
 */
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hullPaths as modelHullPaths, encodeUpdate, migrateDocument, nodesMap, pageClosure, readYNode, setNodeFields, Y, type MoqliDocument, type Node } from "@moqli/model";
import { exportTokens } from "@moqli/io-code";
import { loadConfig } from "../src/config.ts";
import { fontReport } from "../src/fontreport.ts";
import { LiveDocs } from "../src/livedoc.ts";
import { dirtyBlobKey } from "../src/livepaged.ts";
import { clearStoredResults } from "../src/livepages.ts";
import { readFileState } from "../src/filestate.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type Client, type TestApp } from "./helpers.ts";

const canon = (d: unknown) => JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));
const byId = (nodes: Node[]) => canon([...nodes].sort((a, b) => (a.id < b.id ? -1 : 1)));
/**
 * Pfade der Hülle seit Strang T: die, die Hüllenknoten, Kopfknoten und Stile benutzen – ohne die der eigenen Seite (die
 * eigene Seite wird für die Hülle nicht mehr gelesen; ihre Pfade stehen im Seiten-Doc)
 */
const hullPaths = (want: { nodes: Node[]; paths: Record<string, string> }, doc: MoqliDocument) => modelHullPaths(want.nodes, doc, want.paths);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

describe("Seitenweise lesen ohne Seiten-Docs (Strang K)", () => {
  let t: TestApp;
  let c: Client;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "";
  let pages: { id: string; name: string; internal: boolean; nodeCount: number }[] = [];
  let libPage = "";

  /** zweite Instanz über derselben Ablage: rechnet auf dem bisherigen Weg (alle Seiten-Docs laden) */
  const reference = () => new LiveDocs({ sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub, pageDocs: "auto" }) as Internals;
  const joinedOld = async (): Promise<MoqliDocument> => { const r = reference(); return r.joined(await r.openPaged(fileId)); };
  const closureOld = async (pageId: string) => {
    const r = reference();
    const pl = await r.openPaged(fileId);
    const index = await r.ensureIndex(pl);
    await r.loadAll(pl);
    return pageClosure({ head: pl.head.ydoc, index, load: (pid: string) => pl.pages.get(pid)?.ydoc, pageId });
  };
  const loadedPages = () => t.services.live.stats().files.find((f) => f.fileId === fileId)?.paged?.pages ?? 0;
  const live = () => t.services.live as Internals;

  /** Seite wie ein Client ändern: Stand holen, `fn` darauf, Unterschied schieben */
  const editPage = async (pageId: string, fn: (yd: Y.Doc) => void) => {
    const docId = `page:${pageId}`;
    const yd = new Y.Doc();
    const res = await c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(docId)}`);
    expect(res.statusCode, res.body).toBe(200);
    Y.applyUpdate(yd, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
    const sv = Y.encodeStateVector(yd);
    fn(yd);
    const r = await c.post(`/api/files/${fileId}/sync/${encodeURIComponent(docId)}`, { update: encodeUpdate(Y.encodeStateAsUpdate(yd, sv)), clientId: "k-test" });
    expect(r.statusCode, r.body).toBe(200);
    await t.services.live.settle(fileId);
  };
  const firstOfType = (yd: Y.Doc, type: string) => {
    let id = "";
    nodesMap(yd).forEach((m, k) => { if (!id && m.get("type") === type) id = k; });
    return id;
  };

  /** alle Vergleiche: Dokument, Hüllen jeder Seite, gefilterte Abfragen über HTTP */
  const compareAll = async (label: string) => {
    clearStoredResults();
    const lean = (await t.services.live.document(fileId)).doc;
    const old = await joinedOld();
    expect(canon(lean), `${label}: Dokument`).toEqual(canon(old));
    for (const p of pages) {
      const res = await c.get(`/api/files/${fileId}/closure/${encodeURIComponent(p.id)}`);
      expect(res.statusCode, res.body).toBe(200);
      const got = res.json() as { nodes: Node[]; paths: Record<string, string> };
      const want = await closureOld(p.id);
      expect(byId(got.nodes), `${label}: Hülle ${p.name}`).toEqual(byId(want.nodes));
      expect(canon(got.paths), `${label}: Pfade der Hülle ${p.name}`).toEqual(canon(hullPaths(want, old)));
    }
    // Schriften, Code-Links, Token-Warnungen wie aus der Gesamtsicht
    const fonts = (await c.get(`/api/files/${fileId}/fonts`)).json() as { families: unknown[] };
    const strip = (fs: { family: string; texts: number; styles: { style: string }[] }[]) => canon(fs.map((f) => ({ family: f.family.toLowerCase(), texts: f.texts, styles: f.styles.map((x) => x.style) })).sort((a, b) => (a.family < b.family ? -1 : 1)));
    expect(strip(fonts.families as never), `${label}: Schriften`).toEqual(strip(fontReport(old, [], { googleFonts: false }).families));
    const tokens = (await c.get(`/api/files/${fileId}/tokens/warnings`)).json();
    const r = exportTokens(old, "css");
    expect(tokens, `${label}: Token-Warnungen`).toEqual({ count: r.count, warnings: r.warnings });
    const filtered = await t.services.live.filteredDocument(fileId, (n) => (n.type === "component" || n.type === "component-set") && !!n.library, "library-components");
    const want = Object.values(old.nodes).filter((n) => (n.type === "component" || n.type === "component-set") && !!n.library).map((n) => n.id).sort();
    expect(Object.values(filtered.nodes).filter((n) => n.type === "component" || n.type === "component-set").map((n) => n.id).sort(), `${label}: Bibliothekskomponenten`).toEqual(want);
    // gemerkt: zweiter Aufruf gleich
    const again = await t.services.live.filteredDocument(fileId, (n) => (n.type === "component" || n.type === "component-set") && !!n.library, "library-components");
    expect(Object.keys(again.nodes).sort()).toEqual(Object.keys(filtered.nodes).sort());
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    c = ctx.owner;
    const big = generateBigfile({ nodes: 4000, seed: 3, name: "Strang K" });
    const body = multipartBody("strang-k.moqli", moqliFile(big));
    const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
    expect(up.statusCode, up.body).toBe(201);
    fileId = (up.json() as { id: string }[])[0]!.id;
    // klein: seitenweise per Schalter
    const f = await c.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    expect(f.statusCode, f.body).toBe(200);
    pages = ((await c.get(`/api/files/${fileId}`)).json() as { pages: typeof pages }).pages;
    libPage = pages.find((p) => p.internal)!.id;
    expect(pages.length).toBeGreaterThanOrEqual(3);
  }, 120_000);
  afterAll(async () => { await t?.close(); });

  it("frisch: Dokument, Hüllen und gefilterte Abfragen ohne Seiten-Docs, gleich der Gesamtsicht", async () => {
    await t.services.live.unload(fileId);
    const doc = (await t.services.live.document(fileId)).doc;
    expect(Object.keys(doc.nodes).length).toBeGreaterThan(3000);
    expect(loadedPages(), "document() lädt keine Seiten-Docs").toBe(0);
    await t.services.live.filteredDocument(fileId, (n) => !!n.text, "t");
    await c.get(`/api/files/${fileId}/fonts`);
    expect(loadedPages()).toBe(0);
    // Hülle einer Bildschirmseite: weder die Seite selbst (Strang T: Verweise aus dem Index) noch die Bibliotheksseite
    // wird geladen
    const screen = pages.find((p) => !p.internal && p.nodeCount > 0)!;
    expect((await c.get(`/api/files/${fileId}/closure/${encodeURIComponent(screen.id)}`)).statusCode).toBe(200);
    expect(live().loaded.get(fileId).pages.has(libPage), "Bibliotheksseite bleibt ungeladen").toBe(false);
    expect(loadedPages()).toBe(0);
    await compareAll("frisch");
  }, 120_000);

  it("nach Änderungen (Bildschirm und Hauptkomponente mit Nachziehen über Seiten) gleich der Gesamtsicht", async () => {
    const screen = pages.find((p) => !p.internal && p.nodeCount > 0)!;
    await editPage(screen.id, (yd) => { const id = firstOfType(yd, "frame"); setNodeFields(yd, id, { name: "Umbenannt (K)" }, "local"); });
    await editPage(libPage, (yd) => {
      const id = firstOfType(yd, "component");
      const m = nodesMap(yd).get(id)!;
      setNodeFields(yd, id, { opacity: 0.5, size: { ...(readYNode(m).size), x: readYNode(m).size.x + 7 } }, "local");
    });
    const l = live().loaded.get(fileId);
    expect(l.dirtyPages.has(screen.id)).toBe(true);
    expect(l.dirtyPages.has(libPage)).toBe(true);
    // Bibliotheksseite verdrängen: geänderte, nicht geladene Seiten werden einmal gelesen (nicht gehalten)
    l.pages.get(libPage)?.ydoc.destroy();
    l.pages.delete(libPage);
    await compareAll("geändert");
  }, 120_000);

  it("nach Neustart und Verdichten: Änderungsstand bleibt erhalten", async () => {
    const l = live().loaded.get(fileId);
    const screen = pages.find((p) => !p.internal && p.nodeCount > 0)!;
    // Seite verdichten (Updates weg, Basisstand neu) – die Liste geänderter Seiten muss das überdauern
    const e = l.pages.get(screen.id) ?? await live().pageEntry(l, screen.id);
    await live().compactDoc(l, e);
    const blob = await t.services.blobs.get(dirtyBlobKey(fileId));
    expect(JSON.parse(Buffer.from(blob!).toString("utf8")).pages).toContain(screen.id);
    await t.services.live.unload(fileId);
    const doc = (await t.services.live.document(fileId)).doc;
    expect(Object.values(doc.nodes).some((n) => n.name === "Umbenannt (K)")).toBe(true);
    expect(live().loaded.get(fileId).dirtyPages.has(screen.id)).toBe(true);
    await compareAll("nach Neustart");
  }, 120_000);

  it("Agenten- und Bibliothekslesen (loadCurrent, readFileState) ohne Gesamtsicht, gleich der Gesamtsicht", async () => {
    await t.services.live.unload(fileId);
    expect(await t.services.live.dirty(fileId)).toBe(true);
    const cur = await t.services.docs.loadCurrent(fileId, t.services.live);
    const old = await joinedOld();
    expect(canon(cur.document.nodes)).toEqual(canon(old.nodes));
    const count = await readFileState(t.services, fileId, { doc: (d) => Object.keys(d.nodes).length, ydoc: () => -1 });
    expect(count).toBe(Object.keys(old.nodes).length);
    const f = t.services.live.stats().files.find((x) => x.fileId === fileId);
    expect(f?.paged?.full, "keine Gesamtsicht").toBe(false);
  }, 120_000);

  it("get_dump in Abschnitten über einen geänderten seitenweisen Stand (gleiche Standmarke, solange sich nichts ändert)", async () => {
    expect(await t.services.live.dirty(fileId)).toBe(true);
    const a = await t.services.live.document(fileId);
    const b = await t.services.live.document(fileId);
    expect(b.rev, "Lesen ändert den Änderungszähler nicht").toBe(a.rev);
    let r = await c.post("/api/q/get_dump", { fileId, limit: 2000 });
    expect(r.statusCode, r.body).toBe(200);
    let n = (r.json() as { nodes: unknown[] }).nodes.length;
    let cursor = (r.json() as { nextCursor: string | null }).nextCursor;
    expect(cursor).toBeTruthy();
    while (cursor) {
      r = await c.post("/api/q/get_dump", { fileId, cursor, limit: 2000 });
      expect(r.statusCode, r.body).toBe(200);
      n += (r.json() as { nodes: unknown[] }).nodes.length;
      cursor = (r.json() as { nextCursor: string | null }).nextCursor;
    }
    expect(n).toBe(Object.keys((await joinedOld()).nodes).length);
  }, 120_000);

  it("unbekannter Änderungsstand (Liste fehlt): liest alles aus den Seiten-Docs, Ergebnis gleich", async () => {
    await t.services.live.unload(fileId);
    await t.services.blobs.put(dirtyBlobKey(fileId), Buffer.from("kaputt"), "application/json");
    const doc = (await t.services.live.document(fileId)).doc;
    expect(live().loaded.get(fileId).dirtyPages).toBeUndefined();
    expect(canon(doc)).toEqual(canon(await joinedOld()));
  }, 120_000);

  it("Festschreiben: gespeicherte Version == Gesamtsicht, danach alles unverändert", async () => {
    await t.services.live.unload(fileId);
    const before = await joinedOld();
    const r = await c.post(`/api/files/${fileId}/versions/live`, { label: "K" });
    expect(r.statusCode, r.body).toBe(201);
    const gz = await t.services.files.readClientDocument(fileId);
    const saved = migrateDocument(JSON.parse(gunzipSync(gz!).toString("utf8")) as MoqliDocument);
    expect(canon(saved.nodes)).toEqual(canon(before.nodes));
    const l = live().loaded.get(fileId);
    expect(l.dirtyPages.size).toBe(0);
    // ab jetzt aus der neuen Version (Ablage), ohne Seiten-Docs
    await t.services.live.unload(fileId);
    await t.services.live.document(fileId);
    expect(loadedPages()).toBe(0);
    expect(live().loaded.get(fileId).dirtyPages.size).toBe(0);
    await compareAll("nach dem Festschreiben");
  }, 120_000);
});
