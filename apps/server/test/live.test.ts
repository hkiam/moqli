import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeUpdate, MODEL_VERSION, findCycles, fromYDoc, insertNodes, setNodeFields, Y, type MoqliDocument, type Node } from "@moqli/model";
import { liveDocumentOf } from "../src/livedocument.ts";
import { LiveDocs } from "../src/livedoc.ts";
import { member, setup, testApp, type Client, type TestApp } from "./helpers.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc: MoqliDocument = {
  modelVersion: MODEL_VERSION, name: "Live", rootId: "0:0", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    "0:0": node("0:0", null, "!", { type: "document" }),
    "0:1": node("0:1", "0:0", "a", { type: "page", name: "Seite" }),
    "1:1": node("1:1", "0:1", "a", { name: "Karte" }),
    "1:2": node("1:2", "0:1", "b", { name: "Liste" }),
  },
};

describe("Live-Dokument: gemeinsames Bearbeiten", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  let viewer: Client;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    fileId = randomUUID();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Live", source: { format: "figma", originalName: "Live.fig", bytes: 0, figVersion: 0 },
      stats: { nodes: 4, pages: 1, variables: 0, images: 0 }, pages: [{ id: "0:1", name: "Seite", internal: false, nodeCount: 2 }],
    }, { source: new Uint8Array(), report: {}, clientDocGz: gzipSync(JSON.stringify(doc)) });
    const v = await member(t.app, ctx.owner, ctx.orgId, "viewer@example.org");
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: "viewer" });
    viewer = v.client;
  });
  afterAll(async () => { await t.close(); });

  /** Replikat eines Clients: holt fehlende Updates, schickt eigene */
  async function replica(c: Client) {
    const ydoc = new Y.Doc();
    const pull = async () => {
      const res = await c.req("GET", `/api/files/${fileId}/sync?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(ydoc)))}`);
      expect(res.statusCode).toBe(200);
      const raw = res.rawPayload;
      Y.applyUpdate(ydoc, res.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw, "remote");
      return res;
    };
    const outbox: Uint8Array[] = [];
    ydoc.on("update", (u: Uint8Array, origin: unknown) => { if (origin !== "remote") outbox.push(u); });
    const push = async () => {
      const u = Y.mergeUpdates(outbox.splice(0));
      return c.post(`/api/files/${fileId}/sync`, { update: encodeUpdate(u), clientId: "test" });
    };
    const res = await pull();
    return { ydoc, pull, push, res };
  }

  it("liefert das Dokument, verteilt Änderungen und prüft Rechte", async () => {
    const a = await replica(ctx.owner);
    expect(fromYDoc(a.ydoc)).toEqual(doc);
    const b = await replica(viewer);

    setNodeFields(a.ydoc, "1:1", { name: "Karte neu" });
    expect((await a.push()).json()).toEqual({ applied: true });
    await b.pull();
    expect(fromYDoc(b.ydoc).nodes["1:1"]!.name).toBe("Karte neu");

    // Ansehen darf nicht schreiben
    setNodeFields(b.ydoc, "1:2", { name: "verboten" });
    expect((await b.push()).statusCode).toBe(403);
    expect((await t.app.inject({ method: "GET", url: `/api/files/${fileId}/sync` })).statusCode).toBe(401);
    expect((await ctx.owner.post(`/api/files/${fileId}/sync`, { update: "kein base64!" })).statusCode).toBe(400);
  });


  it("voller Stand für neue Clients: einmal kodiert, nach jeder Änderung neu", async () => {
    // groß genug, dass gepackt verschickt wird
    const a = await replica(ctx.owner);
    a.ydoc.transact(() => { for (let i = 0; i < 300; i++) insertNodes(a.ydoc, [node(`big:${i}`, "0:1", `z${String(i).padStart(4, "0")}`, { name: `Ebene mit langem Namen ${i}` })]); });
    await a.push();
    const b = await replica(ctx.owner), c = await replica(viewer);
    expect(b.res.headers["content-encoding"]).toBe("gzip");
    expect(fromYDoc(b.ydoc)).toEqual(fromYDoc(a.ydoc));
    expect(fromYDoc(c.ydoc)).toEqual(fromYDoc(a.ydoc));
    // gemerkt: dieselben Bytes für beide
    expect(Buffer.compare(b.res.rawPayload, c.res.rawPayload)).toBe(0);
    setNodeFields(a.ydoc, "big:7", { name: "geändert" });
    await a.push();
    const d = await replica(viewer);
    expect(fromYDoc(d.ydoc).nodes["big:7"]!.name).toBe("geändert");
    // Live-Dokument für lesende Anfragen: gemerkt je Stand, neu nach Änderungen
    const one = liveDocumentOf(await t.services.live.snapshot(fileId));
    expect(liveDocumentOf(await t.services.live.snapshot(fileId))).toBe(one);
    setNodeFields(a.ydoc, "big:7", { name: "noch einmal" });
    await a.push();
    const two = liveDocumentOf(await t.services.live.snapshot(fileId));
    expect(two).not.toBe(one);
    expect(two.nodes["big:7"]!.name).toBe("noch einmal");
  });

  it("speichert dauerhaft: ein neuer Dienst lädt Basisstand plus Updates", async () => {
    const fresh = new LiveDocs({ sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub });
    const { ydoc } = await fresh.snapshot(fileId);
    expect(fromYDoc(ydoc).nodes["1:1"]!.name).toBe("Karte neu");
    expect(fromYDoc(ydoc).nodes["1:2"]!.name).toBe("Liste");
  });

  it("repariert Zyklen aus gleichzeitigem Verschieben auf dem Server", async () => {
    const a = await replica(ctx.owner), b = await replica(ctx.owner);
    setNodeFields(a.ydoc, "1:1", { parentId: "1:2" });
    setNodeFields(b.ydoc, "1:2", { parentId: "1:1" });
    await a.push(); await b.push();
    const { ydoc } = await t.services.live.snapshot(fileId);
    expect(findCycles(ydoc)).toEqual([]);
    expect(fromYDoc(ydoc).nodes["1:1"]!.parentId).toBe("0:1");
  });
  it("nimmt große Änderungen binär und gzip-gepackt an", async () => {
    const a = await replica(ctx.owner);
    setNodeFields(a.ydoc, "1:2", { name: "Liste binär" });
    const u = Y.encodeStateAsUpdate(a.ydoc);
    const bin = (body: Buffer, headers: Record<string, string>) => t.app.inject({ method: "POST", url: `/api/files/${fileId}/sync`, payload: body, headers: { cookie: ctx.owner.cookie, "content-type": "application/octet-stream", "x-requested-with": "moqli", ...headers } });
    expect((await bin(gzipSync(u), { "x-moqli-encoding": "gzip", "x-moqli-client": "bin" })).json()).toEqual({ applied: true });
    const b = await replica(viewer);
    expect(fromYDoc(b.ydoc).nodes["1:2"]!.name).toBe("Liste binär");
    // kaputtes gzip ist unlesbar, zu groß entpackt dagegen 413
    expect((await bin(Buffer.from("kein gzip"), { "x-moqli-encoding": "gzip" })).statusCode).toBe(400);
    expect((await bin(gzipSync(Buffer.alloc(257 * 1024 * 1024)), { "x-moqli-encoding": "gzip" })).statusCode).toBe(413);
    // ohne Bearbeitungsrecht
    expect((await t.app.inject({ method: "POST", url: `/api/files/${fileId}/sync`, payload: gzipSync(u), headers: { cookie: viewer.cookie, "content-type": "application/octet-stream", "x-moqli-encoding": "gzip", "x-requested-with": "moqli" } })).statusCode).toBe(403);
  });
});
