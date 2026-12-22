/**
 * Bibliotheksgraph bei großen Dateien (Messung im Betrieb: 8,3 s Eventloop-Blockade): verwendete Versionen Seite für Seite
 * statt aus dem ganzen Dokument – gleiches Ergebnis wie `libraryUsage`, gespeichert wie live geändert.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { libraryUsage } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { libraryVersionsByPage } from "../src/libraries.ts";
import { scopedReadOn } from "../src/scopedread.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Bibliotheksgraph seitenweise", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "on" } }); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const q = async (tool: string, body: object) => { const r = await ctx.owner.post(`/api/q/${tool}`, body); expect(r.statusCode, r.body).toBe(200); return r.json(); };

  it("liefert dieselben Versionen wie das ganze Dokument", async () => {
    const lib = await newFile("Bausteine G");
    await q("propose_changes", { fileId: lib.id, title: "K", apply: true, screenshot: false, ops: [
      { op: "variables", collection: "Farben", modes: ["Light"], variables: { Fill: { type: "color", values: { Light: "#123456" } } } },
      { op: "create", type: "component", parent: lib.pages[0]!.id, props: { name: "Knopf G", width: 40, height: 20, fillVariable: "Farben/Fill" } },
    ] });
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    const use = await newFile("Nutzer G");
    scopedReadOn.add(use.id);
    try {
      expect((await ctx.owner.put(`/api/files/${use.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
      await q("propose_changes", { fileId: use.id, title: "I", apply: true, screenshot: false, ops: [{ op: "instance", component: "Knopf G", parent: use.pages[0]!.id, props: { x: 0, y: 0 } }] });
      const deps = { docs: t.services.docs, live: t.services.live, files: t.services.files };
      const want = () => t.services.live.document(use.id).then(({ doc }) => Object.fromEntries([...libraryUsage(doc)].map(([k, v]) => [k, v.version])));
      const paged = await libraryVersionsByPage(deps, use.id);
      expect(paged, "seitenweise gelesen").toBeDefined();
      expect(Object.fromEntries([...paged!].map(([k, v]) => [k, v.version]))).toEqual(await want());
      expect(paged!.get(lib.id)?.version).toBe(1);
      // gespeichert und ohne Live-Stand
      await q("save_version", { fileId: use.id, label: "G" });
      await t.services.live.unload(use.id);
      const stored = await libraryVersionsByPage(deps, use.id);
      expect(stored!.get(lib.id)?.version).toBe(1);
      const graph = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/library-graph`)).json() as { edges: { from: string; to: string; version: number | null }[] };
      expect(graph.edges.find((e) => e.from === use.id && e.to === lib.id)?.version).toBe(1);
    } finally { scopedReadOn.delete(use.id); }
  });
});
