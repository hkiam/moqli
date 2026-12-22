import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSketchFixture } from "../../../packages/io-formats/test/sketch-fixture.ts";
import { mcp, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

describe("Inspect und Code Connect je Sprache über REST und MCP (Welle 14.2)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("Inspect.sketch", buildSketchFixture());
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, { fileId: file, ...input });

  it("inspect_node: Maße, CSS und Assets eines Frames", async () => {
    const r = await q("inspect_node", { nodeId: "AB-1" });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d).toMatchObject({ node: { id: "AB-1", name: "Anmeldung", type: "frame", page: { name: "Start" } }, size: { width: 375, height: 667 } });
    expect(d.css).toMatch(/width: 375px/);
    expect(d.codeConnect).toBeUndefined();
    const kinds = d.assets.map((a: { kind: string; name: string }) => `${a.kind}:${a.name}`);
    expect(kinds).toEqual(["image:Foto"]); // Slices überspringt der Sketch-Import
    expect((await q("inspect_node", { nodeId: "9:9" })).statusCode).toBe(404);
  });

  it("speichert Schnipsel je Sprache und zeigt sie an Instanzen", async () => {
    const put = await ctx.owner.put(`/api/files/${file}/dev/MASTER-1`, { code: { snippets: { swiftui: { component: "PrimaryButton", import: "import DesignSystem" }, fluent: { component: "Button" } } } });
    expect(put.statusCode).toBe(200);
    // ungültige Sprache wird abgelehnt
    expect((await ctx.owner.put(`/api/files/${file}/dev/MASTER-1`, { code: { snippets: { kotlin: { component: "X" } } } })).statusCode).toBe(400);
    // Code-Links liefern auch Links ohne React-Komponente
    const links = (await ctx.owner.get(`/api/files/${file}/code-links`)).json();
    expect(links["MASTER-1"].snippets.swiftui.component).toBe("PrimaryButton");
    const d = (await q("inspect_node", { nodeId: "I-1" })).json();
    const swift = d.codeConnect.find((c: { lang: string }) => c.lang === "swiftui");
    expect(swift).toMatchObject({ component: "PrimaryButton", connected: true });
    expect(swift.code).toMatch(/^import DesignSystem\n\nPrimaryButton/);
    expect(d.codeConnect.map((c: { lang: string }) => c.lang)).toEqual(["react", "react-native", "swiftui", "compose", "fluent"]);
    expect(d.codeConnect.find((c: { lang: string }) => c.lang === "fluent").code).toContain(`from "@fluentui/react-components"`);
  });

  it("export_asset: SVG als Text, PNG als Bild; MCP-Werkzeuge vorhanden", async () => {
    const svg = await q("export_asset", { nodeId: "V-1", format: "svg" });
    expect(svg.statusCode).toBe(200);
    expect(svg.body).toMatch(/<svg/);
    const tok = (await ctx.owner.post("/api/me/tokens", { name: "lesen", scopes: ["read"] })).json().token as string;
    const tools = (await mcp(t.app, tok, "tools/list", {})).json().result.tools.map((x: { name: string }) => x.name);
    expect(tools).toEqual(expect.arrayContaining(["inspect_node", "export_asset"]));
    const png = (await mcp(t.app, tok, "tools/call", { name: "export_asset", arguments: { fileId: file, nodeId: "AB-1", format: "png", scale: 0.25 } })).json().result;
    expect(png.content.find((c: { type: string }) => c.type === "image")?.mimeType).toBe("image/png");
  });
});
