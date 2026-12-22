/**
 * bind_library_variables: Lokale Kopien von Variablen (z. B. aus einem Fluent-Kit) werden an gleichnamige Variablen einer
 * Bibliothek gehängt, wenn die Werte in jedem Mode passen; dryRun berichtet nur.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc, updateNodes } from "@moqli/model";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Lokale Variablen an eine Bibliothek anbinden", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const propose = (fileId: string, ops: unknown[]) => ctx.owner.post("/api/q/propose_changes", { fileId, title: "Test", apply: true, screenshot: false, ops });

  it("berichtet im dryRun, hängt Bindungen um und entfernt die Kopien", async () => {
    const lib = await newFile("Tokens");
    expect((await propose(lib.id, [{ op: "variables", collection: "Mode", modes: ["Light", "Dark"], variables: {
      "Neutral/Background/1/Rest": { type: "color", values: { Light: "#ffffff", Dark: "#292929" } },
      "Brand/Background/1/Rest": { type: "color", values: { Light: "#0f6cbd", Dark: "#115ea3" } },
    } }])).statusCode).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);

    const app = await newFile("App");
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    const r0 = await propose(app.id, [
      { op: "variables", collection: "Color", modes: ["Light", "Dark"], variables: {
        "Neutral/Background/1/Rest": { type: "color", values: { Light: "#ffffff", Dark: "#292929" } },
        "Brand/Background/1/Rest": { type: "color", values: { Light: "#0f6cbd", Dark: "#000000" } },
      } },
      { op: "create", ref: "card", type: "frame", parent: app.pages[0]!.id, props: { name: "Karte", width: 200, height: 80, fillVariable: "Color/Neutral/Background/1/Rest" } },
    ]);
    expect(r0.statusCode, r0.body).toBe(200);
    const card = r0.json().refs.card as string;

    const dry = await ctx.owner.post("/api/q/bind_library_variables", { fileId: app.id, library: "Tokens", dryRun: true });
    expect(dry.statusCode, dry.body).toBe(200);
    expect(dry.json()).toMatchObject({ library: "Tokens", matched: 1, mismatched: 1, unmatched: 0 });
    expect(dry.json().mismatchedSamples[0]).toMatchObject({ name: "Brand/Background/1/Rest", mode: "Dark" });
    // dryRun ändert nichts
    let live = fromYDoc((await t.services.live.snapshot(app.id)).ydoc);
    expect(Object.values(live.variables).filter((v) => !v.library)).toHaveLength(2);

    const run = await ctx.owner.post("/api/q/bind_library_variables", { fileId: app.id, library: lib.id });
    expect(run.statusCode, run.body).toBe(200);
    expect(run.json()).toMatchObject({ matched: 1, removedVariables: 1, removedCollections: 0 });
    live = fromYDoc((await t.services.live.snapshot(app.id)).ydoc);
    const fill = live.nodes[card]!.fills[0] as { variable?: { variableId: string } };
    const v = live.variables[fill.variable!.variableId]!;
    expect(v).toMatchObject({ name: "Neutral/Background/1/Rest", library: { id: lib.id } });
    // abweichende Variable bleibt lokal
    expect(Object.values(live.variables).filter((x) => !x.library).map((x) => x.name)).toEqual(["Brand/Background/1/Rest"]);
    // nicht auf sich selbst
    expect((await ctx.owner.post("/api/q/bind_library_variables", { fileId: lib.id, library: lib.id })).statusCode).toBe(400);
  });

  it("legt Instanzen umgehängter Komponenten nicht neu (gespeicherte Maße aus Figma bleiben)", async () => {
    const lib = await newFile("Tokens 2");
    expect((await propose(lib.id, [{ op: "variables", collection: "Mode", modes: ["Light"], variables: { "Fill/1": { type: "color", values: { Light: "#123456" } } } }])).statusCode).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    const app = await newFile("App 2");
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    const r0 = await propose(app.id, [
      { op: "variables", collection: "Farben", modes: ["Light"], variables: { "Fill/1": { type: "color", values: { Light: "#123456" } } } },
      { op: "create", ref: "k", type: "component", parent: app.pages[0]!.id, props: { name: "Knopf", autoLayout: { direction: "horizontal", padding: 8, primarySizing: "hug", counterSizing: "hug" }, fillVariable: "Farben/Fill/1" } },
      { op: "create", type: "text", parent: "$k", props: { name: "Beschriftung", text: "OK" } },
      { op: "instance", ref: "i", component: "Knopf", parent: app.pages[0]!.id, props: { x: 300 } },
    ]);
    expect(r0.statusCode, r0.body).toBe(200);
    const inst = r0.json().refs.i as string;
    // gespeicherte Größe wie aus Figma (weicht vom Moqli-Layout ab)
    await t.services.live.change({ via: "test" } as never, app.id, (yd) => updateNodes(yd, { [inst]: { size: { x: 97, y: 41 } } }, "agent"));
    const run = await ctx.owner.post("/api/q/bind_library_variables", { fileId: app.id, library: lib.id });
    expect(run.statusCode, run.body).toBe(200);
    expect(run.json()).toMatchObject({ matched: 1, removedVariables: 1, removedCollections: 1 });
    const live = fromYDoc((await t.services.live.snapshot(app.id)).ydoc);
    expect(live.nodes[inst]!.size).toEqual({ x: 97, y: 41 });
    const comp = live.nodes[r0.json().refs.k]!;
    expect(live.variables[(comp.fills[0] as { variable: { variableId: string } }).variable.variableId]).toMatchObject({ library: { id: lib.id } });
  });
});
