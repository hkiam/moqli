/**
 * Bibliotheksanalyse (Welle 9.4): Variablen-Nutzung je Bibliothek, Wochenstand für den Zeitverlauf und die
 * Übersicht in der Verwaltung (nur Admins der Organisation).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Bibliotheksanalyse", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const propose = (fileId: string, ops: unknown[]) => ctx.owner.post("/api/q/propose_changes", { fileId, title: "Test", apply: true, screenshot: false, ops });

  it("zählt Variablen-Verwendungen, hält den Wochenstand fest und zeigt alles in der Verwaltung", async () => {
    const lib = await newFile("Tokens");
    expect((await propose(lib.id, [{ op: "variables", collection: "Color", modes: ["Light"], variables: {
      "Brand": { type: "color", values: { Light: "#0f6cbd" } },
      "Muted": { type: "color", values: { Light: "#888888" } },
    } }])).statusCode).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);

    const app = await newFile("App");
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    const r = await propose(app.id, [
      { op: "create", type: "frame", parent: app.pages[0]!.id, props: { name: "A", width: 10, height: 10, fillVariable: "Brand" } },
      { op: "create", type: "frame", parent: app.pages[0]!.id, props: { name: "B", width: 10, height: 10, fillVariable: "Brand" } },
    ]);
    expect(r.statusCode, r.body).toBe(200);

    const u = await ctx.owner.get(`/api/files/${lib.id}/library/usage`);
    expect(u.statusCode, u.body).toBe(200);
    const body = u.json();
    expect(body.files).toMatchObject([{ fileId: app.id, name: "App", variables: 2, detached: 0 }]);
    expect(body.variables).toEqual([{ key: expect.any(String), name: "Brand", uses: 2, files: 1, fileIds: [app.id] }]);
    expect(body.totals).toMatchObject({ files: 1, variableUses: 2, detached: 0 });
    expect(body.history).toHaveLength(1);
    expect(body.history[0]).toMatchObject({ variableUses: 2 });
    expect(body.trackedSince).toBe(body.history[0].week);
    expect(body.publications).toEqual([{ week: body.history[0].week, count: 1 }]);

    const a = await ctx.owner.get(`/api/orgs/${ctx.orgId}/library-analytics`);
    expect(a.statusCode, a.body).toBe(200);
    const l = a.json().libraries.find((x: { fileId: string }) => x.fileId === lib.id);
    expect(l).toMatchObject({ name: "Tokens", version: 1, outdatedFiles: 0, totals: { files: 1, variableUses: 2 } });
    expect(l.topVariables[0]).toMatchObject({ name: "Brand", uses: 2 });
    // derselbe Wochenstand wird überschrieben, nicht verdoppelt
    expect(l.history).toHaveLength(1);
  }, 60_000);
});
