/**
 * Rechte rund um Bibliotheken: „verwenden“ ohne Leserecht (Organisation, Team, Projekt), Veröffentlichen nur
 * durch Projekt-Admins oder nach Freigabe, und „Warum hat X Zugriff?“.
 */
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Rechte für Bibliotheken", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let mia: Awaited<ReturnType<typeof member>>;
  let basis: string, lib: string, app: string;

  const apply = async (c: typeof ctx.owner, fileId: string, ops: unknown[]) => {
    const r = await c.post("/api/q/propose_changes", { fileId, title: "Test", apply: true, screenshot: false, ops });
    expect(r.statusCode, r.body).toBe(200);
  };
  const visibleLibs = async () => ((await mia.client.get(`/api/libraries?fileId=${app}`)).json() as { fileId: string; access: string }[]).filter((l) => l.fileId === lib);

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    mia = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: mia.id, role: "editor" }] });
    // privates Projekt „Basis“ mit veröffentlichter Bibliothek
    basis = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Basis", defaultRole: null })).json().id;
    const f = (await ctx.owner.post(`/api/projects/${basis}/files/new`, { name: "Fundament" })).json();
    lib = f.id;
    await apply(ctx.owner, lib, [{ op: "create", type: "component", parent: f.pages[0].id, props: { name: "Knopf", width: 80, height: 32, fill: "#336699" } }]);
    expect((await ctx.owner.post(`/api/files/${lib}/library`, {})).statusCode).toBe(200);
    app = (await mia.client.post(`/api/projects/${ctx.projectId}/files/new`, { name: "App" })).json().id;
  });
  afterAll(() => t.close());

  it("Verwenden ohne Leserecht: Organisation, Projekt, Team", async () => {
    expect(await visibleLibs()).toEqual([]);
    expect((await mia.client.get(`/api/libraries/${lib}/snapshot`)).statusCode).toBe(404);
    // Freigabe nur durch Projekt-Admins der Bibliothek
    expect((await mia.client.put(`/api/files/${lib}/library/grants`, { grants: [{ subjectType: "org", subjectId: ctx.orgId }] })).statusCode).toBe(404);
    expect((await ctx.owner.put(`/api/files/${lib}/library/grants`, { grants: [{ subjectType: "org", subjectId: "00000000-0000-4000-8000-000000000000" }] })).statusCode).toBe(400);
    const g = await ctx.owner.put(`/api/files/${lib}/library/grants`, { grants: [{ subjectType: "org", subjectId: ctx.orgId }] });
    expect(g.json()).toEqual([{ subjectType: "org", subjectId: ctx.orgId, name: "Testorg" }]);
    expect(await visibleLibs()).toEqual([expect.objectContaining({ access: "use" })]);
    // Arbeitsdatei bleibt unsichtbar, die veröffentlichte Version ist nutzbar
    expect((await mia.client.get(`/api/files/${lib}`)).statusCode).toBe(404);
    expect((await mia.client.get(`/api/libraries/${lib}/snapshot`)).statusCode).toBe(200);
    expect((await mia.client.get(`/api/files/${lib}/library/versions`)).statusCode).toBe(200);
    expect((await mia.client.put(`/api/files/${app}/libraries/${lib}`, {})).statusCode).toBe(204);
    await apply(mia.client, app, [{ op: "instance", component: "Knopf", parent: (await mia.client.get(`/api/files/${app}`)).json().pages[0].id }]);
    const graph = (await mia.client.get(`/api/orgs/${ctx.orgId}/library-graph`)).json();
    expect(graph.edges).toEqual([expect.objectContaining({ from: app, to: lib, version: 1 })]);

    // Projekt-Freigabe: Mitglieder des Projekts von Mia
    await ctx.owner.put(`/api/files/${lib}/library/grants`, { grants: [{ subjectType: "project", subjectId: ctx.projectId }] });
    expect(await visibleLibs()).toHaveLength(1);
    // Team-Freigabe
    const team = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/teams`, { name: "Design", members: [mia.id] })).json().id as string;
    await ctx.owner.put(`/api/files/${lib}/library/grants`, { grants: [{ subjectType: "team", subjectId: team }] });
    expect(await visibleLibs()).toHaveLength(1);
    // ohne Freigabe wieder weg
    await ctx.owner.put(`/api/files/${lib}/library/grants`, { grants: [] });
    expect(await visibleLibs()).toEqual([]);
    expect((await mia.client.get(`/api/libraries/${lib}/snapshot`)).statusCode).toBe(404);
  });

  it("Veröffentlichen: nur Projekt-Admins oder nach Freigabe", async () => {
    await ctx.owner.put(`/api/projects/${basis}/grants`, { grants: [{ subjectType: "user", subjectId: ctx.ownerId, role: "admin" }, { subjectType: "user", subjectId: mia.id, role: "editor" }] });
    expect((await ctx.owner.patch(`/api/projects/${basis}`, { libraryPublish: "admins" })).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/projects/${basis}`)).json().libraryPublish).toBe("admins");
    let r = await mia.client.post(`/api/files/${lib}/library`, {});
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe("publish-admins");
    expect((await mia.client.post(`/api/files/${lib}/library/requests`, {})).statusCode).toBe(400);

    await ctx.owner.patch(`/api/projects/${basis}`, { libraryPublish: "review" });
    expect((await mia.client.get(`/api/files/${lib}/library`)).json()).toMatchObject({ mode: "review", canPublish: false, canRequest: true, canApprove: false });
    r = await mia.client.post(`/api/files/${lib}/library`, {});
    expect(r.json().code).toBe("publish-review");
    const page = (await mia.client.get(`/api/files/${lib}`)).json().pages[0].id;
    await apply(mia.client, lib, [{ op: "create", type: "component", parent: page, props: { name: "Schalter", width: 40, height: 20 } }]);
    const req = (await mia.client.post(`/api/files/${lib}/library/requests`, { description: "Schalter neu" })).json();
    expect(req).toMatchObject({ status: "open", summary: "Neu: 1 Komponente", requestedBy: { id: mia.id } });
    // nach dem Antrag weiter geändert: freigegeben wird der eingereichte Stand
    await apply(mia.client, lib, [{ op: "create", type: "component", parent: page, props: { name: "Später", width: 40, height: 20 } }]);
    expect((await mia.client.post(`/api/library-requests/${req.id}/decide`, { approve: true })).statusCode).toBe(403);
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/library-requests`)).json().map((x: { id: string }) => x.id)).toEqual([req.id]);
    const d = (await ctx.owner.post(`/api/library-requests/${req.id}/decide`, { approve: true, note: "passt" })).json();
    expect(d.request).toMatchObject({ status: "approved", version: 2, note: "passt" });
    expect(d.published).toMatchObject({ version: 2, description: "Schalter neu", publishedBy: { id: mia.id } });
    const snap = JSON.parse(gunzipSync((await ctx.owner.get(`/api/libraries/${lib}/snapshot?version=2`)).rawPayload).toString("utf8"));
    expect(snap.components.map((c: { name: string }) => c.name).sort()).toEqual(["Knopf", "Schalter"]);
    expect((await ctx.owner.post(`/api/library-requests/${req.id}/decide`, { approve: false })).statusCode).toBe(409);
    // eigener Antrag: nicht selbst freigeben; zurückziehen
    const own = (await ctx.owner.post(`/api/files/${lib}/library/requests`, {})).json();
    expect((await ctx.owner.post(`/api/library-requests/${own.id}/decide`, { approve: true })).statusCode).toBe(403);
    expect((await mia.client.del(`/api/library-requests/${own.id}`)).statusCode).toBe(403);
    expect((await ctx.owner.del(`/api/library-requests/${own.id}`)).statusCode).toBe(204);
    // Admins veröffentlichen direkt
    expect((await ctx.owner.post(`/api/files/${lib}/library`, {})).json().version).toBe(3);
    await ctx.owner.patch(`/api/projects/${basis}`, { libraryPublish: "editors" });
  });

  it("Warum hat X Zugriff?", async () => {
    const e = (await ctx.owner.get(`/api/files/${lib}/access/explain?user=mia@example.org`)).json();
    expect(e).toMatchObject({ orgRole: "member", role: "editor", user: { id: mia.id } });
    expect(e.sources).toEqual([expect.objectContaining({ via: "user", role: "editor", counted: true })]);
    // Owner: Rolle aus der Organisation
    expect((await ctx.owner.get(`/api/projects/${basis}/access/explain`)).json()).toMatchObject({ role: "owner", sources: [{ via: "org", role: "owner" }] });
    // Mia darf nur über sich selbst fragen
    expect((await mia.client.get(`/api/projects/${ctx.projectId}/access/explain?user=owner@example.org`)).statusCode).toBe(403);
    const self = (await mia.client.get(`/api/projects/${ctx.projectId}/access/explain`)).json();
    expect(self.role).toBe("editor");
    expect(self.sources.map((x: { via: string }) => x.via).sort()).toEqual(["default", "user"]);
    // eingeschränkte Datei: Projektrolle zählt nicht, Dateifreigabe schon
    await ctx.owner.patch(`/api/files/${app}`, { restricted: true });
    let x = (await ctx.owner.get(`/api/files/${app}/access/explain?user=${mia.id}`)).json();
    expect(x.role).toBeNull();
    expect(x.notes.join(" ")).toContain("eingeschränkt");
    await ctx.owner.put(`/api/files/${app}/grants`, { grants: [{ subjectType: "user", subjectId: mia.id, role: "commenter" }] });
    x = (await ctx.owner.get(`/api/files/${app}/access/explain?user=${mia.id}`)).json();
    expect(x.role).toBe("commenter");
    expect((await t.services.access.fileRole({ user: { id: mia.id, email: "", name: "", isAdmin: false, disabled: false }, via: "session" }, app))?.role).toBe("commenter");
    // Übersicht je Person in der Verwaltung
    const o = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/members/${mia.id}/access`)).json();
    expect(o).toMatchObject({ orgRole: "member", user: { id: mia.id } });
    expect(o.projects.find((p: { id: string }) => p.id === ctx.projectId)).toMatchObject({ role: "editor" });
    expect(o.projects.find((p: { id: string }) => p.id === basis).sources).toEqual([expect.objectContaining({ via: "user", label: "Freigabe im Projekt „Basis“" })]);
    expect(o.files).toEqual([expect.objectContaining({ id: app, role: "commenter", restricted: true, label: "Freigabe an die Person" })]);
    expect((await mia.client.get(`/api/orgs/${ctx.orgId}/members/${mia.id}/access`)).statusCode).toBe(403);
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/members/00000000-0000-4000-8000-000000000000/access`)).statusCode).toBe(404);
    // MCP
    expect((await ctx.owner.post("/api/q/explain_access", { fileId: app, user: "mia@example.org" })).json()).toMatchObject({ role: "commenter" });
  });
});
