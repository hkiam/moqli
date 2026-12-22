/**
 * Review-Korrekturen Browser (docs/19 „Review-Korrekturen Browser (28.11.2026)“), Server-Teil:
 * - Befund 1: Die Nummer der Knoten-Updates einer Seite zählt auch ohne Zuschauer weiter – wer die Ansicht vor seinem
 *   Abo holte, erkennt eine Änderung dazwischen als Lücke.
 * - Befund 2: Die Abo-Antwort nennt je Ansicht die Nummer des letzten Knoten-Updates und – hält der Client zugleich das
 *   Seiten-Doc – dessen Zustandsvektor (Übergang Seiten-Doc → Ansicht ohne verlorenes Update).
 */
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodeUpdate, encodeUpdate, MODEL_VERSION, nodesMap, setNodeField, Y, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { setup, testApp, type Client, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Review", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    screen: node("screen", "page", "d", "a", { name: "Bildschirm" }),
    f: node("f", "frame", "screen", "a"),
    g: node("g", "frame", "screen", "b"),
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

async function editor(c: Client, fileId: string, clientId: string, page: string) {
  const d = new Y.Doc();
  const res = await c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(`page:${page}`)}?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(d)))}`);
  expect(res.statusCode, res.body).toBe(200);
  Y.applyUpdate(d, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
  await c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs: ["head", `page:${page}`] });
  return {
    doc: d,
    async change(fn: (nodes: Y.Map<Y.Map<unknown>>) => void) {
      const us: Uint8Array[] = [];
      const h = (u: Uint8Array) => us.push(u);
      d.on("update", h);
      d.transact(() => fn(nodesMap(d) as Y.Map<Y.Map<unknown>>), "local");
      d.off("update", h);
      const r = await c.post(`/api/files/${fileId}/sync/${encodeURIComponent(`page:${page}`)}`, { update: encodeUpdate(Y.mergeUpdates(us)), clientId });
      expect(r.statusCode, r.body).toBe(200);
    },
  };
}

describe("Review-Korrekturen Browser: Server", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const createFile = async () => {
    const fileId = randomUUID();
    const doc = sample();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Review", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: 4, pages: 1, variables: 0, images: 0 },
      pages: [{ id: "screen", name: "Bildschirm", internal: false, nodeCount: 3 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  const view = async (fileId: string, pageId: string) => {
    const r = await ctx.owner.req("GET", `/api/files/${fileId}/live/view/${pageId}`);
    expect(r.statusCode).toBe(200);
    return JSON.parse(gunzipSync(r.rawPayload).toString("utf8")) as { seq: number };
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });

  it("Befund 1: Nummer zählt auch ohne Zuschauer – eine Änderung vor dem Abo erscheint als Lücke", async () => {
    const fileId = await createFile();
    const ed = await editor(ctx.owner, fileId, "e1", "screen");
    fakeSse(t, fileId, "e1", ctx.ownerId);
    // Zuschauer holt die Ansicht (noch ohne Abo, z. B. nach einem Verbindungsabbruch)
    const before = await view(fileId, "screen");
    await ed.change((n) => setNodeField(n.get("g")!, "name", "Dazwischen"));
    const zuschauer = fakeSse(t, fileId, "z1", ctx.ownerId);
    await ctx.owner.post(`/api/files/${fileId}/live/subscribe`, { clientId: "z1", docs: ["head", "view:screen"] });
    await ed.change((n) => setNodeField(n.get("f")!, "name", "Danach"));
    const [p] = zuschauer.of("yview").map((e) => e.data as { seq: number; prev: number });
    // der Vorgänger ist nicht der Stand der Ansicht: Client holt neu
    expect(p!.prev).not.toBe(before.seq);
    expect(p!.prev).toBeGreaterThan(before.seq);
    expect((await view(fileId, "screen")).seq).toBe(p!.seq);
  });

  it("Befund 2: Abo-Antwort nennt je Ansicht die Nummer, im Übergang dazu den Zustandsvektor des Seiten-Docs", async () => {
    const fileId = await createFile();
    const ed = await editor(ctx.owner, fileId, "e2", "screen");
    fakeSse(t, fileId, "e2", ctx.ownerId);
    fakeSse(t, fileId, "z2", ctx.ownerId);
    await ed.change((n) => setNodeField(n.get("f")!, "name", "Eins"));
    const seq = (await view(fileId, "screen")).seq;
    expect(seq).toBeGreaterThan(0);
    const only = (await ctx.owner.post(`/api/files/${fileId}/live/subscribe`, { clientId: "z2", docs: ["head", "view:screen"] })).json() as { views?: Record<string, { seq: number; sv?: string }> };
    expect(only.views?.["screen"]).toEqual({ seq });
    const both = (await ctx.owner.post(`/api/files/${fileId}/live/subscribe`, { clientId: "z2", docs: ["head", "page:screen", "view:screen"] })).json() as { views?: Record<string, { seq: number; sv?: string }> };
    expect(both.views?.["screen"]?.seq).toBe(seq);
    const sv = Y.decodeStateVector(decodeUpdate(both.views!["screen"]!.sv!));
    expect([...sv]).toEqual([...Y.decodeStateVector(Y.encodeStateVector(ed.doc))]);
  });
});
