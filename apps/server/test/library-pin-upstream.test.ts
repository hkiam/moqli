/**
 * Festhalten einer schon eingebundenen Bibliothek bindet ihre vorgelagerten Bibliotheken nicht erneut ein:
 * eine bewusst entfernte Kette (z. B. Fluent am Designsystem vorbei) bleibt entfernt.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("pin_library und vorgelagerte Bibliotheken", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const q = async (tool: string, body: object) => {
    const r = await ctx.owner.post(`/api/q/${tool}`, body);
    expect(r.statusCode, r.body).toBe(200);
    return r.json();
  };
  const enabled = async (fileId: string) =>
    ((await ctx.owner.get(`/api/libraries?fileId=${fileId}`)).json() as { fileId: string; enabled: boolean }[]).filter((l) => l.enabled).map((l) => l.fileId).sort();

  it("entfernte vorgelagerte Bibliothek bleibt nach pin_library entfernt; neues Einbinden nimmt sie mit", async () => {
    const basis = await newFile("Basis");
    await q("propose_changes", { fileId: basis.id, title: "K", apply: true, screenshot: false, ops: [{ op: "create", type: "component", parent: basis.pages[0]!.id, props: { name: "Knopf", width: 80, height: 32 } }] });
    expect((await ctx.owner.post(`/api/files/${basis.id}/library`, {})).statusCode).toBe(200);
    const muster = await newFile("Muster");
    expect((await ctx.owner.put(`/api/files/${muster.id}/libraries/${basis.id}`, {})).statusCode).toBe(204);
    await q("propose_changes", { fileId: muster.id, title: "D", apply: true, screenshot: false, ops: [
      { op: "create", ref: "d", type: "component", parent: muster.pages[0]!.id, props: { name: "Dialog", width: 300, height: 200 } },
      { op: "instance", component: "Knopf", parent: "$d" },
    ] });
    expect((await ctx.owner.post(`/api/files/${muster.id}/library`, {})).statusCode).toBe(200);

    const app = await newFile("Anwendung");
    await q("use_library", { fileId: app.id, library: muster.id });
    expect(await enabled(app.id)).toEqual([basis.id, muster.id].sort());

    await q("use_library", { fileId: app.id, library: basis.id, enabled: false });
    await q("pin_library", { fileId: app.id, library: muster.id, version: 1 });
    expect(await enabled(app.id)).toEqual([muster.id]);

    // neu einbinden (nach Entfernen) nimmt die Kette wieder mit
    await q("use_library", { fileId: app.id, library: muster.id, enabled: false });
    await q("use_library", { fileId: app.id, library: muster.id });
    expect(await enabled(app.id)).toEqual([basis.id, muster.id].sort());
  });
});
