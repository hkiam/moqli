/**
 * Strang X (docs/19): Server-Vorgänge für Rückgängig („Felder setzen“, „Ersetzen auf allen Seiten“) liegen klein im
 * Objektspeicher – Rückgängig und Wiederholen funktionieren nach einem Neustart bzw. Entladen; spätere fremde
 * Änderungen bleiben wie bisher stehen; je Datei höchstens 100 bzw. 50 Vorgänge.
 */
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MODEL_VERSION, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { clearLiveFields, fieldOps } from "../src/livefields.ts";
import { clearLiveReplace, replaceStore } from "../src/livefind.ts";
import { ServerOps } from "../src/serverops.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (id: string, parentId: string, position: string, characters: string) => node(id, "text", parentId, position, {
  text: { characters, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 12, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } } as Node["text"],
});
const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];

const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Vorgänge", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek" }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf" }),
    t1: text("t1", "lib", "b", "Antrag stellen"),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    inst: node("inst", "instance", "f", "a", { component: { componentId: "comp", overrides: [] } }),
    t2: text("t2", "f", "b", "Antrag prüfen"),
  },
});

describe("Strang X: Server-Vorgänge für Rückgängig dauerhaft", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const createFile = async () => {
    const fileId = randomUUID();
    const doc = sample();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Vorgänge", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: 8, pages: 2, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bibliothek", internal: false, nodeCount: 2 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 3 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  const nodesOf = async (fileId: string) => { await t.services.live.settle(fileId); return (await t.services.live.document(fileId)).doc.nodes; };
  /** wie nach einem Neustart: Speicher der Vorgänge leer, Live-Stand entladen */
  const restart = async (fileId: string) => { clearLiveFields(); clearLiveReplace(); await t.services.live.unload(fileId); };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { clearLiveFields(); clearLiveReplace(); await t.close(); });

  it("„Felder setzen“: Rückgängig und Wiederholen nach Neustart, auch „Feld entfernen“; fremde Änderung bleibt", async () => {
    const fileId = await createFile();
    const r = (await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "comp", set: { fills: red, opacity: 0.5 } }, { id: "t1", set: { name: "Fläche" } }] })).json() as { opId: string };
    await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "t1", set: { name: "Fremd" } }] });
    await restart(fileId);
    const before = fieldOps.stats.restored;
    const u = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: r.opId });
    expect(u.statusCode, u.body).toBe(200);
    expect(fieldOps.stats.restored).toBe(before + 1);
    const undo = u.json() as { opId: string; nodes: number; skipped: number };
    expect(undo).toMatchObject({ nodes: 1, skipped: 1 });
    let nodes = await nodesOf(fileId);
    expect(nodes["comp"]!.fills).toEqual([]);
    expect(nodes["comp"]!.opacity).toBe(1);
    expect(nodes["t1"]!.name).toBe("Fremd");
    // verbraucht – auch nach einem weiteren Neustart
    await restart(fileId);
    expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: r.opId })).statusCode).toBe(409);
    const redo = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: undo.opId });
    expect(redo.statusCode, redo.body).toBe(200);
    nodes = await nodesOf(fileId);
    expect(nodes["comp"]!.fills).toEqual(red);
    expect(nodes["inst"]!.fills).toEqual(red);
    // Feld entfernen: `undefined` übersteht das Ablegen
    const un = (await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "t1", set: { description: "x" } }] })).json() as { opId: string };
    await restart(fileId);
    expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: un.opId })).statusCode).toBe(200);
    expect((await nodesOf(fileId))["t1"] as unknown as Record<string, unknown>).not.toHaveProperty("description");
    // unbekannte bzw. ungültige Nummern
    expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: randomUUID() })).statusCode).toBe(409);
    expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: "../../x" })).statusCode).toBe(409);
  });

  it("„Ersetzen auf allen Seiten“: Rückgängig nach Neustart lässt fremde Änderung stehen", async () => {
    const fileId = await createFile();
    const r = (await ctx.owner.post(`/api/files/${fileId}/live/replace`, { query: "Antrag", target: "text", caseSensitive: true, replacement: "Vorgang" })).json() as { opId: string; nodes: number };
    expect(r.nodes).toBe(2);
    await t.services.changeSets.proposeApplied({ user: { id: ctx.ownerId }, via: "mcp" } as never, fileId, { title: "T", ops: [{ op: "update", id: "t2", props: { text: "Eigener Text" } }] as never });
    await restart(fileId);
    const u = await ctx.owner.post(`/api/files/${fileId}/live/replace/undo`, { opId: r.opId });
    expect(u.statusCode, u.body).toBe(200);
    expect(u.json()).toMatchObject({ nodes: 1, skipped: 1 });
    const nodes = await nodesOf(fileId);
    expect(nodes["t1"]!.text!.characters).toBe("Antrag stellen");
    expect(nodes["t2"]!.text!.characters).toBe("Eigener Text");
    expect((await ctx.owner.post(`/api/files/${fileId}/live/replace/undo`, { opId: r.opId })).statusCode).toBe(410);
    expect(replaceStore.stats.restored).toBeGreaterThan(0);
  });

  it("begrenzt je Datei: älteste Vorgänge fallen aus Speicher und Objektspeicher", async () => {
    const store = new ServerOps<{ n: number }>("probe", 3);
    const fileId = randomUUID();
    const ids: string[] = [];
    for (let n = 0; n < 5; n++) ids.push(await store.remember(t.services.blobs, fileId, { n }));
    store.forgetMemory();
    expect(await store.take(t.services.blobs, fileId, ids[0]!)).toBeUndefined();
    expect(await store.take(t.services.blobs, fileId, ids[1]!)).toBeUndefined();
    expect(await store.take(t.services.blobs, fileId, ids[4]!)).toEqual({ n: 4 });
    const keys: string[] = [];
    for await (const k of t.services.blobs.list(`files/${fileId}/live/ops/`)) keys.push(k);
    expect(keys.filter((k) => k.endsWith(".json.gz"))).toHaveLength(2);
  });
});
