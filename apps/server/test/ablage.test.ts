/**
 * Ablage im Dateibrowser (Welle 11.2): Favoriten, Entwürfe je Person, Duplizieren, Papierkorb je Projekt – mit Rechten.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Ablage (Welle 11.2)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let mia: Awaited<ReturnType<typeof member>>;
  let vera: Awaited<ReturnType<typeof member>>;
  let gast: Awaited<ReturnType<typeof member>>;
  let fileId: string;

  const newFile = async (c: Client, name: string, projectId = ctx.projectId) => (await c.post(`/api/projects/${projectId}/files/new`, { name })).json().id as string;
  const files = async (c: Client, q = "") => (await c.get(`/api/files${q}`)).json() as { id: string; name: string; favorite: boolean; projectId: string }[];

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    mia = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    vera = await member(t.app, ctx.owner, ctx.orgId, "vera@example.org");
    gast = await member(t.app, ctx.owner, ctx.orgId, "gast@example.org", "guest");
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: mia.id, role: "editor" }, { subjectType: "user", subjectId: vera.id, role: "viewer" }] });
    fileId = await newFile(ctx.owner, "Startseite");
  });
  afterAll(() => t.close());

  it("Favoriten sind je Person und nur für sichtbare Dateien", async () => {
    expect((await mia.client.put(`/api/files/${fileId}/favorite`, {})).json()).toEqual({ id: fileId, favorite: true });
    expect((await files(mia.client)).find((f) => f.id === fileId)?.favorite).toBe(true);
    expect((await files(ctx.owner)).find((f) => f.id === fileId)?.favorite).toBe(false);
    expect((await files(mia.client, "?favorites=1")).map((f) => f.id)).toEqual([fileId]);
    expect(await files(ctx.owner, "?favorites=1")).toEqual([]);
    // ohne Zugriff: wie nicht vorhanden
    expect((await gast.client.put(`/api/files/${fileId}/favorite`, {})).statusCode).toBe(404);
    expect((await new Client(t.app).put(`/api/files/${fileId}/favorite`, {})).statusCode).toBe(401);
    expect((await mia.client.del(`/api/files/${fileId}/favorite`)).json()).toEqual({ id: fileId, favorite: false });
    expect(await files(mia.client, "?favorites=1")).toEqual([]);
  });

  it("Entwürfe: privates Projekt je Person, nicht für andere sichtbar, nicht für Gäste", async () => {
    const a = (await mia.client.post(`/api/orgs/${ctx.orgId}/drafts`)).json().id as string;
    expect((await mia.client.post(`/api/orgs/${ctx.orgId}/drafts`)).json().id).toBe(a);
    const mine = (await mia.client.get(`/api/orgs/${ctx.orgId}/projects`)).json() as { id: string; draft?: boolean }[];
    expect(mine.find((p) => p.id === a)).toMatchObject({ draft: true });
    const draftFile = await newFile(mia.client, "Skizze", a);
    // andere sehen Projekt und Datei nicht – auch der Owner nicht in Listen und Suche
    expect(((await ctx.owner.get(`/api/orgs/${ctx.orgId}/projects`)).json() as { id: string }[]).map((p) => p.id)).not.toContain(a);
    expect((await files(ctx.owner)).map((f) => f.id)).not.toContain(draftFile);
    expect((await ctx.owner.get("/api/search?q=skizze")).json().files).toEqual([]);
    expect((await vera.client.get(`/api/projects/${a}`)).statusCode).toBe(404);
    expect((await vera.client.get(`/api/files/${draftFile}`)).statusCode).toBe(404);
    // geschützt: lässt sich nicht löschen
    expect((await mia.client.del(`/api/projects/${a}?confirmName=Entwürfe`)).statusCode).toBe(409);
    expect((await gast.client.post(`/api/orgs/${ctx.orgId}/drafts`)).statusCode).toBe(403);
    expect((await new Client(t.app).post(`/api/orgs/${ctx.orgId}/drafts`)).statusCode).toBe(401);
  });

  it("Duplizieren: gleiches Projekt mit Schreibrecht, sonst Entwürfe; Exportsperre und fremde Ziele werden abgelehnt", async () => {
    const r = await mia.client.post(`/api/files/${fileId}/duplicate`);
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ name: "Startseite (Kopie)", projectId: ctx.projectId });
    expect((await mia.client.get(`/api/files/${r.json().id}/document`)).statusCode).toBe(200);
    // Betrachterin (Projekt mit Standardrolle „Ansehen“): landet in den eigenen Entwürfen
    const viewProject = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Nur ansehen", defaultRole: "viewer" })).json().id as string;
    const src = await newFile(ctx.owner, "Vorlage", viewProject);
    const v = await vera.client.post(`/api/files/${src}/duplicate`, { name: "Meine Kopie" });
    expect(v.statusCode).toBe(201);
    const veraDrafts = (await vera.client.post(`/api/orgs/${ctx.orgId}/drafts`)).json().id;
    expect(v.json()).toMatchObject({ name: "Meine Kopie", projectId: veraDrafts });
    // ins Projekt ohne Schreibrecht: verboten
    expect((await vera.client.post(`/api/files/${src}/duplicate`, { projectId: viewProject })).statusCode).toBe(403);
    // Exportsperre für Betrachtende
    await ctx.owner.patch(`/api/files/${src}`, { viewerExport: false });
    expect((await vera.client.post(`/api/files/${src}/duplicate`)).statusCode).toBe(403);
    // ohne Zugriff
    expect((await gast.client.post(`/api/files/${fileId}/duplicate`)).statusCode).toBe(404);
    expect((await new Client(t.app).post(`/api/files/${fileId}/duplicate`)).statusCode).toBe(401);
  });

  it("Papierkorb je Projekt: nur Dateien des Projekts, nur mit Zugriff", async () => {
    const other = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Anderes" })).json().id as string;
    const a = await newFile(mia.client, "Weg damit");
    const b = await newFile(ctx.owner, "Auch weg", other);
    await mia.client.del(`/api/files/${a}`);
    await ctx.owner.del(`/api/files/${b}`);
    const tr = (await ctx.owner.get(`/api/projects/${ctx.projectId}/trash`)).json();
    expect(tr.files.map((f: { id: string }) => f.id)).toEqual([a]);
    expect((await mia.client.get(`/api/projects/${ctx.projectId}/trash`)).json().files.map((f: { id: string }) => f.id)).toEqual([a]);
    expect((await gast.client.get(`/api/projects/${ctx.projectId}/trash`)).statusCode).toBe(404);
  });
});
