/**
 * Seiten-API (ADR 0006, docs/19 Phase 2.3): GET/POST /api/files/:id/package – Kopf, Seite samt Hülle, nachgeladene
 * Teilbäume, ETag/304, Rechte, gepackte Glyphen, Grenze von 2000 IDs und Orakel gegen das Volldokument.
 */
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, isPackedDocument, resolveTree, unpackGlyphs, type MoqliDocument, type Node, type PartialDocument } from "@moqli/model";
import { clearPackageCaches } from "../src/pagepackage.ts";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const glyphs = [{ pathId: "g1", x: 0, y: 10, fontSize: 12 }, { pathId: "g1", x: 7, y: 10, fontSize: 12 }];
const text = (id: string, parentId: string, position: string) => node(id, "text", parentId, position, {
  text: { characters: "aa" } as Node["text"], derived: { text: { glyphs, layoutSize: { x: 14, y: 12 } } },
});

// Seite „lib“ (Komponenten), „screen“ (Instanz, Texte), „other“ (unabhängig)
const make = (name: string): MoqliDocument => ({
  modelVersion: 1, name, rootId: "0:0", variables: {}, variableCollections: {}, styles: {},
  paths: { p1: "M0 0L1 1", p2: "M0 0L2 2", g1: "M0 0L1 0" }, assets: {},
  nodes: {
    "0:0": node("0:0", "document", null, "!"),
    lib: node("lib", "page", "0:0", "a", { internal: true }),
    screen: node("screen", "page", "0:0", "b"),
    other: node("other", "page", "0:0", "c"),
    icon: node("icon", "component", "lib", "a"),
    iconVec: node("iconVec", "vector", "icon", "a", { derived: { fillGeometry: [{ pathId: "p1", windingRule: "nonzero" }] } }),
    unused: node("unused", "component", "lib", "b"),
    unusedVec: node("unusedVec", "vector", "unused", "a", { derived: { fillGeometry: [{ pathId: "p2", windingRule: "nonzero" }] } }),
    set: node("set", "component-set", "lib", "c"),
    v1: node("v1", "component", "set", "a", { name: "Größe=S" }),
    v1Icon: node("v1Icon", "instance", "v1", "a", { component: { componentId: "icon", overrides: [] } }),
    v2: node("v2", "component", "set", "b", { name: "Größe=L" }),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    btn: node("btn", "instance", "f", "a", { component: { componentId: "v1", overrides: [] } }),
    t1: text("t1", "f", "b"),
    t2: text("t2", "f", "c"),
    o: node("o", "frame", "other", "a"),
  },
});

describe("Seiten-API (Phase 2.3)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let gast: Awaited<ReturnType<typeof member>>;
  let fileId: string;
  const full = make("Paket");

  const body = (r: { rawPayload: Buffer }) => JSON.parse(gunzipSync(r.rawPayload).toString("utf8")) as PartialDocument;
  const get = (q: string, c: Client = ctx.owner, headers: Record<string, string> = {}) => c.req("GET", `/api/files/${fileId}/package${q}`, undefined, headers);

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    gast = await member(t.app, ctx.owner, ctx.orgId, "gast@example.org", "guest");
    fileId = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Paket" })).json().id as string;
    await t.services.docs.saveDocumentVersion(fileId, null, full, "Testinhalt");
    clearPackageCaches();
  });
  afterAll(() => t.close());

  it("Metadaten nennen Knotenzahl der Datei und je Seite", async () => {
    const meta = (await ctx.owner.get(`/api/files/${fileId}`)).json() as { stats: { nodes: number }; pages: { id: string; nodeCount: number }[] };
    expect(meta.stats.nodes).toBe(Object.keys(full.nodes).length);
    expect(Object.fromEntries(meta.pages.map((p) => [p.id, p.nodeCount]))).toEqual({ lib: 8, screen: 4, other: 1 });
  });

  it("Kopf ohne Seiten: Wurzel und alle Seiten flach, keine Inhalte", async () => {
    const r = await get("");
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-encoding"]).toBe("gzip");
    const pkg = body(r);
    expect(Object.keys(pkg.nodes).sort()).toEqual(["0:0", "lib", "other", "screen"]);
    expect(pkg.partial).toEqual({ pages: [], nodeCounts: { lib: 8, screen: 4, other: 1 } });
    expect(pkg.variables).toEqual({});
  });

  it("Seite mit Hülle, ohne andere Seiten; unbekannte IDs werden ignoriert", async () => {
    const pkg = body(await get("?pages=screen,gibtsnicht,f"));
    expect(pkg.partial?.pages).toEqual(["screen"]);
    expect(Object.keys(pkg.nodes)).toEqual(expect.arrayContaining(["screen", "f", "btn", "t1", "t2", "v1", "v1Icon", "icon", "iconVec", "set"]));
    for (const x of ["o", "unused", "unusedVec", "v2"]) expect(pkg.nodes[x]).toBeUndefined();
    expect(Object.keys(pkg.paths).sort()).toEqual(["g1", "p1"]);
  });

  it("Orakel: Paket stellt die Seite wie das Volldokument dar", async () => {
    const doc = JSON.parse(gunzipSync((await ctx.owner.get(`/api/files/${fileId}/document`)).rawPayload).toString("utf8")) as MoqliDocument;
    const pkg = unpackGlyphs(body(await get("?pages=screen&packed=1")));
    const a = resolveTree(doc, "f", { children: buildChildIndex(doc), includeHidden: true });
    const b = resolveTree(pkg, "f", { children: buildChildIndex(pkg), includeHidden: true });
    expect(JSON.stringify(b)).toEqual(JSON.stringify(a));
  });

  it("gepackte Glyphen nur mit packed=1", async () => {
    const packed = body(await get("?pages=screen&packed=1"));
    expect(isPackedDocument(packed)).toBe(true);
    expect((packed as unknown as { glyphRuns: unknown[] }).glyphRuns).toHaveLength(1);
    expect(packed.nodes["t1"]!.derived!.text!.glyphs).toBe(0);
    const plain = body(await get("?pages=screen"));
    expect(isPackedDocument(plain)).toBe(false);
    expect(plain.nodes["t1"]!.derived!.text!.glyphs).toEqual(glyphs);
  });

  it("gleiches Ergebnis, ob das Server-Dokument geladen ist oder nicht", async () => {
    clearPackageCaches();
    const cold = body(await get("?pages=screen&packed=1"));
    await t.services.docs.load(fileId);
    clearPackageCaches();
    const warm = body(await get("?pages=screen&packed=1"));
    expect(Object.keys(warm.nodes).sort()).toEqual(Object.keys(cold.nodes).sort());
    expect(warm.nodes["f"]).toEqual(cold.nodes["f"]);
  });

  it("POST lädt zusätzliche Teilbäume samt Vorfahren und Hülle", async () => {
    const r = await ctx.owner.post(`/api/files/${fileId}/package`, { nodes: ["v2", "nix"], packed: true });
    expect(r.statusCode).toBe(200);
    const pkg = body(r);
    expect(pkg.partial?.pages).toEqual([]);
    expect(pkg.nodes["v2"]).toBeDefined();
    expect(pkg.nodes["set"]).toBeDefined();
    expect(pkg.nodes["f"]).toBeUndefined();
    const both = body(await ctx.owner.post(`/api/files/${fileId}/package`, { pages: ["other"], nodes: ["unused"] }));
    expect(both.partial?.pages).toEqual(["other"]);
    expect(both.nodes["o"]).toBeDefined();
    expect(both.nodes["unusedVec"]).toBeDefined();
    expect(Object.keys(both.paths)).toEqual(["p2"]);
  });

  it("ETag je Stand und Seiten; 304 bei unverändertem Stand, neuer ETag nach neuer Version", async () => {
    const a = await get("?pages=screen,other");
    const etag = a.headers["etag"] as string;
    expect(a.headers["cache-control"]).toBe("private, no-cache");
    // Reihenfolge egal, andere Seiten ergeben einen anderen ETag
    expect((await get("?pages=other,screen")).headers["etag"]).toBe(etag);
    expect((await get("?pages=screen")).headers["etag"]).not.toBe(etag);
    expect((await get("?pages=other,screen", ctx.owner, { "if-none-match": etag })).statusCode).toBe(304);
    const changed = make("Paket");
    changed.nodes["o"] = { ...changed.nodes["o"]!, name: "umbenannt" };
    await t.services.docs.saveDocumentVersion(fileId, null, changed, "Zweite");
    const b = await get("?pages=other,screen", ctx.owner, { "if-none-match": etag });
    expect(b.statusCode).toBe(200);
    expect(b.headers["etag"]).not.toBe(etag);
    expect(body(b).nodes["o"]!.name).toBe("umbenannt");
  });

  it("Rechte wie beim Dokument", async () => {
    const doc = await gast.client.get(`/api/files/${fileId}/document`);
    expect(doc.statusCode).toBeGreaterThanOrEqual(403);
    expect((await get("?pages=screen", gast.client)).statusCode).toBe(doc.statusCode);
    expect((await gast.client.post(`/api/files/${fileId}/package`, { pages: ["screen"] })).statusCode).toBe(doc.statusCode);
    expect((await get("?pages=screen", new Client(t.app))).statusCode).toBe(401);
  });

  it("höchstens 2000 IDs je Anfrage", async () => {
    const ids = Array.from({ length: 2001 }, (_, i) => `n${i}`);
    const r = await ctx.owner.post(`/api/files/${fileId}/package`, { pages: ids.slice(0, 1000), nodes: ids.slice(1000) });
    expect(r.statusCode).toBe(400);
    expect(r.json().error ?? r.json().message).toMatch(/höchstens 2000/);
    expect((await get(`?pages=${ids.join(",")}`)).statusCode).toBe(400);
    expect((await ctx.owner.post(`/api/files/${fileId}/package`, { nodes: ids.slice(1) })).statusCode).toBe(200);
  });
});
