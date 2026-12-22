import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

const REPORT = {
  source: { kind: "design", version: 101, fileName: "Entwurf" },
  warnings: ["Knotentyp STICKY (1:5) übersprungen"],
  issues: [{ category: "layers", code: "layer:STICKY", severity: "warning", message: "Ebenentyp „Notizzettel (FigJam)“ wird nicht unterstützt", count: 1, examples: [{ nodeId: "1:5", name: "Notiz", page: "Seite 1" }] }],
};

describe("Importbericht (GET /api/files/:id/report)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    file = randomUUID();
    await t.services.files.create(file, ctx.projectId, ctx.ownerId, {
      name: "Entwurf", source: { format: "figma", originalName: "Entwurf.fig", bytes: 4, figVersion: 101 },
      stats: { nodes: 1, pages: 1, variables: 0, images: 0 }, pages: [{ id: "0:1", name: "Seite 1", internal: false, nodeCount: 1 }],
    }, { source: new Uint8Array([1, 2, 3, 4]), report: REPORT, clientDocGz: new Uint8Array([31, 139, 8, 0]) });
  });
  afterAll(async () => { await t.close(); });

  it("liefert den Bericht samt gruppierten Hinweisen an Personen mit Leserecht", async () => {
    const r = await ctx.owner.get(`/api/files/${file}/report`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual(REPORT);

    const viewer = await member(t.app, ctx.owner, ctx.orgId, "lesen@example.org", "guest");
    expect([403, 404]).toContain((await viewer.client.get(`/api/files/${file}/report`)).statusCode);
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: viewer.id, role: "viewer" }] });
    const v = await viewer.client.get(`/api/files/${file}/report`);
    expect(v.statusCode).toBe(200);
    expect(v.json().issues[0].code).toBe("layer:STICKY");
  });

  it("verweigert Fremden und Abgemeldeten den Bericht", async () => {
    const guest = await member(t.app, ctx.owner, ctx.orgId, "gast@extern.example", "guest");
    expect([403, 404]).toContain((await guest.client.get(`/api/files/${file}/report`)).statusCode);
    const anon = await t.app.inject({ method: "GET", url: `/api/files/${file}/report` });
    expect([401, 403, 404]).toContain(anon.statusCode);
  });

  it("liefert für in Moqli angelegte Dateien einen leeren Bericht", async () => {
    const blank = await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Neu" });
    expect(blank.statusCode, blank.body).toBeLessThan(300);
    const r = await ctx.owner.get(`/api/files/${blank.json().id}/report`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({});
  });
});
