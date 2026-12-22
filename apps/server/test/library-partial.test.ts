/** Schlanker Bibliotheksimport (M5): Agenten holen fehlende Varianten eines teilweise übernommenen Sets nach */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc } from "@moqli/model";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Teil-Übernahme von Komponentensets per Agent", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const propose = (fileId: string, ops: unknown[]) => ctx.owner.post("/api/q/propose_changes", { fileId, title: "Test", apply: true, screenshot: false, ops });
  const live = async (fileId: string) => fromYDoc((await t.services.live.snapshot(fileId)).ydoc);

  it("übernimmt nur gebrauchte Varianten und holt weitere beim Umschalten nach", async () => {
    const lib = await newFile("Kit");
    const made = await propose(lib.id, [
      { op: "create", ref: "a", type: "component", parent: lib.pages[0]!.id, props: { name: "Größe=M" } },
      { op: "create", ref: "b", type: "component", parent: lib.pages[0]!.id, props: { name: "Größe=L" } },
      { op: "create", ref: "c", type: "component", parent: lib.pages[0]!.id, props: { name: "Größe=XL" } },
      { op: "variants", ref: "set", ids: ["$a", "$b", "$c"], name: "Knopf" },
    ]);
    expect(made.statusCode, made.body).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);

    const app = await newFile("App");
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    const r = await propose(app.id, [{ op: "instance", ref: "i", component: "Knopf", parent: app.pages[0]!.id, props: { variant: { Größe: "L" } } }]);
    expect(r.statusCode, r.body).toBe(200);
    let doc = await live(app.id);
    const inst = doc.nodes[r.json().refs.i]!;
    expect(doc.nodes[inst.component!.componentId]!.name).toBe("Größe=L");
    const set = doc.nodes[doc.nodes[inst.component!.componentId]!.parentId!]!;
    const kids = () => Object.values(doc.nodes).filter((n) => n.parentId === set.id).map((n) => n.name).sort();
    expect(kids()).toEqual(["Größe=L"]);
    expect(set.library?.variants?.length).toBe(3);

    // Umschalten auf eine noch fehlende Variante
    const u = await propose(app.id, [{ op: "update", id: inst.id, props: { variant: { Größe: "XL" } } }]);
    expect(u.statusCode, u.body).toBe(200);
    doc = await live(app.id);
    expect(doc.nodes[doc.nodes[inst.id]!.component!.componentId]!.name).toBe("Größe=XL");
    expect(kids()).toEqual(["Größe=L", "Größe=XL"]);
  });
});
