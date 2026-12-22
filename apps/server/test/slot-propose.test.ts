/** propose_changes nimmt Slots an: property type slot und Inhalt mit slot am Befehl; reset setzt Overrides zurück */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("propose_changes: Slots und reset", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("legt Slot und Inhalt an und setzt Overrides zurück", async () => {
    const f = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Slots" })).json() as { id: string; pages: { id: string }[] };
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: f.id, title: "Slot", apply: true, screenshot: false, ops: [
      { op: "create", ref: "d", type: "component", parent: f.pages[0]!.id, props: { name: "Dialog", width: 300, height: 200 } },
      { op: "create", ref: "b", type: "frame", parent: "$d", props: { name: "Inhalt", width: 260, height: 120, autoLayout: { direction: "vertical", spacing: 4 } } },
      { op: "create", ref: "t", type: "text", parent: "$d", props: { name: "Titel", text: "Titel" } },
      { op: "property", component: "$d", name: "Inhalt", type: "slot", bind: "$b" },
      { op: "instance", ref: "i", component: "$d", parent: f.pages[0]!.id, props: { x: 400 } },
      { op: "create", ref: "x", type: "text", parent: "$i", slot: "Inhalt", props: { name: "Eigener Inhalt", text: "Eigener Inhalt" } },
      { op: "update", id: "$i;Titel", props: { text: "Anders" } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const refs = (r.json() as { refs: Record<string, string> }).refs;
    const node = async (id: string) => (await ctx.owner.post("/api/q/get_node", { fileId: f.id, nodeId: id, depth: 2 })).json() as { children?: { name: string; children?: { name: string }[] }[] };
    const inst = await node(refs["i"]!);
    expect(inst.children!.find((c) => c.name === "Inhalt")!.children!.map((c) => c.name)).toEqual(["Eigener Inhalt"]);
    const r2 = await ctx.owner.post("/api/q/propose_changes", { fileId: f.id, title: "Reset", apply: true, screenshot: false, ops: [{ op: "update", id: `${refs["i"]};Titel`, props: { reset: true } }] });
    expect(r2.statusCode, r2.body).toBe(200);
    const after = (await ctx.owner.post("/api/q/get_node", { fileId: f.id, nodeId: `${refs["i"]};${refs["t"]}` })).json() as { text?: string; characters?: string };
    expect(JSON.stringify(after)).toContain("Titel");
    expect(JSON.stringify(after)).not.toContain("Anders");
  });
});
