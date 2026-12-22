/** `moqli lint --server`: Regelwerk von Organisation und Projekt (bzw. Datei) mit Zugriffstoken laden */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadLintRules, mergeLintConfig } from "../src/lintrules.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("CLI: Regelwerk vom Server", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("lädt die wirksamen Regeln und lässt lokale Angaben vorgehen", async () => {
    const lib = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Designset" })).json() as { id: string };
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/design-rules`, { libraries: [lib.id], fonts: ["Inter"], lint: { rules: { "hardcoded-color": "error" } } });
    await ctx.owner.put(`/api/projects/${ctx.projectId}/design-rules`, { lint: { grid: 8, rules: { "default-name": "off" } } });
    const token = (await ctx.owner.post("/api/me/tokens", { name: "ci", scopes: ["read"] })).json().token as string;
    const f = (async (url: string, init: RequestInit = {}) => {
      const u = new URL(url);
      const r = await t.app.inject({ method: "GET", url: u.pathname + u.search, headers: init.headers as Record<string, string> });
      return new Response(new Uint8Array(r.rawPayload), { status: r.statusCode, headers: r.headers as Record<string, string> });
    }) as unknown as typeof fetch;

    const p = await loadLintRules({ server: "http://moqli.test/", token, project: ctx.projectId, fetch: f });
    expect(p.scope).toBe("project");
    expect(p.config).toEqual({ rules: { "hardcoded-color": "error", "default-name": "off" }, grid: 8, fonts: ["Inter"], libraries: [lib.id], isLibrary: false });
    // die Designset-Datei selbst darf lokale Komponenten haben
    expect((await loadLintRules({ server: "http://moqli.test", token, file: lib.id, fetch: f })).config.isLibrary).toBe(true);

    expect(mergeLintConfig(p.config, { grid: 4, rules: { "hardcoded-color": "warning" } })).toMatchObject({ grid: 4, rules: { "hardcoded-color": "warning", "default-name": "off" }, fonts: ["Inter"] });
    await expect(loadLintRules({ server: "http://moqli.test", token: "falsch", project: ctx.projectId, fetch: f })).rejects.toThrow("401");
    await expect(loadLintRules({ server: "http://moqli.test", token, fetch: f })).rejects.toThrow("--project");
  });
});
