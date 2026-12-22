import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc } from "@moqli/model";
import { buildSketchFixture } from "../../../packages/io-formats/test/sketch-fixture.ts";
import { mcp, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

describe("Specs über REST und MCP (Welle 10.1)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("Spec.sketch", buildSketchFixture());
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("legt an, liest, schlägt Änderungen vor und wendet sie an", async () => {
    const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, { fileId: file, ...input });
    expect((await q("list_specs", {})).json().specs).toEqual([]);
    expect((await q("get_spec", {})).statusCode).toBe(404);

    // anlegen und sofort anwenden, mit Verweis auf eine Komponente und einem ins Leere
    const md = "# Anmeldung\n\n- [ ] Knopf wie [Button](moqli://node/MASTER-1)\n- [x] Fehlt: [weg](moqli://node/9:9)\n";
    const created = await q("update_spec", { markdown: md, apply: true });
    expect(created.statusCode).toBe(200);
    expect(created.json().warnings[0]).toMatch(/9:9/);
    const id = created.json().nodeId as string;
    const live = fromYDoc((await t.services.live.snapshot(file)).ydoc);
    expect(live.nodes[id]).toMatchObject({ type: "spec", name: "Anmeldung", spec: { markdown: md } });

    const list = (await q("list_specs", {})).json().specs;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, title: "Anmeldung", refs: 2, tasks: { total: 2, done: 1 } });
    const spec = (await q("get_spec", {})).json();
    expect(spec.markdown).toBe(md);
    expect(spec.refs).toEqual([expect.objectContaining({ id: "MASTER-1", type: "component" }), { id: "9:9", label: "weg", missing: true }]);
    expect(spec.requirements).toEqual([]);

    // Vorschlag: Live-Stand bleibt, bis jemand annimmt
    const proposed = (await q("update_spec", { nodeId: id, markdown: "# Anmeldung\n\nNeu" })).json();
    expect(proposed.status).toBe("open");
    expect(fromYDoc((await t.services.live.snapshot(file)).ydoc).nodes[id]!.spec!.markdown).toBe(md);
    expect((await q("apply_change_set", { id: proposed.changeSet })).statusCode).toBe(200);
    expect((await q("get_spec", { nodeId: id })).json().markdown).toBe("# Anmeldung\n\nNeu");

    // keine Spec: verständlicher Fehler
    expect((await q("get_spec", { nodeId: "MASTER-1" })).json().error).toMatch(/keine Spec/);

    // Anforderungen an der Spec erscheinen in get_spec
    await q("save_requirement", { nodeId: id, title: "Anmelden", criteria: [{ text: "Fehlermeldung" }] });
    expect((await q("get_spec", { nodeId: id })).json().requirements).toEqual([expect.objectContaining({ title: "Anmelden", criteria: [{ text: "Fehlermeldung", done: false }] })]);
  });

  it("MCP: Werkzeuge und Hinweis für Agenten", async () => {
    const tok = (await ctx.owner.post("/api/me/tokens", { name: "lesen", scopes: ["read"] })).json().token as string;
    const init = (await mcp(t.app, tok, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } })).json().result;
    expect(init.instructions).toMatch(/Idee → Spec → Screens → Code/);
    const tools = (await mcp(t.app, tok, "tools/list", {})).json().result.tools.map((x: { name: string }) => x.name);
    expect(tools).toEqual(expect.arrayContaining(["list_specs", "get_spec", "update_spec"]));
    const r = (await mcp(t.app, tok, "tools/call", { name: "list_specs", arguments: { fileId: file } })).json().result;
    expect(JSON.parse(r.content[0].text).specs).toHaveLength(1);
    // Lese-Token darf nicht schreiben
    expect((await mcp(t.app, tok, "tools/call", { name: "update_spec", arguments: { fileId: file, markdown: "# x" } })).json().result.isError).toBe(true);
  });
});
