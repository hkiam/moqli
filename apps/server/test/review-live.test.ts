/** Freigabe für eine Ebene, die bisher nur im Live-Stand existiert: Stand wird als Version gespeichert und festgehalten */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Freigabe für ungespeicherte Ebene", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("speichert den Live-Stand als Version und pinnt die Freigabe darauf", async () => {
    const dev = await member(t.app, ctx.owner, ctx.orgId, "pruef@example.org");
    const f = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Freigabe live" })).json() as { id: string; version: number; pages: { id: string }[] };
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: f.id, title: "Frame", apply: true, screenshot: false, ops: [
      { op: "create", ref: "s", type: "frame", parent: f.pages[0]!.id, props: { name: "Startseite", width: 390, height: 844 } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const frameId = (r.json() as { refs: Record<string, string> }).refs["s"]!;
    const before = (await ctx.owner.get(`/api/files/${f.id}`)).json() as { version: number };
    const req = await ctx.owner.post(`/api/files/${f.id}/reviews`, { nodeId: frameId, title: "Startseite freigeben", reviewers: [dev.id] });
    expect(req.statusCode, req.body).toBe(201);
    const after = (await ctx.owner.get(`/api/files/${f.id}`)).json() as { version: number };
    expect(after.version).toBe(before.version + 1);
    expect(req.json()).toMatchObject({ status: "open", node: { id: frameId, name: "Startseite" } });
  });
});
