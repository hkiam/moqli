/**
 * Strang Q (docs/19): letzte Browser-Funktionen über alle Seiten großer Dateien – Assets im Dev Mode, Bildschirme
 * (Prototyp-Ziele, Usability-Tests), Musterquellen samt Verwendung und der Abgleich gebundener Werte auf nicht
 * geladenen Seiten.
 */
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, MODEL_VERSION, pageFrames, type MoqliDocument, type Node } from "@moqli/model";
import { pageDevAssets } from "@moqli/io-code";
import { loadConfig } from "../src/config.ts";
import { clearWholeFileIndex } from "../src/wholefileindex.ts";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 };
const bound = (color = blue) => [{ type: "solid" as const, color, opacity: 1, visible: true, blendMode: "normal" as const, variable: { variableId: "v-brand" } }];
const vector = (id: string, parentId: string, position: string) => node(id, "vector", parentId, position, { size: { x: 16, y: 16 } });
const pattern = (sourceId: string) => [{ type: "pattern" as const, sourceId, tile: "rect" as const, scale: 1, spacing: { x: 0, y: 0 }, align: "start" as const, opacity: 1, visible: true, blendMode: "normal" as const }];

/**
 * Seiten: Bausteine (Icon-Komponente, Bild), Start (Bildschirme, Instanz des Icons, Musterfüllung), Weitere (Bildschirm
 * mit Overlay-Einstellung, Slice, Musterfüllung), interne Bibliothek. Variable „Marke“ ist rot, die gebundenen Farben
 * stehen noch auf Blau (wie nach einer Änderung auf einer anderen Seite).
 */
const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Dateiweit Q", rootId: "d", paths: {}, assets: {}, styles: {},
  variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "m", name: "Standard" }], defaultModeId: "m" } },
  variables: { "v-brand": { id: "v-brand", name: "Marke", collectionId: "c", type: "color", valuesByMode: { m: red } } },
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bausteine" }),
    start: node("start", "page", "d", "b", { name: "Start" }),
    other: node("other", "page", "d", "c", { name: "Weitere" }),
    hidden: node("hidden", "page", "d", "d", { name: "Bibliothek", internal: true }),
    icon: node("icon", "component", "lib", "a", { name: "Icon/Stern", size: { x: 16, y: 16 } }),
    iv: vector("iv", "icon", "a"),
    tile: node("tile", "rectangle", "lib", "b", { name: "Kachel", size: { x: 24, y: 24 }, fills: bound() }),
    pic: node("pic", "rectangle", "lib", "c", { name: "Foto", size: { x: 200, y: 100 }, fills: [{ type: "image", imageHash: "abc", scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" }] }),
    home: node("home", "frame", "start", "a", { name: "Startseite", size: { x: 390, y: 844 }, transform: [1, 0, 0, 1, 0, 0] }),
    i1: node("i1", "instance", "home", "a", { name: "Icon/Stern", size: { x: 16, y: 16 }, component: { componentId: "icon", overrides: [] } }),
    bg: node("bg", "rectangle", "home", "b", { name: "Hintergrund", size: { x: 390, y: 200 }, fills: pattern("tile") }),
    btn: node("btn", "rectangle", "home", "c", { name: "Knopf", fills: bound() }),
    detail: node("detail", "frame", "start", "b", { name: "Detail", size: { x: 390, y: 844 }, transform: [1, 0, 0, 1, 500, 0] }),
    note: node("note", "text", "start", "c", { name: "Notiz" }),
    menu: node("menu", "frame", "other", "a", { name: "Menü", size: { x: 200, y: 300 }, prototype: { overlay: { position: "top-right" } } }),
    i2: node("i2", "instance", "menu", "a", { name: "Icon/Stern", size: { x: 16, y: 16 }, component: { componentId: "icon", overrides: [] } }),
    sl: node("sl", "slice", "other", "b", { name: "Ausschnitt" }),
    deko: node("deko", "rectangle", "other", "c", { name: "Deko", size: { x: 100, y: 100 }, fills: pattern("tile"), stroke: { paints: pattern("tile"), weight: 1, align: "inside" } as Node["stroke"] }),
    badge: node("badge", "rectangle", "other", "d", { name: "Badge", fills: bound() }),
    secret: node("secret", "frame", "hidden", "a", { name: "Intern" }),
  },
});

describe("Strang Q: weitere Funktionen über alle Seiten großer Dateien", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const createFile = async (doc = sample()) => {
    const fileId = randomUUID();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Dateiweit Q", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: Object.keys(doc.nodes).length, pages: 4, variables: 1, images: 0 },
      pages: [{ id: "lib", name: "Bausteine", internal: false, nodeCount: 4 }, { id: "start", name: "Start", internal: false, nodeCount: 6 },
        { id: "other", name: "Weitere", internal: false, nodeCount: 5 }, { id: "hidden", name: "Bibliothek", internal: true, nodeCount: 1 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { clearWholeFileIndex(); await t.close(); });

  it("Dev-Mode-Assets aller sichtbaren Seiten wie im Browser, Icons je Komponente einmal", async () => {
    const fileId = await createFile();
    const r = await ctx.owner.get(`/api/files/${fileId}/index/devassets`);
    expect(r.statusCode, r.body).toBe(200);
    const idx = r.json() as { version: number; total: number; truncated: boolean; pages: { id: string; assets: { kind: string; key: string; name: string; address: string }[] }[] };
    const doc = sample();
    const children = buildChildIndex(doc);
    const seen = new Set<string>();
    const want = ["lib", "start", "other"].map((id) => ({ id, assets: pageDevAssets(doc, children, id, seen) })).filter((p) => p.assets.length);
    expect(idx.pages.map((p) => ({ id: p.id, assets: p.assets }))).toEqual(want);
    // Icon nur auf der Bausteinseite (Komponente), nicht noch einmal als Instanz; Bild und Slice dabei
    expect(idx.pages.flatMap((p) => p.assets.map((a) => `${p.id}:${a.kind}:${a.name}`))).toEqual(["lib:icon:Icon/Stern", "lib:image:Foto", "other:export:Ausschnitt"]);
    expect(idx).toMatchObject({ total: 3, truncated: false });
    const again = await ctx.owner.req("GET", `/api/files/${fileId}/index/devassets`, undefined, { "if-none-match": r.headers.etag as string });
    expect(again.statusCode).toBe(304);
  });

  it("Bildschirme je Seite aus dem gespeicherten Stand und – beim Bearbeiten – aus dem Live-Stand", async () => {
    const fileId = await createFile();
    const r = (await ctx.owner.get(`/api/files/${fileId}/index/frames`)).json() as { live: boolean; pages: { id: string; frames: { id: string; name: string; overlay?: unknown }[] }[] };
    const doc = sample();
    const children = buildChildIndex(doc);
    expect(r.live).toBe(false);
    expect(r.pages).toEqual(["lib", "start", "other"].map((id) => ({ id, name: doc.nodes[id]!.name, frames: pageFrames(children.get(id) ?? []) })));
    expect(r.pages.find((p) => p.id === "start")!.frames.map((f) => f.name)).toEqual(["Startseite", "Detail"]);
    expect(r.pages.find((p) => p.id === "other")!.frames[0]).toMatchObject({ id: "menu", overlay: { position: "top-right" } });
    // interne Seite fehlt
    expect(r.pages.some((p) => p.id === "hidden")).toBe(false);

    // neuer Bildschirm im Live-Stand: nur mit live=1 sichtbar
    await t.services.changeSets.proposeApplied({ user: { id: ctx.ownerId }, via: "mcp" } as never, fileId, { title: "T", ops: [{ op: "create", ref: "neu", type: "frame", parent: "other", props: { name: "Einstellungen", width: 390, height: 844 } }] as never });
    const saved = (await ctx.owner.get(`/api/files/${fileId}/index/frames`)).json() as typeof r;
    expect(saved.pages.find((p) => p.id === "other")!.frames.map((f) => f.name)).toEqual(["Menü"]);
    const lr = await ctx.owner.get(`/api/files/${fileId}/index/frames?live=1`);
    expect(lr.headers["cache-control"]).toBe("no-store");
    const live = lr.json() as typeof r;
    // Regression: neue Ebene direkt auf einer nicht geladenen Seite ließ die übrigen Ebenen der Seite verschwinden
    expect(Object.values((await t.services.live.document(fileId)).doc.nodes).filter((n) => n.parentId === "other").map((n) => n.name).sort()).toEqual(["Ausschnitt", "Badge", "Deko", "Einstellungen", "Menü"]);
    expect(live.live).toBe(true);
    expect(live.pages.find((p) => p.id === "other")!.frames.map((f) => f.name)).toEqual(["Menü", "Einstellungen"]);
    expect(t.services.live.stats().files.find((f) => f.fileId === fileId)?.paged?.full).toBe(false);
  });

  it("Musterquellen und ihre Verwendung je Seite", async () => {
    const fileId = await createFile();
    const r = (await ctx.owner.get(`/api/files/${fileId}/index/patterns`)).json() as { pages: { id: string; sources: { id: string; name: string }[]; uses: Record<string, number> }[] };
    const byId = Object.fromEntries(r.pages.map((p) => [p.id, p]));
    expect(byId["lib"]!.sources.map((s) => s.name).sort()).toEqual(["Foto", "Icon/Stern", "Kachel"]);
    // Bildschirme (größer als 400 px) sind keine Quellen; kleine Ebenen direkt auf der Seite schon
    expect(byId["start"]!.sources.map((s) => s.name)).toEqual(["Notiz"]);
    expect(byId["start"]!.uses).toEqual({ tile: 1 });
    // Füllung und Kontur derselben Ebene zählen einmal
    expect(byId["other"]!.uses).toEqual({ tile: 1 });
    const live = (await ctx.owner.get(`/api/files/${fileId}/index/patterns?live=1`)).json() as typeof r & { live: boolean };
    expect(live.live).toBe(true);
    expect(live.pages.map((p) => p.uses)).toEqual(r.pages.map((p) => p.uses));
  });

  it("gebundene Werte auf nicht geladenen Seiten nachziehen, geladene Seiten auslassen", async () => {
    const fileId = await createFile();
    const r = await ctx.owner.post(`/api/files/${fileId}/live/bindings`, { skip: ["start"] });
    expect(r.statusCode, r.body).toBe(200);
    const res = r.json() as { nodes: number; pages: string[] };
    expect(res.nodes).toBe(2);
    expect(res.pages.sort()).toEqual(["lib", "other"]);
    const doc = (await t.services.live.document(fileId)).doc;
    const color = (id: string) => (doc.nodes[id]!.fills[0] as { color: unknown }).color;
    expect(color("tile")).toEqual(red);
    expect(color("badge")).toEqual(red);
    // geladene Seite gleicht der Browser selbst ab
    expect(color("btn")).toEqual(blue);
    const rows = await t.services.db.query<{ doc_id: string }>("select distinct doc_id from live_updates where file_id = $1", [fileId]);
    expect(rows.map((x) => x.doc_id).sort()).toEqual(["page:lib", "page:other"]);
    expect(t.services.live.stats().files.find((f) => f.fileId === fileId)?.paged?.full).toBe(false);
    // zweiter Aufruf: nichts mehr zu tun
    expect(((await ctx.owner.post(`/api/files/${fileId}/live/bindings`, { skip: ["start"] })).json() as { nodes: number }).nodes).toBe(0);
  });

  it("Rechte: lesen für die Listen, bearbeiten für den Abgleich", async () => {
    const fileId = await createFile();
    const gast = await member(t.app, ctx.owner, ctx.orgId, "gast-q@example.org", "guest");
    for (const path of ["index/devassets", "index/frames", "index/patterns"]) {
      expect((await gast.client.get(`/api/files/${fileId}/${path}`)).statusCode, path).toBe(404);
      expect((await new Client(t.app).get(`/api/files/${fileId}/${path}`)).statusCode, path).toBe(401);
    }
    expect((await gast.client.post(`/api/files/${fileId}/live/bindings`, {})).statusCode).toBe(404);
    expect((await new Client(t.app).post(`/api/files/${fileId}/live/bindings`, {})).statusCode).toBe(401);
  });
});
