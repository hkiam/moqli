import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { encodeUpdate, fromYDoc, Y } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { Client, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();

describe.skipIf(figs.length === 0)("Änderungssätze", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  let frameId: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("App.fig", readFileSync(figs[0]!));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    fileId = r.json()[0].id as string;
    const doc = (await t.services.docs.load(fileId)).document;
    frameId = Object.values(doc.nodes).find((n) => n.type === "frame" && doc.nodes[n.parentId ?? ""]?.type === "page")!.id;
  }, 60_000);
  afterAll(async () => { await t.close(); });

  async function live() {
    const ydoc = new Y.Doc();
    const res = await ctx.owner.req("GET", `/api/files/${fileId}/sync?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(ydoc)))}`);
    Y.applyUpdate(ydoc, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
    return fromYDoc(ydoc);
  }

  const ops = () => [
    { op: "create", ref: "card", type: "frame", parent: frameId, props: { name: "Karte", x: 10, y: 10, width: 200, height: 50, fill: "#ffffff", autoLayout: { direction: "vertical", padding: 12, spacing: 8, primarySizing: "hug", counterSizing: "fixed" } } },
    { op: "create", type: "rectangle", parent: "$card", props: { name: "Balken", width: 100, height: 20, fill: "#0f6cbd" } },
    { op: "update", id: frameId, props: { name: "Vom Agenten benannt" } },
  ];

  it("schlägt vor, zeigt Vorschau und übernimmt erst beim Annehmen", async () => {
    const p = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Karte anlegen", ops: ops() });
    expect(p.statusCode, p.body).toBe(200);
    const { id, created, updated, refs } = p.json();
    expect([created, updated]).toEqual([2, 1]);
    expect((await live()).nodes[frameId]!.name).not.toBe("Vom Agenten benannt");

    const list = (await ctx.owner.get(`/api/files/${fileId}/changesets?status=open`)).json();
    expect(list.map((c: { id: string }) => c.id)).toEqual([id]);

    const pv = (await ctx.owner.get(`/api/files/${fileId}/changesets/${id}/preview`)).json();
    expect(pv.error).toBeNull();
    // Hug: 12 + 20 + 12; IDs bleiben zwischen Vorschlag und Vorschau gleich
    const card = pv.plan.created.find((n: { id: string }) => n.id === refs.card);
    expect(card.size).toEqual({ x: 200, y: 44 });

    const shot = await ctx.owner.post("/api/q/get_screenshot", { fileId, nodeId: refs.card, changeSetId: id });
    expect(shot.statusCode, shot.body).toBe(200);
    expect(shot.headers["content-type"]).toContain("image/png");

    const a = await ctx.owner.post(`/api/files/${fileId}/changesets/${id}/apply`);
    expect(a.statusCode, a.body).toBe(200);
    expect(a.json().status).toBe("applied");
    const doc = await live();
    expect(doc.nodes[frameId]!.name).toBe("Vom Agenten benannt");
    expect(doc.nodes[refs.card]!.size).toEqual({ x: 200, y: 44 });
    expect((await ctx.owner.post(`/api/files/${fileId}/changesets/${id}/apply`)).statusCode).toBe(409);
  }, 60_000);

  it("wendet mit apply sofort an; apply_change_set nimmt einen offenen Satz an", async () => {
    const p = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Direkt", apply: true, ops: [{ op: "create", ref: "x", type: "rectangle", parent: frameId, props: { name: "Direkt" } }] });
    expect(p.statusCode, p.body).toBe(200);
    expect(p.json()).toMatchObject({ status: "applied", created: 1 });
    expect((await live()).nodes[p.json().refs.x]!.name).toBe("Direkt");
    // lesende Werkzeuge sehen den Live-Stand sofort (nicht erst nach dem Speichern einer Version)
    const node = await ctx.owner.post("/api/q/get_node", { fileId, nodeId: p.json().refs.x });
    expect(node.statusCode, node.body).toBe(200);
    expect(node.body).toContain("Direkt");
    // Teilbaum bis zur verlangten Tiefe (Kinder, auch für Agenten, die Ebenennamen für Overrides brauchen)
    const parent = (await ctx.owner.post("/api/q/get_node", { fileId, nodeId: frameId, depth: 2 })).json() as { children?: { name: string }[] };
    expect(parent.children?.some((c) => c.name === "Direkt")).toBe(true);
    const flat = (await ctx.owner.post("/api/q/get_node", { fileId, nodeId: frameId, depth: 0 })).json() as { children?: unknown; childCount?: number };
    expect(flat.children).toBeUndefined();
    expect(flat.childCount).toBeGreaterThan(0);
    const o = (await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Später", ops: [{ op: "update", id: p.json().refs.x, props: { name: "Später" } }] })).json();
    const a = await ctx.owner.post("/api/q/apply_change_set", { fileId, id: o.id });
    expect(a.statusCode, a.body).toBe(200);
    expect(a.json().status).toBe("applied");
    expect((await live()).nodes[p.json().refs.x]!.name).toBe("Später");
  }, 60_000);

  it("plant mit apply nur einmal und legt bei Fehlern keinen Satz an", async () => {
    // Vorschlag, Vorschau und Annahme planten früher je neu – bei großen Dateien blockierte das den Server
    const spy = vi.spyOn(t.services.fonts, "layouter");
    try {
      const p = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Einmal", apply: true, screenshot: false, ops: [{ op: "create", ref: "y", type: "rectangle", parent: frameId, props: { name: "Einmal" } }] });
      expect(p.statusCode, p.body).toBe(200);
      expect(spy).toHaveBeenCalledTimes(1);
      const list = (await ctx.owner.get(`/api/files/${fileId}/changesets?status=applied`)).json() as { id: string; title: string; summary: { refs: Record<string, string> } }[];
      const cs = list.find((c) => c.id === p.json().id)!;
      expect(cs.title).toBe("Einmal");
      expect(cs.summary.refs.y).toBe(p.json().refs.y);
    } finally { spy.mockRestore(); }
    const before = (await ctx.owner.get(`/api/files/${fileId}/changesets`)).json().length;
    const bad = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Kaputt", apply: true, ops: [{ op: "update", id: "0:999999", props: { name: "x" } }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("Befehl 1");
    expect((await ctx.owner.get(`/api/files/${fileId}/changesets`)).json().length).toBe(before);
  }, 60_000);

  it("prüft Befehle und Rechte", async () => {
    const bad = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Kaputt", ops: [{ op: "update", id: "0:999999", props: { name: "x" } }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("Befehl 1");

    const link = (await ctx.owner.post(`/api/files/${fileId}/links`, { role: "viewer" })).json();
    const viewer = { client: new Client(t.app) };
    await viewer.client.post(`/api/share/${(link.url as string).split("/s/")[1]}`);
    expect((await viewer.client.post("/api/q/propose_changes", { fileId, title: "Nein", ops: ops() })).statusCode).toBe(403);
    expect((await viewer.client.post("/api/q/propose_changes", { fileId, title: "Nein", apply: true, ops: ops() })).statusCode).toBe(403);

    const p = (await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Wieder weg", ops: [{ op: "delete", id: frameId }] })).json();
    expect((await viewer.client.post(`/api/files/${fileId}/changesets/${p.id}/apply`)).statusCode).toBe(403);
    const d = await ctx.owner.post("/api/q/discard_change_set", { fileId, id: p.id, reason: "Doch nicht" });
    expect(d.json().status).toBe("discarded");
    expect((await live()).nodes[frameId]).toBeDefined();
  }, 60_000);
});
