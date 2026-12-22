/**
 * Vorschaubild der Datei: automatisch erste Seite mit Inhalt, wählbar als Seite oder Frame (REST und MCP).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { insertNodes, type Node } from "@moqli/model";
import { refreshThumbnail } from "../src/thumbnail.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Vorschaubild der Datei", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("wählt Seite oder Frame und rendert das Bild neu", async () => {
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Cover" })).json() as { id: string; pages: { id: string }[] };
    const p1 = file.pages[0]!.id;
    // zweite Seite direkt im Live-Stand anlegen (Befehle kennen keine Seiten)
    const p2 = "test:page2";
    await t.services.live.change({ via: "test" } as never, file.id, (ydoc) => {
      const root = (ydoc.getMap("meta").get("rootId") as string | undefined) ?? "0:0";
      insertNodes(ydoc, [{ id: p2, type: "page", name: "Zweite", parentId: root, position: "z", visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false } as unknown as Node]);
    });
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Inhalt", apply: true, ops: [
      { op: "create", ref: "a", type: "frame", parent: p1, props: { name: "Breit", width: 800, height: 200, fill: "#FF0000" } },
      { op: "create", ref: "b", type: "frame", parent: p2, props: { name: "Hoch", width: 200, height: 800, fill: "#0000FF" } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const refs: Record<string, string> = { ...(r.json().refs as Record<string, string>), p2 };
    const size = async () => {
      const png = (await ctx.owner.get(`/api/files/${file.id}/thumbnail.png`)).rawPayload;
      return { w: png.readUInt32BE(16), h: png.readUInt32BE(20) };
    };
    expect((await ctx.owner.post(`/api/files/${file.id}/versions/live`, {})).statusCode).toBeLessThan(300);
    // ohne Wahl: erste Seite mit Inhalt (breiter Frame)
    const auto = await size();
    expect(auto.w).toBeGreaterThan(auto.h);
    // Seite 2 wählen → hoher Frame
    expect((await ctx.owner.patch(`/api/files/${file.id}`, { cover: { pageId: refs.p2 } })).json().cover).toEqual({ pageId: refs.p2 });
    const second = await size();
    expect(second.h).toBeGreaterThan(second.w);
    // Frame wählen (über MCP-Abfrage) → genau dieser Frame
    const q = await ctx.owner.post("/api/q/update_file", { fileId: file.id, coverPageId: p1, coverNodeId: refs.a });
    expect(q.json()).toMatchObject({ cover: { pageId: p1, nodeId: refs.a } });
    const frame = await size();
    expect(frame.w / frame.h).toBeCloseTo(4, 0);
    // ungültige Angaben
    expect((await ctx.owner.patch(`/api/files/${file.id}`, { cover: { pageId: "gibt-es-nicht" } })).statusCode).toBe(400);
    expect((await ctx.owner.patch(`/api/files/${file.id}`, { cover: { pageId: p1, nodeId: "x:1" } })).statusCode).toBe(400);
    // zurück auf automatisch
    expect((await ctx.owner.post("/api/q/update_file", { fileId: file.id, coverPageId: "" })).json().cover).toBeUndefined();
    expect((await ctx.owner.get(`/api/files/${file.id}`)).json().cover).toBeUndefined();
  });
  it("zeigt nach dem Speichern das bisherige Bild und erneuert es im Hintergrund (seitenweise geladen)", async () => {
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Erneuern" })).json() as { id: string; pages: { id: string }[] };
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Inhalt", apply: true, screenshot: false, ops: [
      { op: "create", ref: "a", type: "frame", parent: file.pages[0]!.id, props: { name: "Breit", width: 800, height: 200, fill: "#FF0000" } },
    ] });
    const a = r.json().refs.a as string;
    const get = async () => {
      const res = await ctx.owner.get(`/api/files/${file.id}/thumbnail.png`);
      expect(res.statusCode).toBe(200);
      return { w: res.rawPayload.readUInt32BE(16), h: res.rawPayload.readUInt32BE(20), cache: String(res.headers["cache-control"]) };
    };
    expect((await ctx.owner.post(`/api/files/${file.id}/versions/live`, {})).statusCode).toBeLessThan(300);
    const first = await get();
    expect(first.w).toBeGreaterThan(first.h);
    expect(first.cache).toContain("max-age");
    // hochkant machen und speichern: zuerst kommt das alte (breite) Bild, nicht zwischengespeichert
    await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Hoch", apply: true, screenshot: false, ops: [{ op: "update", id: a, props: { width: 200, height: 800 } }] });
    expect((await ctx.owner.post(`/api/files/${file.id}/versions/live`, {})).statusCode).toBeLessThan(300);
    const load = vi.spyOn(t.services.docs, "load");
    const loadCurrent = vi.spyOn(t.services.docs, "loadCurrent");
    const stale = await get();
    expect(stale.w).toBeGreaterThan(stale.h);
    expect(stale.cache).toContain("no-cache");
    // das Hintergrund-Rendering abwarten (gleicher Lauf), danach das neue Bild – ohne das ganze Dokument zu laden
    await refreshThumbnail(t.services, file.id);
    expect(load).not.toHaveBeenCalled();
    expect(loadCurrent).not.toHaveBeenCalled();
    load.mockRestore(); loadCurrent.mockRestore();
    const fresh = await get();
    expect(fresh.h).toBeGreaterThan(fresh.w);
    expect(fresh.cache).toContain("max-age");
  });
});
