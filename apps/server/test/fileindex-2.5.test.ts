/**
 * Dateiweite Abfragen für seitenweise geöffnete große Dateien (docs/19, Phase 2.5): Komponentenkatalog mit
 * Vorschaubildern, Instanzen, Bibliotheksnutzung, Texte, Suche über alle Seiten, Prüfregeln, Seitenpakete aus einer
 * Version. Geprüft: Gleichheit mit der Berechnung über das Volldokument, Merkspeicher je Stand, Rechte wie /document.
 */
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildChildIndex, componentStubs, deprecatedUsage, figmaCopies, findInPages, instancesByComponent, libraryUsage, localComponentGroups,
  pagePackage, resolveTree, sourceTexts, unpackGlyphs, type MoqliDocument, type Node, type PartialDocument,
} from "@moqli/model";
import { lintDocument } from "@moqli/io-code";
import { clearPackageCaches } from "../src/pagepackage.ts";
import { clearFileIndex, indexStats, lintPages, scanFile, searchPages, wholeDocumentPages, type PageRef } from "../src/fileindex.ts";
import { clearVersionPackages } from "../src/versionpackage.ts";
import { clientDocument } from "../src/documents.ts";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [{ type: "solid", color: { r: 0.8, g: 0.1, b: 0.1, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }],
  effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (id: string, parentId: string, position: string, characters: string, key?: string) => node(id, "text", parentId, position, {
  text: { characters, ...(key ? { key } : {}), style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 12 } } as Node["text"],
});
const LIB = "11111111-2222-3333-4444-555555555555";
const ALL_PAGES: PageRef[] = [{ id: "bau", name: "Bausteine" }, { id: "screen", name: "Bildschirm" }, { id: "archiv", name: "Archiv" }, { id: "libp", name: "Bibliothek: Basis", internal: true }];
/** Listen ohne Reihenfolge vergleichen (seitenweise gerechnet folgen sie den Seiten) */
const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));
const sorted = (xs: string[]) => [...xs].sort();

// Seiten: „Bausteine“ (Komponenten), „Bildschirm“ (Instanzen, Texte), „Archiv“ (Instanz, Frame wie Komponente), interne Bibliotheksseite
const make = (name: string, extraText = "Hallo Welt"): MoqliDocument => ({
  modelVersion: 1, name, rootId: "0:0", variables: {}, variableCollections: {}, styles: {}, paths: {}, assets: {},
  nodes: {
    "0:0": node("0:0", "document", null, "!"),
    bau: node("bau", "page", "0:0", "a", { name: "Bausteine" }),
    screen: node("screen", "page", "0:0", "b", { name: "Bildschirm" }),
    archiv: node("archiv", "page", "0:0", "c", { name: "Archiv" }),
    libp: node("libp", "page", "0:0", "d", { name: "Bibliothek: Basis", internal: true }),
    knopf: node("knopf", "component", "bau", "a", { name: "Knopf", docs: { description: "Primärer Knopf" } }),
    alt: node("alt", "component", "bau", "b", { name: "Alter Knopf", deprecated: { note: "nicht mehr verwenden", replacement: "knopf" } }),
    _intern: node("_intern", "component", "bau", "c", { name: "_intern" }),
    set: node("set", "component-set", "bau", "d", { name: "Feld" }),
    v1: node("v1", "component", "set", "a", { name: "Größe=S, Zustand=Leer" }),
    v2: node("v2", "component", "set", "b", { name: "Größe=L, Zustand=Leer" }),
    figmaKopie: node("figmaKopie", "component", "bau", "e", { name: "Aus Figma", ext: { figma: { sourceLibraryKey: "abc" } } }),
    libComp: node("libComp", "component", "libp", "a", { name: "Bibliotheksknopf", library: { id: LIB, key: "k1", version: 3 } }),
    f: node("f", "frame", "screen", "a", { name: "Start", size: { x: 400, y: 300 } }),
    i1: node("i1", "instance", "f", "a", { name: "Knopf", component: { componentId: "knopf", overrides: [] } }),
    i2: node("i2", "instance", "f", "b", { name: "Feld", component: { componentId: "v2", overrides: [] } }),
    i3: node("i3", "instance", "f", "c", { name: "Alter Knopf", component: { componentId: "alt", overrides: [] } }),
    i4: node("i4", "instance", "f", "d", { name: "Bibliotheksknopf", component: { componentId: "libComp", overrides: [] } }),
    t1: text("t1", "f", "e", extraText, "gruss"),
    t2: text("t2", "f", "f", "Weiter zur Kasse", "weiter"),
    g: node("g", "frame", "archiv", "a", { name: "Ablage", size: { x: 400, y: 300 } }),
    i5: node("i5", "instance", "g", "a", { name: "Knopf", component: { componentId: "knopf", overrides: [] } }),
    // heißt wie die Komponente, ist aber keine Instanz (Prüfregel detached-instance braucht die ganze Datei)
    fk: node("fk", "frame", "g", "b", { name: "Knopf", size: { x: 42, y: 21 } }),
    t3: text("t3", "g", "c", "Hallo Archiv"),
  },
});

describe("Dateiweite Abfragen (Phase 2.5)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let gast: Awaited<ReturnType<typeof member>>;
  let fileId: string;
  /** Version mit dem ersten Inhalt (die neue Datei selbst ist schon eine Version) */
  let first = 0;
  const full = make("Index");
  const get = (path: string, c: Client = ctx.owner, headers: Record<string, string> = {}) => c.req("GET", `/api/files/${fileId}${path}`, undefined, headers);

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    gast = await member(t.app, ctx.owner, ctx.orgId, "gast@example.org", "guest");
    fileId = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Index" })).json().id as string;
    first = (await t.services.docs.saveDocumentVersion(fileId, null, full, "Erster Stand")).version;
    clearPackageCaches(); clearFileIndex(); clearVersionPackages();
  });
  afterAll(() => t.close());

  // Referenz: Berechnung über das Volldokument, wie es der Browser bei kleinen Dateien hat (Client-Dokument)
  const ref = () => clientDocument(full);
  const kids = () => buildChildIndex(ref());

  it("Komponentenkatalog gleich der Berechnung über das Volldokument; je Stand nur einmal gerechnet", async () => {
    const r = await get("/index/components");
    expect(r.statusCode).toBe(200);
    const body = r.json() as { version: number; groups: unknown; components: unknown; instanceCounts: Record<string, number> };
    expect(body.groups).toEqual(localComponentGroups(ref(), kids(), new Set(["libp"])));
    expect(byId(body.components as { id: string }[])).toEqual(byId(componentStubs(ref())));
    // Ablage v2: seitenweise gelesen, ohne Volldokument
    expect(await t.services.files.hasV2(fileId)).toBe(true);
    expect(body.instanceCounts).toEqual(Object.fromEntries([...instancesByComponent(ref())].map(([k, v]) => [k, v.length])));
    // Inhalt: Seite, Varianten, Beschreibung, veraltet, Figma-Herkunft; ohne versteckte und Bibliothekskomponenten
    const items = (body.groups as { id: string; items: { id: string }[] }[]).flatMap((g) => g.items.map((i) => ({ ...i, page: g.id })));
    expect(items.map((i) => i.id)).toEqual(["knopf", "alt", "set", "figmaKopie"]);
    expect(items[0]).toMatchObject({ pageId: "bau", description: "Primärer Knopf" });
    expect(items[2]).toMatchObject({ type: "component-set", variants: 2, previewId: "v1", variantProps: { Größe: ["S", "L"], Zustand: ["Leer"] } });
    expect(items[1]).toMatchObject({ deprecated: "nicht mehr verwenden" });
    expect(items[3]).toMatchObject({ figmaLibrary: true });
    expect(body.instanceCounts).toMatchObject({ knopf: 2, set: 1, v2: 1 });
    // gemerkt, ETag je Version
    expect((await get("/index/components")).statusCode).toBe(200);
    expect(indexStats.scans).toBe(1);
    expect((await get("/index/components", ctx.owner, { "if-none-match": r.headers.etag as string })).statusCode).toBe(304);
  });

  it("Vorschaubild einer Komponente (PNG, gemerkt); Set zeigt die erste Variante", async () => {
    const r = await get("/index/components/knopf/preview.png");
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("image/png");
    expect(r.rawPayload.subarray(1, 4).toString()).toBe("PNG");
    await get("/index/components/knopf/preview.png");
    expect(indexStats.previews).toBe(1);
    expect((await get("/index/components/set/preview.png")).statusCode).toBe(200);
    expect((await get("/index/components/f/preview.png")).statusCode).toBe(404);
  });

  it("Instanzen einer Komponente bzw. eines Sets mit Seite", async () => {
    const r = (await get("/index/instances/knopf")).json() as { total: number; instances: { id: string; pageId: string }[] };
    expect(r.total).toBe(2);
    expect(r.instances).toEqual([{ id: "i1", name: "Knopf", pageId: "screen" }, { id: "i5", name: "Knopf", pageId: "archiv" }]);
    expect(((await get("/index/instances/set")).json() as { instances: { id: string }[] }).instances.map((i) => i.id)).toEqual(["i2"]);
    expect(((await get("/index/instances/gibtsnicht")).json() as { total: number }).total).toBe(0);
  });

  it("Bibliotheksnutzung, Figma-Kopien und veraltete Inhalte wie im Volldokument", async () => {
    const r = (await get("/index/libraries")).json() as { libraries: { id: string; localIds: string[] }[]; figmaCopies: unknown; deprecated: { id: string; count: number; nodes: string[] }[] };
    const u = libraryUsage(ref());
    const norm = (l: { id: string; version: number; components: string[]; styles: string[]; variables: string[] }) => ({ ...l, components: sorted(l.components), styles: sorted(l.styles), variables: sorted(l.variables) });
    expect(r.libraries.map((l) => norm(l as never))).toEqual([...u].map(([id, x]) => norm({ id, ...x, localIds: ["libComp"] } as never)));
    expect(r.figmaCopies).toEqual(figmaCopies(ref()));
    expect(r.deprecated.map((d) => ({ id: d.id, count: d.count, nodes: d.nodes }))).toEqual(deprecatedUsage(ref()).map((d) => ({ id: d.id, count: d.nodes.length, nodes: d.nodes })));
    expect(r.deprecated[0]).toMatchObject({ id: "alt", count: 1, replacement: "knopf" });
  });

  it("Texte mit Schlüssel", async () => {
    const r = (await get("/index/texts")).json() as { texts: unknown[] };
    const norm = (xs: { key: string; nodes: string[] }[]) => [...xs].map((x) => ({ ...x, nodes: sorted(x.nodes) })).sort((a, b) => a.key.localeCompare(b.key));
    expect(norm(r.texts as never)).toEqual(norm([...sourceTexts(ref()).values()]));
  });

  it("Suche über alle sichtbaren Seiten mit Seite je Treffer", async () => {
    const r = (await get("/index/search?q=hallo")).json() as { total: number; hits: { id: string; pageId: string }[] };
    expect(r.hits).toEqual(findInPages(ref(), kids(), ["bau", "screen", "archiv"], { query: "hallo", target: "text" }));
    expect(r.hits.map((h) => [h.id, h.pageId])).toEqual([["t1", "screen"], ["t3", "archiv"]]);
    const names = (await get("/index/search?q=Knopf&target=names&case=1&word=1")).json() as { hits: { id: string }[] };
    expect(names.hits.map((h) => h.id)).toEqual(["knopf", "alt", "i1", "i3", "i5", "fk"]);
    expect((await get("/index/search?q=(&regex=1")).json()).toMatchObject({ total: 0 });
    expect((await get("/index/search")).statusCode).toBe(400);
  });

  it("Suche bricht zu aufwendige reguläre Ausdrücke ab, statt den Server zu blockieren", async () => {
    const d = make("ReDoS", `${"a".repeat(40)}!`);
    const src = { doc: d, children: buildChildIndex(d) };
    const t0 = Date.now();
    await expect(searchPages([{ id: "screen", name: "Bildschirm" }], wholeDocumentPages(async () => src), { query: "(a+)+$", target: "text", regex: true }, 10, 200)).rejects.toThrow(/einfacheren Suchausdruck/);
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it("Prüfregeln über alle Seiten blockweise wie lintDocument; Instanzzahlen und Komponentennamen dateiweit", async () => {
    const d = ref(), children = kids();
    const pages = [{ id: "bau", name: "Bausteine" }, { id: "screen", name: "Bildschirm" }, { id: "archiv", name: "Archiv" }];
    const want = lintDocument(d, (id) => resolveTree(d, id, { children, includeHidden: true }), pages, {});
    const whole = wholeDocumentPages(async () => ({ doc: d, children }));
    const got = await lintPages(pages, whole, await scanFile(ALL_PAGES, whole), {}, 1);
    expect(got.issues).toEqual(want);
    expect(got.pages.reduce((a, p) => a + p.issues, 0)).toBe(want.length);
    expect(want.some((i) => i.rule === "detached-instance" && i.address === "fk")).toBe(true);
    const r = await get("/index/lint");
    expect(r.statusCode).toBe(200);
    const body = r.json() as { summary: { byRule: Record<string, number> }; issues: { rule: string; address: string }[] };
    expect(body.issues.some((i) => i.rule === "detached-instance" && i.address === "fk")).toBe(true);
    await get("/index/lint");
    expect(indexStats.lint).toBe(1);
  });

  it("Seitenweise aus Ablage v2 gleich dem Durchlauf über das Volldokument", async () => {
    const whole = await scanFile(ALL_PAGES, wholeDocumentPages(async () => ({ doc: ref(), children: kids() })));
    const c = (await get("/index/components")).json() as { groups: unknown; components: { id: string }[] };
    expect(c.groups).toEqual(whole.groups);
    expect(byId(c.components)).toEqual(byId(whole.components));
    const l = (await get("/index/libraries")).json() as { figmaCopies: unknown; deprecated: { id: string; count: number }[] };
    expect(l.figmaCopies).toEqual(whole.figmaCopies);
    expect(l.deprecated.map((d) => [d.id, d.count])).toEqual(whole.deprecated.map((d) => [d.id, d.nodes.length]));
  });

  it("Rechte wie /document; ohne Anmeldung 401", async () => {
    const doc = await gast.client.get(`/api/files/${fileId}/document`);
    expect(doc.statusCode).toBeGreaterThanOrEqual(400);
    for (const p of ["/index/components", "/index/components/knopf/preview.png", "/index/instances/knopf", "/index/libraries", "/index/texts", "/index/search?q=a", "/index/lint", `/versions/${first}/package?pages=screen`]) {
      expect((await get(p, gast.client)).statusCode, p).toBe(doc.statusCode);
      expect((await get(p, new Client(t.app))).statusCode, p).toBe(401);
    }
  });

  it("Neue Version: Abfragen rechnen neu; Seitenpaket aus der alten Version bleibt deren Stand", async () => {
    const before = indexStats.scans;
    const next = make("Index", "Servus");
    delete next.nodes["i5"];
    await t.services.docs.saveDocumentVersion(fileId, null, next, "Zweiter Stand");
    const c = (await get("/index/components")).json() as { version: number; instanceCounts: Record<string, number> };
    expect(indexStats.scans).toBe(before + 1);
    expect(c.instanceCounts["knopf"]).toBe(1);
    expect(((await get("/index/search?q=hallo")).json() as { hits: { id: string }[] }).hits.map((h) => h.id)).toEqual(["t3"]);

    // Versionsansicht seitenweise: Paket aus Version 1 gleich pagePackage über das Dokument von Version 1
    const v1 = await t.services.docs.loadVersion(fileId, first);
    // Ablage v2: Paket aus dem Versionsmanifest (nur Teile der Seite samt Hülle)
    expect(await t.services.files.readManifest(fileId, first, (await t.services.files.get(fileId))!.version)).toBeDefined();
    const r = await get(`/versions/${first}/package?pages=archiv`);
    expect(r.statusCode).toBe(200);
    const pkg = unpackGlyphs(JSON.parse(gunzipSync(r.rawPayload).toString("utf8")) as MoqliDocument) as PartialDocument;
    const want = clientDocument(pagePackage(v1.document, v1.children, ["archiv"]));
    expect(pkg.nodes).toEqual(want.nodes);
    expect(pkg.nodes["i5"]).toBeDefined();
    expect(pkg.partial?.pages).toEqual(["archiv"]);
    expect((await get(`/versions/${first}/package?pages=archiv`, ctx.owner, { "if-none-match": r.headers.etag as string })).statusCode).toBe(304);
    const post = await ctx.owner.post(`/api/files/${fileId}/versions/${first}/package`, { pages: [], nodes: ["set"] });
    expect(post.statusCode).toBe(200);
    const nodes = (JSON.parse(gunzipSync(post.rawPayload).toString("utf8")) as PartialDocument).nodes;
    expect(nodes["v1"]).toBeDefined();
    expect((await get("/versions/9/package?pages=archiv")).statusCode).toBe(404);
  });
});
