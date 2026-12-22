/**
 * Teilen (Welle 13.4): allgemeiner Zugriff „Organisation“ und wieder kopierbare Freigabelinks.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Teilen: Organisation und Links", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  let mia: { client: Client; id: string };
  let gast: { client: Client; id: string };
  beforeAll(async () => {
    t = await testApp({ secretKey: "test-geheimnis-fuer-links" });
    ctx = await setup(t.app);
    // eigenes Projekt ohne Standardrolle: Mitglieder sehen es nicht
    const p = await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Intern" });
    expect(p.statusCode, p.body).toBeLessThan(300);
    const projectId = p.json().id as string;
    await ctx.owner.patch(`/api/projects/${projectId}`, { defaultRole: null });
    fileId = (await ctx.owner.post(`/api/projects/${projectId}/files/new`, { name: "Geteilt" })).json().id;
    mia = await member(t.app, ctx.owner, ctx.orgId, "mia-13@example.org");
    gast = await member(t.app, ctx.owner, ctx.orgId, "gast-134@example.org", "guest");
  });
  afterAll(() => t.close());

  it("Allgemeiner Zugriff „Organisation“: Mitglieder ja, Gäste nein, nur eingeladene hebt ihn auf", async () => {
    expect((await mia.client.get(`/api/files/${fileId}`)).statusCode).toBe(404);
    const set = await ctx.owner.patch(`/api/files/${fileId}`, { orgRole: "commenter" });
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json()).toMatchObject({ orgRole: "commenter", restricted: false });
    expect((await mia.client.get(`/api/files/${fileId}`)).json().role).toBe("commenter");
    expect((await gast.client.get(`/api/files/${fileId}`)).statusCode).toBe(404);
    const grants = (await ctx.owner.get(`/api/files/${fileId}/grants`)).json();
    expect(grants).toMatchObject({ orgRole: "commenter", orgName: "Testorg" });
    const why = (await ctx.owner.get(`/api/files/${fileId}/access/explain?user=${mia.id}`)).json();
    expect(why.role).toBe("commenter");
    expect(why.sources.map((x: { via: string }) => x.via)).toContain("file-org");

    // Mitglieder ohne Verwaltungsrecht dürfen den Zugriff nicht ändern
    expect((await mia.client.patch(`/api/files/${fileId}`, { orgRole: "editor" })).statusCode).toBe(403);

    // nur eingeladene Personen: Organisation entfällt
    const r = await ctx.owner.patch(`/api/files/${fileId}`, { restricted: true });
    expect(r.json()).toMatchObject({ orgRole: null, restricted: true });
    expect((await mia.client.get(`/api/files/${fileId}`)).statusCode).toBe(404);
    // wieder Organisation, diesmal bearbeiten
    expect((await ctx.owner.patch(`/api/files/${fileId}`, { orgRole: "editor" })).json()).toMatchObject({ orgRole: "editor", restricted: false });
    expect((await mia.client.get(`/api/files/${fileId}`)).json().role).toBe("editor");
    // zurück auf Projekt
    expect((await ctx.owner.patch(`/api/files/${fileId}`, { orgRole: null })).json().orgRole).toBeNull();
    expect((await mia.client.get(`/api/files/${fileId}`)).statusCode).toBe(404);
  });

  it("Freigabelinks bleiben kopierbar und funktionieren", async () => {
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}`, { allowPublicLinks: true });
    const created = await ctx.owner.post(`/api/files/${fileId}/links`, { role: "viewer", expiresDays: 7 });
    expect(created.statusCode, created.body).toBe(201);
    const list = (await ctx.owner.get(`/api/files/${fileId}/links`)).json();
    expect(list[0].url).toBe(created.json().url);
    // versiegelt gespeichert, nicht im Klartext
    const row = await t.services.db.one<{ token_sealed: string }>("select token_sealed from share_links where id = $1", [created.json().id]);
    expect(row?.token_sealed.startsWith("v1:")).toBe(true);
    // Links von vor der Änderung haben keine Adresse
    await t.services.db.query("update share_links set token_sealed = null where id = $1", [created.json().id]);
    expect((await ctx.owner.get(`/api/files/${fileId}/links`)).json()[0].url).toBeUndefined();
  });
});
