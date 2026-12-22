import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc } from "@moqli/model";
import { buildSketchFixture } from "../../../packages/io-formats/test/sketch-fixture.ts";
import { mcp, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const SOURCE = `import { useState } from "react";\nexport default function Zaehler({ start = 0 }: { start?: number }) {\n  const [n, setN] = useState(start);\n  return <button onClick={() => setN(n + 1)}>{n}</button>;\n}\n`;

describe("Code-Ebenen über REST und MCP", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("Code.sketch", buildSketchFixture());
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("setzt, liest, erzeugt aus dem Design und entfernt Code", async () => {
    const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, { fileId: file, ...input });
    expect((await q("get_code_layer", { nodeId: "MASTER-1" })).json().code).toBeNull();

    const set = await q("set_code_layer", { nodeId: "MASTER-1", source: SOURCE, props: { start: 5 } });
    expect(set.statusCode).toBe(200);
    expect(set.json().code).toMatchObject({ source: SOURCE, props: { start: 5 }, css: null });
    // Instanz: Code der Hauptkomponente
    expect((await q("get_code_layer", { nodeId: "I-1" })).json().code).toMatchObject({ from: "MASTER-1", props: { start: 5 } });
    const live = fromYDoc((await t.services.live.snapshot(file)).ydoc);
    expect(live.nodes["MASTER-1"]!.code).toEqual({ source: SOURCE, props: { start: 5 } });

    // Fehler: Syntax, kein Export, Instanz, falscher Typ
    expect((await q("set_code_layer", { nodeId: "MASTER-1", source: "export default function () { return <div>; }" })).statusCode).toBe(400);
    expect((await q("set_code_layer", { nodeId: "MASTER-1", source: "const a = 1;" })).json().error).toMatch(/Export/);
    expect((await q("set_code_layer", { nodeId: "I-1", fromDesign: true })).statusCode).toBe(400);
    const text = Object.values(live.nodes).find((n) => n.type === "text")!;
    expect((await q("set_code_layer", { nodeId: text.id, fromDesign: true })).statusCode).toBe(400);

    // aus dem Design (Props bleiben), dann entfernen
    const gen = (await q("set_code_layer", { nodeId: "MASTER-1", fromDesign: true })).json().code;
    expect(gen.source).toContain("export default Button;");
    expect(gen.css).toContain(".button {");
    expect((await q("set_code_layer", { nodeId: "MASTER-1", remove: true })).json().code).toBeNull();
    expect(fromYDoc((await t.services.live.snapshot(file)).ydoc).nodes["MASTER-1"]!.code).toBeUndefined();

    // MCP: Lese-Token liest, darf aber nicht schreiben
    const ro = (await ctx.owner.post("/api/me/tokens", { name: "lesen", scopes: ["read"] })).json().token as string;
    const call = async (name: string, args: unknown) => (await mcp(t.app, ro, "tools/call", { name, arguments: args })).json().result;
    expect(JSON.parse((await call("get_code_layer", { fileId: file, nodeId: "MASTER-1" })).content[0].text).code).toBeNull();
    expect((await call("set_code_layer", { fileId: file, nodeId: "MASTER-1", source: SOURCE })).isError).toBe(true);
  });
});
