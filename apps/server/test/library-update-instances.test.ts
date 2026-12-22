/**
 * update_library (MCP) bringt nicht nur die Kopie der Hauptkomponente auf die neue Version, sondern auch die
 * vorhandenen Instanzen – wie „Alle übernehmen“ im Editor (MOQLI-T299).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("update_library und Instanzen", () => {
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
  const fill = (n: { css?: Record<string, string> }) => (n.css?.["background"] ?? n.css?.["background-color"])?.toLowerCase();

  it("vorhandene Instanzen folgen der neuen Version; eigene Änderungen an der Instanz bleiben", async () => {
    const lib = await newFile("Basis");
    const made = await q("propose_changes", { fileId: lib.id, title: "K", apply: true, screenshot: false, ops: [
      { op: "create", ref: "k", type: "component", parent: lib.pages[0]!.id, props: { name: "Button", width: 80, height: 32, fill: "#3366ff", cornerRadius: 4 } },
    ] });
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);

    const app = await newFile("App");
    await q("use_library", { fileId: app.id, library: lib.id });
    const placed = await q("propose_changes", { fileId: app.id, title: "I", apply: true, screenshot: false, ops: [
      { op: "instance", ref: "a", component: "Button", parent: app.pages[0]!.id, props: { x: 0, y: 0 } },
      { op: "instance", ref: "b", component: "Button", parent: app.pages[0]!.id, props: { x: 200, y: 0 } },
    ] });
    const { a, b } = placed.refs as { a: string; b: string };
    // Instanz b hat einen eigenen Radius: der bleibt beim Update
    await q("propose_changes", { fileId: app.id, title: "R", apply: true, screenshot: false, ops: [{ op: "update", id: b, props: { cornerRadius: 12 } }] });

    await q("propose_changes", { fileId: lib.id, title: "Rot", apply: true, screenshot: false, ops: [{ op: "update", id: made.refs.k, props: { fill: "#ff0000", cornerRadius: 8 } }] });
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);

    expect(fill(await q("get_node", { fileId: app.id, nodeId: a }))).toBe("#3366ff");
    expect(await q("update_library", { fileId: app.id, library: lib.id })).toMatchObject({ version: 2, components: 1, conflicts: [] });

    const na = await q("get_node", { fileId: app.id, nodeId: a });
    expect(fill(await q("get_node", { fileId: app.id, nodeId: na.component.main.id }))).toBe("#ff0000");
    expect(fill(na)).toBe("#ff0000");
    const { fromYDoc } = await import("@moqli/model");
    const live = fromYDoc((await t.services.live.snapshot(app.id)).ydoc);
    expect(live.nodes[a]!.cornerRadius).toBe(8);
    expect(fill(await q("get_node", { fileId: app.id, nodeId: b }))).toBe("#ff0000");
    expect(live.nodes[b]!.cornerRadius).toBe(12);
  });
});
