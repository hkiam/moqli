/**
 * Strang W: Ansicht einer Seite im Live-Stand als einfache Objekte (`GET /api/files/:id/live/view/:pageId`) – der Browser
 * zeigt eine nur angesehene Seite ohne Seiten-Y.Doc und hängt es erst zum Bearbeiten an.
 */
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MODEL_VERSION, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Ansicht", rootId: "d", paths: { p1: "M0 0L5 5" }, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek", internal: true }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf" }),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    v: node("v", "vector", "f", "a", { derived: { fillGeometry: [{ pathId: "p1", windingRule: "nonzero" }] } }),
    inst: node("inst", "instance", "f", "b", { component: { componentId: "comp", overrides: [] } }),
  },
});

describe("Strang W: Ansicht einer Seite im Live-Stand", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const createFile = async () => {
    const fileId = randomUUID();
    const doc = sample();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Ansicht", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: 7, pages: 2, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bibliothek", internal: true, nodeCount: 1 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 3 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  const view = async (fileId: string, pageId: string) => {
    const r = await ctx.owner.req("GET", `/api/files/${fileId}/live/view/${pageId}`);
    return { status: r.statusCode, headers: r.headers, body: r.statusCode === 200 ? JSON.parse(gunzipSync(r.rawPayload).toString("utf8")) as { modelVersion: number; rootId: string; nodes: Record<string, Node>; paths: Record<string, string> } : undefined };
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });

  it("liefert die Knoten der Seite (ohne Seitenknoten) samt Pfaden im Dokumentformat, gepackt", async () => {
    const fileId = await createFile();
    const r = await view(fileId, "screen");
    expect(r.status).toBe(200);
    expect(r.headers["content-encoding"]).toBe("gzip");
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(r.body!.nodes).sort()).toEqual(["f", "inst", "v"]);
    expect(r.body!.paths["p1"]).toBe("M0 0L5 5");
    expect(r.body!.modelVersion).toBe(MODEL_VERSION);
    expect(r.body!.rootId).toBe("d");
  });

  it("zeigt ungespeicherte Live-Änderungen", async () => {
    const fileId = await createFile();
    const op = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "f", set: { name: "Live" } }] });
    expect(op.statusCode, op.body).toBe(200);
    expect((await view(fileId, "screen")).body!.nodes["f"]!.name).toBe("Live");
  });

  it("unbekannte Seite 404, ohne Anmeldung 401", async () => {
    const fileId = await createFile();
    expect((await view(fileId, "gibtsnicht")).status).toBe(404);
    const anon = await t.app.inject({ method: "GET", url: `/api/files/${fileId}/live/view/screen` });
    expect(anon.statusCode).toBe(401);
  });
});
