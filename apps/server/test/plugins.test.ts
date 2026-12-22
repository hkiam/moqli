import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Plugins der Organisation", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(async () => { await t.close(); });
  const manifest = { id: "de.test.kontrast", name: "Kontrast", version: "1.0", permissions: ["write"], network: ["https://api.example.com/v1"] };

  it("Admins installieren, aktualisieren und entfernen; Mitglieder lesen", async () => {
    const r = await ctx.owner.post(`/api/orgs/${ctx.orgId}/plugins`, { manifest, code: "moqli.close('hallo')" });
    expect(r.statusCode).toBe(201);
    const p = r.json();
    expect(p.manifest).toMatchObject({ id: "de.test.kontrast", permissions: ["write"], network: ["https://api.example.com"] });
    // gleiche Manifest-ID → Aktualisierung derselben Zeile
    const u = await ctx.owner.post(`/api/orgs/${ctx.orgId}/plugins`, { manifest: { ...manifest, version: "1.1" }, code: "moqli.close('neu')" });
    expect(u.statusCode).toBe(200);
    expect(u.json().id).toBe(p.id);
    const { client: m } = await member(t.app, ctx.owner, ctx.orgId, "pia@example.org");
    const list = (await m.get(`/api/orgs/${ctx.orgId}/plugins`)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: p.id, manifest: { version: "1.1" }, createdBy: "Olga Owner" });
    expect(list[0].code).toBeUndefined();
    const code = await m.get(`/api/orgs/${ctx.orgId}/plugins/${p.id}/code`);
    expect(code.statusCode).toBe(200);
    expect(code.body).toBe("moqli.close('neu')");
    expect(code.headers["content-type"]).toContain("javascript");
    // Mitglieder dürfen nicht installieren oder löschen
    expect((await m.post(`/api/orgs/${ctx.orgId}/plugins`, { manifest: { ...manifest, id: "de.test.x" }, code: "1" })).statusCode).toBe(403);
    expect((await m.del(`/api/orgs/${ctx.orgId}/plugins/${p.id}`)).statusCode).toBe(403);
    expect((await ctx.owner.del(`/api/orgs/${ctx.orgId}/plugins/${p.id}`)).statusCode).toBe(200);
    expect((await m.get(`/api/orgs/${ctx.orgId}/plugins/${p.id}/code`)).statusCode).toBe(404);
  });

  it("lehnt ungültige Manifeste ab und schützt den Code vor Fremden", async () => {
    const bad = await ctx.owner.post(`/api/orgs/${ctx.orgId}/plugins`, { manifest: { id: "X Y", name: "", permissions: ["root"] }, code: "1" });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error ?? bad.body).toContain("Unbekanntes Recht");
    const ok = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/plugins`, { manifest, code: "1" })).json();
    expect((await t.app.inject({ method: "GET", url: `/api/orgs/${ctx.orgId}/plugins/${ok.id}/code` })).statusCode).toBe(401);
  });
});
