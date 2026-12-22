/**
 * Strang AH: Zuschauer einer angesehenen Seite (Abo `view:<Seite>`) bekommen fremde Änderungen als geänderte Knoten
 * (`yview`) statt als Updates des Seiten-Docs – fortlaufend nummeriert je Seite; die Ansicht (`/live/view`) nennt die
 * Nummer des letzten enthaltenen Updates. Die Hülle (`yclosure`) erreicht sie weiterhin.
 */
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeUpdate, MODEL_VERSION, nodesMap, setNodeField, Y, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { VIEW_PATCH_MAX } from "../src/livedoc.ts";
import { setup, testApp, type Client, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Zuschauer", rootId: "d", paths: { p1: "M0 0L5 5" }, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek", internal: true }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf" }),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    g: node("g", "frame", "screen", "b"),
    v: node("v", "vector", "f", "a", { derived: { fillGeometry: [{ pathId: "p1", windingRule: "nonzero" }] } }),
    inst: node("inst", "instance", "f", "b", { component: { componentId: "comp", overrides: [] } }),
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

/** Seiten-Doc eines bearbeitenden Clients: holen, ändern, senden */
async function editor(c: Client, fileId: string, clientId: string, page: string) {
  const d = new Y.Doc();
  const res = await c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(`page:${page}`)}?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(d)))}`);
  expect(res.statusCode, res.body).toBe(200);
  Y.applyUpdate(d, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
  await c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs: ["head", `page:${page}`] });
  return {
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

describe("Strang AH: Knoten-Updates an Zuschauer", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const createFile = async () => {
    const fileId = randomUUID();
    const doc = sample();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Zuschauer", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: 8, pages: 2, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bibliothek", internal: true, nodeCount: 1 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 4 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  const view = async (fileId: string, pageId: string) => {
    const r = await ctx.owner.req("GET", `/api/files/${fileId}/live/view/${pageId}`);
    expect(r.statusCode).toBe(200);
    return JSON.parse(gunzipSync(r.rawPayload).toString("utf8")) as { seq: number; nodes: Record<string, Node> };
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });

  it("Info meldet die Fähigkeit; Abo `view:` wird angenommen, `ydoc` bekommt nur, wer das Seiten-Doc hält", async () => {
    const fileId = await createFile();
    const info = (await ctx.owner.get(`/api/files/${fileId}/live/info`)).json() as { viewPatches?: number };
    expect(info.viewPatches).toBe(1);
    const zuschauer = fakeSse(t, fileId, "z1", ctx.ownerId);
    const r = await ctx.owner.post(`/api/files/${fileId}/live/subscribe`, { clientId: "z1", docs: ["head", "view:screen"] });
    expect(r.statusCode, r.body).toBe(200);
    expect((await view(fileId, "screen")).seq).toBe(0);
    const ed = await editor(ctx.owner, fileId, "e1", "screen");
    fakeSse(t, fileId, "e1", ctx.ownerId);
    await ed.change((n) => setNodeField(n.get("f")!, "name", "Start"));
    const patches = zuschauer.of("yview");
    expect(patches).toHaveLength(1);
    const p = patches[0]!.data as { pageId: string; seq: number; prev: number; upsert: Node[]; remove: string[] };
    expect(p.pageId).toBe("screen");
    expect(p.prev).toBe(0);
    expect(p.seq).toBeGreaterThan(0);
    expect(p.upsert.map((x) => [x.id, x.name])).toEqual([["f", "Start"]]);
    expect(p.remove).toEqual([]);
    expect(zuschauer.of("ydoc").filter((e) => e.data["docId"] === "page:screen")).toHaveLength(0);
    // die Ansicht enthält das Update und nennt seine Nummer
    const v = await view(fileId, "screen");
    expect(v.seq).toBe(p.seq);
    expect(v.nodes["f"]!.name).toBe("Start");
  });

  it("fortlaufend je Seite (prev = vorige Nummer); gelöschte Knoten kommen als `remove`, neue samt Pfaden", async () => {
    const fileId = await createFile();
    const zuschauer = fakeSse(t, fileId, "z2", ctx.ownerId);
    await ctx.owner.post(`/api/files/${fileId}/live/subscribe`, { clientId: "z2", docs: ["head", "view:screen"] });
    const ed = await editor(ctx.owner, fileId, "e2", "screen");
    await ed.change((n) => n.delete("g"));
    await ed.change((n) => {
      const m = new Y.Map<unknown>();
      n.set("w", m);
      for (const [k, val] of Object.entries(node("w", "vector", "f", "c", { derived: { fillGeometry: [{ pathId: "p1", windingRule: "nonzero" }] } }))) setNodeField(m, k, val);
    });
    const [a, b] = zuschauer.of("yview").map((e) => e.data as { seq: number; prev: number; upsert: Node[]; remove: string[]; paths?: Record<string, string> });
    expect(a!.remove).toEqual(["g"]);
    expect(b!.prev).toBe(a!.seq);
    expect(b!.upsert.map((x) => x.id)).toEqual(["w"]);
    expect(b!.paths?.["p1"]).toBe("M0 0L5 5");
  });

  it("sehr viele geänderte Knoten: Hinweis zum Neuladen statt Knotenliste", async () => {
    const fileId = await createFile();
    const zuschauer = fakeSse(t, fileId, "z3", ctx.ownerId);
    await ctx.owner.post(`/api/files/${fileId}/live/subscribe`, { clientId: "z3", docs: ["head", "view:screen"] });
    const ed = await editor(ctx.owner, fileId, "e3", "screen");
    await ed.change((n) => {
      for (let i = 0; i <= VIEW_PATCH_MAX; i++) {
        const m = new Y.Map<unknown>();
        n.set(`r${i}`, m);
        for (const [k, val] of Object.entries(node(`r${i}`, "rectangle", "g", `a${i}`))) setNodeField(m, k, val);
      }
    });
    const p = zuschauer.of("yview")[0]!.data as { reload?: boolean; upsert?: unknown };
    expect(p.reload).toBe(true);
    expect(p.upsert).toBeUndefined();
  });

  it("Server-Vorgang „Felder setzen“ erreicht Zuschauer ebenso; Hülle (`yclosure`) erreicht Zuschauer", async () => {
    const fileId = await createFile();
    const zuschauer = fakeSse(t, fileId, "z4", ctx.ownerId);
    await ctx.owner.post(`/api/files/${fileId}/live/subscribe`, { clientId: "z4", docs: ["head", "view:screen"] });
    const op = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: "f", set: { name: "Vom Server" } }] });
    expect(op.statusCode, op.body).toBe(200);
    expect(zuschauer.of("yview").flatMap((e) => (e.data["upsert"] as Node[] | undefined) ?? []).map((x) => x.name)).toContain("Vom Server");
    // Komponente auf der Bibliotheksseite ändern: Instanz auf dem Bildschirm → Hülle der angesehenen Seite neu laden
    const lib = await editor(ctx.owner, fileId, "e4", "lib");
    await lib.change((n) => setNodeField(n.get("comp")!, "size", { x: 50, y: 20 }));
    await t.services.live.settle(fileId);
    expect(zuschauer.of("yclosure").map((e) => e.data["pageId"])).toContain("screen");
  });
});
