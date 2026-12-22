/**
 * Prototyp in Instanzen über REST/MCP (Welle 18, Designset-Agent): propose_changes und set_interactions mit
 * Instanz-Adressen, get_prototype mit Herkunft und Namenspfad, get_prototype_graph, get_node.interactions,
 * get_changes mit Aspekt prototype.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Prototyp in Instanzen über REST/MCP", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string, page: string, compPage: string;
  let refs: Record<string, string>;
  const q = async (name: string, input: Record<string, unknown>) => {
    const r = await ctx.owner.post(`/api/q/${name}`, { fileId: file, ...input });
    return { status: r.statusCode, json: r.json() as Record<string, any>, body: r.body };
  };
  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const f = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Klickpfade" })).json() as { id: string; pages: { id: string }[] };
    file = f.id;
    page = f.pages[0]!.id;
    const r = await q("propose_changes", { title: "Aufbau", apply: true, screenshot: false, ops: [
      { op: "page", ref: "kp", name: "Komponenten" },
      { op: "create", ref: "nav", type: "component", parent: "$kp", props: { name: "Sidenav", width: 200, height: 400 } },
      { op: "create", ref: "hubs", type: "frame", parent: "$nav", props: { name: "Hubs", width: 200, height: 100 } },
      { op: "create", ref: "tile", type: "rectangle", parent: "$hubs", props: { name: "App Nav tile", width: 200, height: 40 } },
      { op: "create", ref: "a", type: "frame", parent: page, props: { name: "Test 1 - Rahmen", width: 800, height: 600, flowStart: "Start" } },
      { op: "create", ref: "b", type: "frame", parent: page, props: { name: "Ziel", x: 1000, width: 800, height: 600 } },
      { op: "create", ref: "c", type: "frame", parent: page, props: { name: "Kopie", x: 2000, width: 800, height: 600 } },
      { op: "instance", ref: "ia", component: "$nav", parent: "$a" },
      { op: "instance", ref: "ic", component: "$nav", parent: "$c" },
      // Navigation am Master; in der Kopie als Override zu einem Ziel, das erst danach im Satz entsteht
      { op: "update", id: "$tile", props: { interactions: [{ trigger: "click", navigate: "$b" }] } },
      { op: "update", id: "$ic;Hubs/App Nav tile", props: { interactions: [{ trigger: "click", actions: [{ navigate: "$d", transition: "push", direction: "left" }] }] } },
      { op: "create", ref: "d", type: "frame", parent: page, props: { name: "Detail", x: 3000, width: 800, height: 600, overlaySettings: { position: "top-center", background: null } } },
    ] });
    expect(r.status, r.body).toBe(200);
    refs = r.json.refs;
    compPage = refs["kp"]!;
  }, 60_000);
  afterAll(() => t.close());

  it("get_prototype: Ebenen in Instanzen mit Adresse, Herkunft, Namenspfad; Master auf anderer Seite; Overlay der Frames", async () => {
    const r = await q("get_prototype", { pageId: page });
    expect(r.status, r.body).toBe(200);
    const inA = r.json.nodes.find((n: { id: string }) => n.id === `${refs["ia"]};${refs["hubs"]}/${refs["tile"]}`);
    expect(inA).toMatchObject({ address: inA.id, masterId: refs["tile"], origin: "inherited", path: "Seite 1 > Test 1 - Rahmen > Sidenav > Hubs > App Nav tile".replace("Seite 1", r.json.page.name) });
    expect(inA.interactions[0]).toMatchObject({ trigger: "click", origin: "inherited", actions: [{ type: "navigate", target: { id: refs["b"], name: "Ziel" } }] });
    const inC = r.json.nodes.find((n: { id: string }) => n.id.startsWith(`${refs["ic"]};`));
    expect(inC).toMatchObject({ origin: "override", interactions: [{ origin: "override", actions: [{ target: { id: refs["d"] }, transition: { type: "push", direction: "left" } }] }] });
    expect(r.json.masters).toContainEqual(expect.objectContaining({ id: refs["tile"], page: { id: compPage, name: "Komponenten" } }));
    expect(r.json.screens.find((s: { id: string }) => s.id === refs["d"]).overlay).toEqual({ position: "top-center", background: "none", closeOnOutside: true });
    const all = await q("get_prototype", { allPages: true });
    expect(all.json.pages).toHaveLength(2);
  });

  it("get_node und inspect_node nennen interactions je Ebene", async () => {
    const n = await q("get_node", { nodeId: refs["ic"], depth: 3 });
    const tile = n.json.children[0].children[0];
    expect(tile.interactions[0]).toMatchObject({ origin: "override", actions: [{ type: "navigate", target: { id: refs["d"] } }] });
    const i = await q("inspect_node", { nodeId: tile.address });
    expect(i.json.interactions[0].origin).toBe("override");
  });

  it("get_prototype_graph: Ziele über Instanzen, Widerspruch, Sackgasse, Unerreichbares, Hebel", async () => {
    const g = await q("get_prototype_graph", { pageId: page });
    expect(g.status, g.body).toBe(200);
    const s = (id: string) => g.json.screens.find((x: { id: string }) => x.id === id);
    expect(s(refs["a"]!).out).toEqual([expect.objectContaining({ to: refs["b"], origin: "inherited", viaPath: "Sidenav > Hubs > App Nav tile" })]);
    expect(s(refs["c"]!).out[0]).toMatchObject({ to: refs["d"], origin: "override" });
    expect(g.json.deadEnds).toEqual(expect.arrayContaining([refs["b"], refs["d"]]));
    expect(g.json.unreachable).toEqual(expect.arrayContaining([refs["c"], refs["d"]]));
    expect(g.json.conflicts).toHaveLength(1);
    expect(g.json.summary).toMatchObject({ masterLayers: 1, inheritedEdges: 1, overrideEdges: 1 });
  });

  it("set_interactions: Adresse live, inherit entfernt den Override, propose legt einen Änderungssatz an", async () => {
    const addr = `${refs["ia"]};${refs["hubs"]}/${refs["tile"]}`;
    const r = await q("set_interactions", { nodeId: addr, interactions: [{ trigger: "key", key: "Escape", actions: [{ type: "back" }, { type: "navigate", target: refs["c"] }] }] });
    expect(r.status, r.body).toBe(200);
    expect(r.json).toMatchObject({ nodeId: addr, origin: "override", interactions: [{ trigger: "key", key: "Escape", actions: [{ type: "back" }, { type: "navigate" }] }] });
    expect((await q("set_interactions", { nodeId: addr, scroll: "vertical", interactions: [] })).status).toBe(400);
    const back = await q("set_interactions", { nodeId: addr, inherit: true });
    expect(back.json).toMatchObject({ origin: "inherited", interactions: [{ actions: [{ target: { id: refs["b"] } }] }] });
    const p = await q("set_interactions", { nodeId: addr, propose: true, interactions: [{ trigger: "click", actions: [{ type: "overlay", target: refs["d"] }] }] });
    expect(p.status, p.body).toBe(200);
    expect(p.json.changeSet).toBeTruthy();
    // noch nicht angewendet
    expect((await q("get_node", { nodeId: addr })).json.interactions[0].origin).toBe("inherited");
    expect((await q("apply_change_set", { id: p.json.changeSet })).status).toBe(200);
    expect((await q("get_node", { nodeId: addr })).json.interactions[0]).toMatchObject({ origin: "override", actions: [{ type: "overlay" }] });
  });

  it("get_changes: Klickpfad-Änderungen als Aspekt prototype", async () => {
    expect((await q("save_version", {})).status).toBe(200);
    await q("set_interactions", { nodeId: `${refs["ic"]};${refs["hubs"]}/${refs["tile"]}`, inherit: true });
    expect((await q("save_version", {})).status).toBe(200);
    const c = await q("get_changes", {});
    expect(c.status, c.body).toBe(200);
    expect(c.json.summary.prototype).toBe(1);
    expect(c.json.prototype).toEqual([expect.objectContaining({ id: refs["ic"], change: "changed", frame: refs["c"] })]);
    const fr = c.json.frames.find((f: { id: string }) => f.id === refs["c"]);
    expect(fr.aspects).toEqual(["prototype"]);
  });
});
