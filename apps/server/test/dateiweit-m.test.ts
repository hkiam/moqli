/**
 * Strang M (docs/19): dateiweite Funktionen für seitenweise geöffnete große Dateien – Suchen und Ersetzen über alle
 * Seiten des Live-Stands (Änderungssatz nur auf betroffenen Seiten, Rückgängig/Wiederholen über den Server) und die
 * Export-Liste aller Seiten aus dem gespeicherten Stand.
 */
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, MODEL_VERSION, pageExportMarks, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { clearLiveReplace } from "../src/livefind.ts";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (id: string, parentId: string, position: string, characters: string) => node(id, "text", parentId, position, {
  text: { characters, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 12, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } } as Node["text"],
});
const png2x = { format: "png" as const, constraint: { type: "scale" as const, value: 2 }, suffix: "@2x" };

/** drei Seiten mit Texten, Komponente mit Export-Einstellung, Instanz davon, Slice; interne Seite */
const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Dateiweit", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bausteine" }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    other: node("other", "page", "d", "c", { name: "Weitere" }),
    hidden: node("hidden", "page", "d", "d", { name: "Bibliothek", internal: true }),
    comp: node("comp", "component", "lib", "a", { name: "Icon", exportSettings: [{ format: "svg", constraint: { type: "scale", value: 1 }, suffix: "" }] }),
    t1: text("t1", "lib", "b", "Antrag stellen"),
    f: node("f", "frame", "screen", "a", { name: "Start", size: { x: 400, y: 300 }, exportSettings: [png2x] }),
    inst: node("inst", "instance", "f", "a", { component: { componentId: "comp", overrides: [] } }),
    t2: text("t2", "f", "b", "Antrag prüfen und Antrag senden"),
    o: node("o", "frame", "other", "a", { name: "Antragsliste" }),
    t3: text("t3", "o", "a", "Kein Antrag"),
    sl: node("sl", "slice", "other", "b", { name: "Ausschnitt" }),
    off: node("off", "frame", "other", "c", { visible: false, exportSettings: [png2x] }),
    t4: text("t4", "hidden", "a", "Antrag (intern)"),
  },
});

describe("Strang M: dateiweit über Seiten großer Dateien", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const createFile = async (doc = sample()) => {
    const fileId = randomUUID();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Dateiweit", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: Object.keys(doc.nodes).length, pages: 4, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bausteine", internal: false, nodeCount: 2 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 3 },
        { id: "other", name: "Weitere", internal: false, nodeCount: 4 }, { id: "hidden", name: "Bibliothek", internal: true, nodeCount: 1 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  const texts = async (fileId: string) => {
    const doc = (await t.services.live.document(fileId)).doc;
    return Object.fromEntries(["t1", "t2", "t3", "t4"].map((id) => [id, doc.nodes[id]?.text?.characters]));
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { clearLiveReplace(); await t.close(); });

  it("Suche im Live-Stand über alle sichtbaren Seiten, geladene Seiten auslassbar", async () => {
    const fileId = await createFile();
    const r = (await ctx.owner.post(`/api/files/${fileId}/live/find`, { query: "antrag", target: "text" })).json() as { total: number; hits: { id: string; pageId: string; ranges: unknown[] }[] };
    expect(r.hits.map((h) => [h.id, h.pageId])).toEqual([["t1", "lib"], ["t2", "screen"], ["t3", "other"]]);
    expect(r.hits.find((h) => h.id === "t2")!.ranges).toHaveLength(2);
    const skip = (await ctx.owner.post(`/api/files/${fileId}/live/find`, { query: "antrag", target: "text", skip: ["screen"] })).json() as { hits: { id: string }[] };
    expect(skip.hits.map((h) => h.id)).toEqual(["t1", "t3"]);
    const names = (await ctx.owner.post(`/api/files/${fileId}/live/find`, { query: "antrags", target: "names" })).json() as { hits: { id: string }[] };
    expect(names.hits.map((h) => h.id)).toEqual(["o"]);
    // ReDoS: Zeitgrenze statt blockiertem Server, ungültige Anfrage
    expect((await ctx.owner.post(`/api/files/${fileId}/live/find`, { query: "", target: "text" })).statusCode).toBe(400);
  });

  it("Ersetzen über alle Seiten als Änderungssatz nur auf betroffenen Seiten, Rückgängig und Wiederholen", async () => {
    const fileId = await createFile();
    const r = await ctx.owner.post(`/api/files/${fileId}/live/replace`, { query: "Antrag", target: "text", caseSensitive: true, replacement: "Vorgang" });
    expect(r.statusCode, r.body).toBe(200);
    const res = r.json() as { opId: string; count: number; nodes: number; pages: string[]; label: string };
    expect(res).toMatchObject({ count: 4, nodes: 3 });
    expect(res.pages.sort()).toEqual(["lib", "other", "screen"]);
    expect(res.label).toContain("Antrag");
    // interne Seite bleibt (wie die Suche „Alle Seiten“)
    expect(await texts(fileId)).toEqual({ t1: "Vorgang stellen", t2: "Vorgang prüfen und Vorgang senden", t3: "Kein Vorgang", t4: "Antrag (intern)" });
    const rows = await t.services.db.query<{ doc_id: string }>("select distinct doc_id from live_updates where file_id = $1", [fileId]);
    expect(rows.map((x) => x.doc_id).sort()).toEqual(["page:lib", "page:other", "page:screen"]);
    expect(t.services.live.stats().files.find((f) => f.fileId === fileId)?.paged?.full).toBe(false);

    // jemand ändert einen Text danach: Rückgängig lässt ihn stehen
    await t.services.changeSets.proposeApplied({ user: { id: ctx.ownerId }, via: "mcp" } as never, fileId, { title: "T", ops: [{ op: "update", id: "t3", props: { text: "Eigener Text" } }] as never });
    const u = await ctx.owner.post(`/api/files/${fileId}/live/replace/undo`, { opId: res.opId });
    expect(u.statusCode, u.body).toBe(200);
    const undo = u.json() as { opId: string; nodes: number; skipped: number };
    expect(undo).toMatchObject({ nodes: 2, skipped: 1 });
    expect(await texts(fileId)).toMatchObject({ t1: "Antrag stellen", t2: "Antrag prüfen und Antrag senden", t3: "Eigener Text" });
    // derselbe Vorgang geht nur einmal; der Gegenvorgang stellt wieder her
    expect((await ctx.owner.post(`/api/files/${fileId}/live/replace/undo`, { opId: res.opId })).statusCode).toBe(410);
    const redo = (await ctx.owner.post(`/api/files/${fileId}/live/replace/undo`, { opId: undo.opId })).json() as { nodes: number };
    expect(redo.nodes).toBe(2);
    expect(await texts(fileId)).toMatchObject({ t1: "Vorgang stellen", t3: "Eigener Text" });
  });

  it("Ebenennamen mit Muster, Rechte, Zeitgrenze", async () => {
    const fileId = await createFile();
    const r = (await ctx.owner.post(`/api/files/${fileId}/live/replace`, { query: "^Antragsliste$", target: "names", regex: true, replacement: "Liste/{type}" })).json() as { nodes: number };
    expect(r.nodes).toBe(1);
    expect((await t.services.live.document(fileId)).doc.nodes["o"]!.name).toBe("Liste/frame");
    // Rechte wie die Datei: Gast ohne Zugriff sieht sie nicht, ohne Anmeldung 401
    const gast = await member(t.app, ctx.owner, ctx.orgId, "gast-m@example.org", "guest");
    for (const [path, body] of [["find", { query: "Antrag", target: "text" }], ["replace", { query: "Antrag", target: "text", replacement: "x" }], ["replace/undo", { opId: "x" }]] as const) {
      expect((await gast.client.post(`/api/files/${fileId}/live/${path}`, body)).statusCode, path).toBe(404);
      expect((await new Client(t.app).post(`/api/files/${fileId}/live/${path}`, body)).statusCode, path).toBe(401);
    }
    // katastrophales Backtracking: 422 statt blockiertem Server
    const big = sample();
    big.nodes["t5"] = text("t5", "o", "z", `${"a".repeat(40)}!`);
    const f2 = await createFile(big);
    const slow = await ctx.owner.post(`/api/files/${f2}/live/replace`, { query: "(a+)+$", target: "text", regex: true, replacement: "x" });
    expect([200, 422]).toContain(slow.statusCode);
  });

  it("Export-Liste aller sichtbaren Seiten wie im Browser (Komponenten, Slices, ausgeblendete oberste Ebenen nicht)", async () => {
    const fileId = await createFile();
    const r = await ctx.owner.get(`/api/files/${fileId}/index/exports`);
    expect(r.statusCode, r.body).toBe(200);
    const idx = r.json() as { version: number; total: number; truncated: boolean; pages: { id: string; marks: { address: string; name: string; settings: unknown[] }[] }[] };
    const doc = sample();
    const children = buildChildIndex(doc);
    const want = ["lib", "screen", "other"].map((id) => ({ id, marks: pageExportMarks(doc, children, id) })).filter((p) => p.marks.length);
    expect(idx.pages.map((p) => ({ id: p.id, marks: p.marks }))).toEqual(want);
    expect(idx.pages.find((p) => p.id === "screen")!.marks.map((m) => m.name)).toEqual(["Start"]);
    expect(idx.pages.find((p) => p.id === "other")!.marks.map((m) => m.name)).toEqual(["Ausschnitt"]);
    expect(idx).toMatchObject({ total: 3, truncated: false });
    // ETag je Version
    const again = await ctx.owner.req("GET", `/api/files/${fileId}/index/exports`, undefined, { "if-none-match": r.headers.etag as string });
    expect(again.statusCode).toBe(304);
  });
});
