/**
 * Strang U: „Felder setzen“ über `/live/ops` – der Server schreibt Felder von Ebenen (z. B. der Hauptkomponente auf einer
 * nicht geladenen Bibliotheksseite) direkt ins Seiten-Doc, ohne Gesamtsicht; Instanzen auf allen Seiten folgen, Abonnenten
 * bekommen `yclosure`; Rückgängig/Wiederholen über die Vorgangsnummer lässt spätere fremde Änderungen stehen.
 */
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MODEL_VERSION, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];

const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Felder", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek" }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    other: node("other", "page", "d", "c", { name: "Weitere" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf", size: { x: 40, y: 20 } }),
    cr: node("cr", "rectangle", "comp", "a"),
    cb: node("cb", "frame", "comp", "b"),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    inst: node("inst", "instance", "f", "a", { size: { x: 40, y: 20 }, component: { componentId: "comp", overrides: [] } }),
    o: node("o", "frame", "other", "a"),
    inst2: node("inst2", "instance", "o", "a", { size: { x: 40, y: 20 }, component: { componentId: "comp", overrides: [] } }),
  },
});

function fakeSse(t: TestApp, fileId: string, clientId: string, userId: string) {
  const events: { event: string; data: Record<string, unknown> }[] = [];
  const res = {
    writeHead() { return res; },
    write(s: string) {
      const m = /^event: (\S+)\ndata: (.*)\n\n$/s.exec(s);
      if (m) events.push({ event: m[1]!, data: JSON.parse(m[2]!) as Record<string, unknown> });
      return true;
    },
    end() {},
    on() { return res; },
  };
  t.services.hub.connect(fileId, clientId, { id: userId, name: "T" }, res as unknown as ServerResponse);
  return { of: (name: string) => events.filter((e) => e.event === name) };
}

describe("Strang U: Felder setzen über /live/ops", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;

  const createFile = async () => {
    const fileId = randomUUID();
    const doc = sample();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Felder", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: 10, pages: 3, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bibliothek", internal: false, nodeCount: 2 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 2 }, { id: "other", name: "Weitere", internal: false, nodeCount: 2 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  const nodesOf = async (fileId: string) => { await t.services.live.settle(fileId); return (await t.services.live.document(fileId)).doc.nodes; };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });

  it("setzt Felder im Seiten-Doc, Instanzen auf allen Seiten folgen, Hülle-Hinweis an Abonnenten, ohne Gesamtsicht", async () => {
    const fileId = await createFile();
    const sse = fakeSse(t, fileId, "B", ctx.ownerId);
    expect((await ctx.owner.post(`/api/files/${fileId}/live/subscribe`, { clientId: "B", docs: ["head", "page:screen"] })).statusCode).toBe(200);
    const r = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "comp", set: { fills: red, name: "Knopf rot" } }, { id: "cr", set: { derived: { fillGeometry: [{ pathId: "pz", windingRule: "nonzero" }] } } }], paths: { pz: "M0 0L1 1" }, label: "Übertragen" });
    expect(r.statusCode, r.body).toBe(200);
    const res = r.json() as { opId: string; label: string; pages: string[]; nodes: number; skipped: number };
    expect(res).toMatchObject({ label: "Übertragen", pages: ["lib"], nodes: 2, skipped: 0 });
    const nodes = await nodesOf(fileId);
    expect(nodes["comp"]!.fills).toEqual(red);
    expect(nodes["comp"]!.name).toBe("Knopf rot");
    expect(nodes["inst"]!.fills).toEqual(red);
    expect(nodes["inst2"]!.fills).toEqual(red);
    const doc = (await t.services.live.document(fileId)).doc;
    expect(doc.paths["pz"]).toBe("M0 0L1 1");
    expect(sse.of("yclosure").some((e) => e.data["pageId"] === "screen")).toBe(true);
    expect(t.services.live.stats().files.find((f) => f.fileId === fileId)?.paged?.full).toBe(false);
    const rows = await t.services.db.query<{ doc_id: string }>("select distinct doc_id from live_updates where file_id = $1", [fileId]);
    expect(rows.map((x) => x.doc_id)).toContain("page:lib");
  });

  it("Rückgängig lässt spätere fremde Änderungen stehen, Wiederholen über den Gegenvorgang, verbrauchte Nummer 409", async () => {
    const fileId = await createFile();
    const r = (await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "comp", set: { fills: red, opacity: 0.5 } }, { id: "cr", set: { name: "Fläche" } }] })).json() as { opId: string };
    // jemand anders ändert danach einen der Werte
    const again = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "cr", set: { name: "Fremd" } }] });
    expect(again.statusCode).toBe(200);
    const u = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: r.opId });
    expect(u.statusCode, u.body).toBe(200);
    const undo = u.json() as { opId: string; nodes: number; skipped: number };
    expect(undo).toMatchObject({ nodes: 1, skipped: 1 });
    let nodes = await nodesOf(fileId);
    expect(nodes["comp"]!.fills).toEqual([]);
    expect(nodes["comp"]!.opacity).toBe(1);
    expect(nodes["cr"]!.name).toBe("Fremd");
    expect(nodes["inst2"]!.fills).toEqual([]);
    expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: r.opId })).statusCode).toBe(409);
    const redo = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: undo.opId });
    expect(redo.statusCode, redo.body).toBe(200);
    nodes = await nodesOf(fileId);
    expect(nodes["comp"]!.fills).toEqual(red);
    expect(nodes["inst2"]!.fills).toEqual(red);
    // Feld entfernen (unset) und zurück
    const un = (await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "comp", unset: ["fills"] }] })).json() as { opId: string };
    expect((await nodesOf(fileId))["comp"]!.fills).toEqual([]);
    await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: un.opId });
    expect((await nodesOf(fileId))["comp"]!.fills).toEqual(red);
  });

  it("„pin“ (Übertragen): die Instanz behält beim Rückgängig ihre Änderung, andere Instanzen folgen zurück", async () => {
    const fileId = await createFile();
    // Ausgangslage nach dem Übertragen: Instanz „inst“ ist schon rot (ihre Änderung), die Komponente noch nicht
    await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "inst", set: { fills: red } }] });
    const r = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "comp", set: { fills: red } }], pin: ["inst"] });
    expect(r.statusCode, r.body).toBe(200);
    let nodes = await nodesOf(fileId);
    expect(nodes["inst2"]!.fills).toEqual(red);
    const u = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: (r.json() as { opId: string }).opId });
    expect(u.statusCode, u.body).toBe(200);
    nodes = await nodesOf(fileId);
    expect(nodes["comp"]!.fills).toEqual([]);
    expect(nodes["inst2"]!.fills).toEqual([]);
    // ohne „pin“ zöge die Instanz mit (sie war gleich der Komponente) – so behält sie ihre Änderung
    expect(nodes["inst"]!.fills).toEqual(red);
  });

  it("Strang AA: umhängen und anordnen innerhalb der Seite, Rückgängig; andere Seite, Zyklus und Typ abgelehnt", async () => {
    const fileId = await createFile();
    const msg = (r: { json(): unknown }) => { const j = r.json() as { error?: string; message?: string }; return j.error ?? j.message; };
    const r = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "cr", set: { parentId: "cb", position: "a" } }], label: "Ebene umhängen" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ pages: ["lib"], nodes: 1, skipped: 0 });
    let nodes = await nodesOf(fileId);
    expect(nodes["cr"]).toMatchObject({ parentId: "cb", position: "a" });
    const u = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: (r.json() as { opId: string }).opId });
    expect(u.statusCode, u.body).toBe(200);
    nodes = await nodesOf(fileId);
    expect(nodes["cr"]).toMatchObject({ parentId: "comp", position: "a" });
    // nur Reihenfolge
    expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "cr", set: { position: "c" } }] })).statusCode).toBe(200);
    expect((await nodesOf(fileId))["cr"]!.position).toBe("c");
    const other = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "comp", set: { parentId: "screen" } }] });
    expect(other.statusCode).toBe(400);
    expect(msg(other)).toContain("Auf Seite verschieben");
    const cycle = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "comp", set: { parentId: "cb" } }] });
    expect(cycle.statusCode).toBe(400);
    expect(msg(cycle)).toContain("in sich selbst");
    const type = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "cr", set: { type: "ellipse" } }] });
    expect(type.statusCode).toBe(400);
    expect(msg(type)).toContain("geladenen Seite");
    nodes = await nodesOf(fileId);
    expect(nodes["comp"]!.parentId).toBe("lib");
    expect(nodes["cr"]!.type).toBe("rectangle");
  });

  it("Struktur nicht über „Felder setzen“, unbekannte Ebenen übersprungen, Rechte", async () => {
    const fileId = await createFile();
    const bad = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "comp", set: { id: "neu" } }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error ?? bad.json().message).toContain("geladenen Seite");
    const gone = (await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "gibtsnicht", set: { name: "x" } }] })).json() as { nodes: number; skipped: number };
    expect(gone).toMatchObject({ nodes: 0, skipped: 1 });
    const gast = await member(t.app, ctx.owner, ctx.orgId, `gast-u-${randomUUID().slice(0, 6)}@example.org`, "guest");
    const body = { op: "set-fields", nodes: [{ id: "comp", set: { name: "x" } }] };
    expect((await gast.client.post(`/api/files/${fileId}/live/ops`, body)).statusCode).toBe(404);
    expect((await new Client(t.app).post(`/api/files/${fileId}/live/ops`, body)).statusCode).toBe(401);
    expect((await nodesOf(fileId))["comp"]!.name).toBe("Knopf");
  });
});
