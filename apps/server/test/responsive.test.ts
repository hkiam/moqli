import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, fromYDoc, type MoqliDocument } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { mcp, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];

describe.skipIf(!pick)("Responsives Design über REST und MCP", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;
  const liveDoc = async (): Promise<MoqliDocument> => fromYDoc((await t.services.live.snapshot(file)).ydoc);

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("App.fig", readFileSync(pick!));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("Breakpoints anlegen, Werte je Breakpoint setzen, prüfen und als Media Queries ausgeben", async () => {
    const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, { fileId: file, ...input });
    const d0 = await liveDoc();
    const kids = buildChildIndex(d0);
    // Rahmen mit Auto Layout und einem Text als Kind (außerhalb von Instanzen)
    const frame = Object.values(d0.nodes).find((n) => n.type === "frame" && n.autoLayout && (kids.get(n.id) ?? []).some((k) => k.type === "text" && k.visible))!;
    const text = (kids.get(frame.id) ?? []).find((k) => k.type === "text" && k.visible)!;
    expect((await q("list_breakpoints", {})).json().collections).toEqual([]);
    const created = (await q("set_breakpoints", { points: [{ name: "Mobil", minWidth: 0 }, { name: "Tablet", minWidth: 768 }, { name: "Desktop", minWidth: 1280 }], designWidth: 1440 })).json();
    expect(created.collection).toMatchObject({ name: "Breite", defaultMode: "Desktop" });
    expect(created.collection.breakpoints.map((b: { minWidth: number }) => b.minWidth)).toEqual([0, 768, 1280]);
    expect((await q("set_breakpoints", { points: [{ name: "A", minWidth: 0 }, { name: "A", minWidth: 5 }] })).statusCode).toBe(400);

    // Innenabstand mobil kleiner, Text mobil kleiner, Text auf Tablet ausgeblendet
    const pad = (await q("set_breakpoint_value", { nodeId: frame.id, field: "paddingLeft", breakpoint: "Mobil", value: 4 })).json();
    expect(pad.values).toMatchObject({ Mobil: 4, Desktop: frame.autoLayout!.padding.left });
    const fs = (await q("set_breakpoint_value", { nodeId: text.id, field: "fontSize", breakpoint: "Mobil", value: 9 })).json();
    expect(fs.values.Mobil).toBe(9);
    expect((await q("set_breakpoint_value", { nodeId: text.id, field: "visible", breakpoint: "Tablet", value: false })).json().values).toMatchObject({ Tablet: false, Desktop: true });
    expect((await q("set_breakpoint_value", { nodeId: text.id, field: "visible", breakpoint: "Gibtsnicht", value: false })).statusCode).toBe(400);
    // Standard-Breakpoint ändert den Wert am Knoten (Text neu gesetzt)
    await q("set_breakpoint_value", { nodeId: text.id, field: "fontSize", breakpoint: "Desktop", value: 30 });
    const d1 = await liveDoc();
    expect(d1.nodes[text.id]!.text!.style.fontSize).toBe(30);
    expect(d1.nodes[text.id]!.visibleVariable).toBeTruthy();
    const listed = (await q("list_breakpoints", { nodeId: text.id })).json();
    expect(listed.values[0].fields.map((f: { field: string }) => f.field).sort()).toEqual(["fontSize", "visible"]);

    // Prüfung in mehreren Breiten mit Breakpoint-Namen
    const check = (await q("check_breakpoints", { nodeId: frame.id, widths: [375, 900] })).json();
    expect(check.frames.map((f: { breakpoints: string[] }) => f.breakpoints[0])).toEqual([frame.size.x >= 1280 ? "Desktop" : frame.size.x >= 768 ? "Tablet" : "Mobil", "Mobil", "Tablet"]);

    // Breakpoint umbenennen bzw. hinzufügen: Werte bleiben, neue übernehmen den Standard
    await q("set_breakpoints", { points: [{ name: "Mobil", minWidth: 0 }, { name: "Tablet", minWidth: 800 }, { name: "Desktop", minWidth: 1280 }, { name: "Breit", minWidth: 1800 }] });
    const after = (await q("list_breakpoints", { nodeId: text.id })).json();
    expect(after.collections[0].breakpoints.map((b: { name: string; minWidth: number }) => `${b.name}@${b.minWidth}`)).toEqual(["Mobil@0", "Tablet@800", "Desktop@1280", "Breit@1800"]);
    expect(after.values[0].fields.find((f: { field: string }) => f.field === "fontSize").values).toMatchObject({ Mobil: 9, Desktop: 30, Breit: 30 });

    // Ausgabe: Media Queries; Bindung lösen
    const css = (await ctx.owner.get(`/api/files/${file}/tokens?format=css`)).body;
    expect(css).toContain("@media (min-width: 800px)");
    expect((await ctx.owner.get(`/api/files/${file}/tokens?format=css&breakpoints=container`)).body).toContain("@container (min-width: 800px)");
    await q("set_breakpoint_value", { nodeId: text.id, field: "visible", value: null });
    expect((await liveDoc()).nodes[text.id]!.visibleVariable).toBeUndefined();

    // MCP: Lese-Token darf nicht schreiben
    const ro = (await ctx.owner.post("/api/me/tokens", { name: "lesen", scopes: ["read"] })).json().token as string;
    const call = async (name: string, args: unknown) => (await mcp(t.app, ro, "tools/call", { name, arguments: args })).json().result;
    expect(JSON.parse((await call("list_breakpoints", { fileId: file })).content[0].text).collections).toHaveLength(1);
    expect((await call("set_breakpoint_value", { fileId: file, nodeId: text.id, field: "fontSize", breakpoint: "Mobil", value: 3 })).isError).toBe(true);
  }, 120_000);
});
