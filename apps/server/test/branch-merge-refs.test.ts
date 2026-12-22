/**
 * Merge eines Branches, der nur Variablen-Verweise austauscht (bind_library_variables): Komponenten gelten dabei nicht
 * als sichtbar geändert, Instanzen auf anderen Seiten behalten ihre gespeicherten Maße (Praxis-Lauf 29.11.2026: 382
 * Instanzen waren nach dem Merge neu gelegt).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { updateNodes } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Merge reiner Verweisänderungen", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "on" } }); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const q = async (tool: string, body: object) => { const r = await ctx.owner.post(`/api/q/${tool}`, body); expect(r.statusCode, r.body).toBe(200); return r.json(); };

  it("legt Instanzen nach dem Merge nicht neu", async () => {
    const lib = await newFile("Tokens M");
    await q("propose_changes", { fileId: lib.id, title: "V", apply: true, screenshot: false, ops: [{ op: "variables", collection: "Mode", modes: ["Light"], variables: { "Fill/1": { type: "color", values: { Light: "#123456" } } } }] });
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    const main = await newFile("Haupt M");
    expect((await ctx.owner.put(`/api/files/${main.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    const made = await q("propose_changes", { fileId: main.id, title: "K", apply: true, screenshot: false, ops: [
      { op: "variables", collection: "Farben", modes: ["Light"], variables: { "Fill/1": { type: "color", values: { Light: "#123456" } } } },
      { op: "create", ref: "k", type: "component", parent: main.pages[0]!.id, props: { name: "Knopf", autoLayout: { direction: "horizontal", padding: 8, primarySizing: "hug", counterSizing: "hug" }, fillVariable: "Farben/Fill/1" } },
      { op: "create", type: "text", parent: "$k", props: { name: "Beschriftung", text: "OK" } },
      { op: "page", ref: "p2", name: "Screens" },
      { op: "instance", ref: "i", component: "Knopf", parent: "$p2", props: { x: 0, y: 0 } },
    ] });
    const inst = made.refs.i as string;
    // gespeicherte Größe wie aus Figma (weicht vom Moqli-Layout ab)
    await t.services.live.change({ via: "test" } as never, main.id, (yd) => updateNodes(yd, { [inst]: { size: { x: 97, y: 41 } } }, "agent"));
    await t.services.live.settle(main.id);
    const br = (await q("create_branch", { fileId: main.id, title: "Basis" })).branch.id as string;
    expect(await q("bind_library_variables", { fileId: br, library: lib.id })).toMatchObject({ matched: 1 });
    await q("merge_branch", { branchId: br });
    await t.services.live.settle(main.id);
    const { doc } = await t.services.live.document(main.id);
    expect(doc.nodes[inst]!.size).toEqual({ x: 97, y: 41 });
    const comp = doc.nodes[made.refs.k]!;
    expect(doc.variables[(comp.fills[0] as { variable: { variableId: string } }).variable.variableId]).toMatchObject({ library: { id: lib.id } });
  });
});
