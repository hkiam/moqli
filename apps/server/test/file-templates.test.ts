/**
 * Eigene Dateien als Vorlage (Welle 11.4): für sich oder für die Organisation, mit Rechten.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Eigene Vorlagen (Welle 11.4)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let mia: Awaited<ReturnType<typeof member>>;
  let otto: Awaited<ReturnType<typeof member>>;
  let gast: Awaited<ReturnType<typeof member>>;
  let secret: string;
  let ottoProject: string;

  const list = async (c: Client) => (await c.get("/api/templates/files")).json() as { fileId: string; scope: string; mine: boolean; name: string }[];

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    mia = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    otto = await member(t.app, ctx.owner, ctx.orgId, "otto@example.org");
    gast = await member(t.app, ctx.owner, ctx.orgId, "gast@example.org", "guest");
    // geheimes Projekt: nur Mia bearbeitet; Otto hat ein eigenes Projekt
    secret = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Geheim", defaultRole: null })).json().id;
    await ctx.owner.put(`/api/projects/${secret}/grants`, { grants: [{ subjectType: "user", subjectId: mia.id, role: "editor" }] });
    ottoProject = (await otto.client.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Ottos Projekt" })).json().id;
  });
  afterAll(() => t.close());

  it("eigene Vorlage: nur für die Person sichtbar", async () => {
    const id = (await mia.client.post(`/api/projects/${secret}/files/new`, { name: "Mias Raster" })).json().id;
    expect((await mia.client.put(`/api/files/${id}/template`, { scope: "user", description: "12 Spalten" })).json()).toMatchObject({ scope: "user" });
    expect((await list(mia.client)).map((x) => x.fileId)).toEqual([id]);
    expect(await list(otto.client)).toEqual([]);
    expect((await mia.client.get("/api/files")).json().find((f: { id: string }) => f.id === id)).toMatchObject({ template: "user" });
    // Otto kann sie nicht verwenden
    expect((await otto.client.post(`/api/projects/${ottoProject}/files/from-template`, { fileId: id })).statusCode).toBe(404);
    const made = await mia.client.post(`/api/projects/${secret}/files/from-template`, { fileId: id, name: "Neu aus Raster" });
    expect(made.statusCode).toBe(201);
    expect(made.json()).toMatchObject({ name: "Neu aus Raster", projectId: secret });
  });

  it("Organisationsvorlage: nur Projekt-Admins setzen; alle Mitglieder (nicht Gäste) verwenden sie, auch ohne Zugriff auf die Datei", async () => {
    const id = (await mia.client.post(`/api/projects/${secret}/files/new`, { name: "Firmenvorlage" })).json().id;
    // Mia bearbeitet nur – für die Organisation reicht das nicht
    expect((await mia.client.put(`/api/files/${id}/template`, { scope: "org" })).statusCode).toBe(403);
    expect((await ctx.owner.put(`/api/files/${id}/template`, { scope: "org" })).statusCode).toBe(200);
    expect((await list(otto.client)).map((x) => x.fileId)).toContain(id);
    expect((await otto.client.get(`/api/files/${id}`)).statusCode).toBe(404);
    const made = await otto.client.post(`/api/projects/${ottoProject}/files/from-template`, { fileId: id });
    expect(made.statusCode).toBe(201);
    expect(made.json()).toMatchObject({ name: "Firmenvorlage", projectId: ottoProject });
    // nicht in ein Projekt ohne Schreibrecht
    expect((await otto.client.post(`/api/projects/${secret}/files/from-template`, { fileId: id })).statusCode).toBe(404);
    // Gäste: keine Organisationsvorlagen
    expect(await list(gast.client)).toEqual([]);
    expect((await new Client(t.app).get("/api/templates/files")).statusCode).toBe(401);
    // zurückziehen: Mia (nicht Erstellerin, nur Bearbeiten) nicht, der Owner schon
    expect((await mia.client.del(`/api/files/${id}/template`)).statusCode).toBe(403);
    expect((await otto.client.del(`/api/files/${id}/template`)).statusCode).toBe(404);
    expect((await ctx.owner.del(`/api/files/${id}/template`)).statusCode).toBe(204);
    expect((await list(otto.client)).map((x) => x.fileId)).not.toContain(id);
  });

  it("Vorlage ohne Bearbeitungsrecht nicht setzbar; gelöschte Dateien verschwinden aus der Liste", async () => {
    const id = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Vom Owner" })).json().id;
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: otto.id, role: "viewer" }] });
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: "viewer" });
    expect((await otto.client.put(`/api/files/${id}/template`, { scope: "user" })).statusCode).toBe(403);
    await ctx.owner.put(`/api/files/${id}/template`, { scope: "org" });
    expect((await list(otto.client)).map((x) => x.fileId)).toContain(id);
    await ctx.owner.del(`/api/files/${id}`);
    expect((await list(otto.client)).map((x) => x.fileId)).not.toContain(id);
  });
});
