/**
 * propose_changes: Innenabstand als Kurzform kommt an, unbekannte Felder werden gemeldet statt still entfernt,
 * clipsContent lässt sich an Ebenen in Instanzen setzen.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("propose_changes: Felder in props", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("padding als Kurzform, Meldung bei unbekannten Feldern, clipsContent in Instanzen", async () => {
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Probe" })).json() as { id: string; pages: { id: string }[] };
    const page = file.pages[0]!.id;
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Aufbau", apply: true, screenshot: false, ops: [
      { op: "create", ref: "box", type: "frame", parent: page, props: { name: "Box", width: 200, height: 100, autoLayout: { direction: "vertical", padding: 24 } } },
      { op: "create", ref: "bar", type: "component", parent: page, props: { name: "Bar", y: 200, width: 200, height: 40, clipsContent: true } },
      { op: "create", ref: "inner", type: "frame", parent: "$bar", props: { name: "Inner", width: 100, height: 40, clipsContent: true } },
      { op: "instance", ref: "use", component: "$bar", parent: page, props: { y: 300 } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const refs = r.json().refs as Record<string, string>;

    const pad = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Innenabstand", apply: true, screenshot: false, ops: [
      { op: "update", id: refs.box, props: { padding: 0, paddingLeft: 8 } },
      { op: "update", id: `${refs.use};Inner`, props: { clipsContent: false } },
    ] });
    expect(pad.statusCode, pad.body).toBe(200);
    const box = (await ctx.owner.post("/api/q/get_node", { fileId: file.id, nodeId: refs.box, depth: 0 })).json();
    expect(box.css.padding).toBe("0px 0px 0px 8px");
    const inner = (await ctx.owner.post("/api/q/get_node", { fileId: file.id, nodeId: `${refs.use};${refs.inner}`, depth: 0 })).json();
    expect(inner.css.overflow).toBeUndefined();

    const bad = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Tippfehler", apply: true, screenshot: false, ops: [
      { op: "update", id: refs.box, props: { gap: 4 } },
    ] });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("gap");
  });
});
