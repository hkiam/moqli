/** Modellversion 5: Live-Stände bekommen Geometrie aus dem vollständigen Dokument (Vektornetz nur dort) */
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc, toYDoc, Y, type MoqliDocument, type Node } from "@moqli/model";
import { clientDocument } from "../src/documents.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const base = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId: parentId as string, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 18, y: 18 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const fill = [{ type: "solid", visible: true, opacity: 1, blendMode: "normal", color: { r: 0, g: 0, b: 0, a: 1 } }] as Node["fills"];
const net = { figma: { overrideKey: "k", vectorData: { paths: [{ windingRule: "NONZERO", d: "M0 0L18 0L18 18Z" }] } } };
/** vollständiges Dokument wie aus einem älteren Import: Symbol ohne Geometrie, nur mit Vektornetz */
const full = (modelVersion: number): MoqliDocument => ({
  modelVersion, name: "Symbole", rootId: "0:0", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: Object.fromEntries([
    base("0:0", "document", null), base("0:1", "page", "0:0"),
    base("c", "component", "0:1", { name: "Mail", size: { x: 24, y: 24 } }),
    base("v", "vector", "c", { name: "Shape", fills: fill, ext: net }),
    // in Moqli geändert: andere Größe als im vollständigen Dokument → bleibt unangetastet
    base("w", "vector", "c", { name: "Gestreckt", fills: fill, ext: net, size: { x: 30, y: 18 } }),
  ].map((n) => [n.id, n])),
});

describe("Live-Dokument: Geometrie aus dem vollständigen Dokument", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const create = async (live: MoqliDocument) => {
    const id = randomUUID();
    const stored = full(3);
    await t.services.files.create(id, ctx.projectId, ctx.ownerId, {
      name: "Symbole", source: { format: "figma", originalName: "Symbole.fig", bytes: 0, figVersion: 0 },
      stats: { nodes: 5, pages: 1, variables: 0, images: 0 }, pages: [{ id: "0:1", name: "Seite", internal: false, nodeCount: 3 }],
    }, { report: {}, documentGz: gzipSync(JSON.stringify(stored)), clientDocGz: gzipSync(JSON.stringify(live)) });
    return id;
  };
  const stripped = (v: number) => {
    const d = clientDocument(full(v));
    d.nodes["w"] = { ...d.nodes["w"]!, size: { x: 30, y: 30 } };
    return d;
  };

  it("neuer Live-Stand aus einem Browser-Dokument ohne Vektornetz", async () => {
    const id = await create(stripped(4));
    const d = fromYDoc((await t.services.live.snapshot(id)).ydoc);
    expect(d.modelVersion).toBe(5);
    expect(d.nodes["v"]!.derived?.fillGeometry).toEqual([{ pathId: "vn:v:0", windingRule: "nonzero" }]);
    expect(d.paths["vn:v:0"]).toBe("M0 0L18 0L18 18Z");
    expect(d.nodes["w"]!.derived?.fillGeometry).toBeUndefined();
  });

  it("vorhandener Live-Stand der Version 4 wird beim Laden ergänzt und dauerhaft gespeichert", async () => {
    const id = await create(stripped(4));
    // Live-Stand wie auf einem Server vor dieser Version: schon migriert auf 4, aber ohne Geometrie
    const yd = toYDoc(stripped(4));
    await t.services.blobs.put(`files/${id}/live.yjs.gz`, gzipSync(Y.encodeStateAsUpdate(yd)), "application/gzip");
    await t.services.db.query("insert into live_docs (file_id, base_version, changed, updated_at) values ($1, 1, false, now())", [id]);
    const d = fromYDoc((await t.services.live.snapshot(id)).ydoc);
    expect(d.nodes["v"]!.derived?.fillGeometry?.[0]?.pathId).toBe("vn:v:0");
    expect(d.paths["vn:v:0"]).toBeTruthy();
    // Basisstand neu geschrieben: auch ein frischer Dienst sieht die Geometrie
    const { LiveDocs } = await import("../src/livedoc.ts");
    const fresh = new LiveDocs({ sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub });
    expect(fromYDoc((await fresh.snapshot(id)).ydoc).nodes["v"]!.derived?.fillGeometry).toHaveLength(1);
  });
});
