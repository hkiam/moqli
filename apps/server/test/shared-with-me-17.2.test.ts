/**
 * „Mit mir geteilt“ (Welle 17.2): ausdrückliche Einladungen (Datei an Person oder Team, Projektmitgliedschaft, Gast)
 * erscheinen mit „geteilt von“, „geteilt am“ und Rolle – Organisationszugriff, Eigenes und Papierkorb nicht.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mergeShared, type SharedRow } from "../src/sharedwithme.ts";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("mergeShared", () => {
  const row = (p: Partial<SharedRow>): SharedRow => ({
    kind: "file", id: "f1", name: "Datei", orgId: "o", orgName: "Org", projectId: "p", project: "Projekt", role: "viewer", subjectType: "user", team: null,
    sharedById: "u1", sharedByName: "Uta", sharedAt: "2026-11-01T10:00:00Z", guest: false, ...p,
  });
  it("fasst Freigaben an Person und Team zusammen: höchste Rolle, direkte Freigabe vor Team", () => {
    const r = mergeShared([
      row({ subjectType: "team", team: "Design", role: "editor", sharedById: "u2", sharedByName: "Tom", sharedAt: "2026-11-05T00:00:00Z" }),
      row({ role: "viewer" }),
      row({ kind: "project", id: "p1", name: "P", role: "commenter", sharedAt: null, sharedById: null, fileCount: 3 }),
    ]);
    expect(r).toHaveLength(2);
    expect(r.find((x) => x.kind === "file")).toMatchObject({ role: "editor", team: "Design", sharedBy: { id: "u2", name: "Tom" }, sharedAt: "2026-11-05T00:00:00.000Z" });
    expect(r.find((x) => x.kind === "project")).toMatchObject({ role: "commenter", sharedBy: null, sharedAt: null, fileCount: 3 });
    const tie = mergeShared([row({ subjectType: "team", team: "Design", role: "editor" }), row({ role: "editor", sharedByName: "Direkt" })]);
    expect(tie[0]).toMatchObject({ team: null, sharedBy: { name: "Direkt" } });
  });
});

describe("Mit mir geteilt", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("listet Freigaben an Person, Team und Gast, nicht aber Organisationszugriff und Eigenes", async () => {
    const mia = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    const gast = await member(t.app, ctx.owner, ctx.orgId, "gast@example.org", "guest");
    const newFile = async (name: string, projectId = ctx.projectId) => (await ctx.owner.post(`/api/projects/${projectId}/files/new`, { name })).json() as { id: string };

    // vorher: leer (Mia sieht Dateien des Projekts über die Standardrolle – das zählt nicht)
    const org = await newFile("Für alle");
    expect((await ctx.owner.patch(`/api/files/${org.id}`, { orgRole: "viewer" })).statusCode).toBe(200);
    let r = await mia.client.get("/api/shared-with-me");
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().items).toEqual([]);

    // Datei direkt an Mia und an ein Team mit Mia
    const direct = await newFile("Direkt");
    expect((await ctx.owner.put(`/api/files/${direct.id}/grants`, { grants: [{ subjectType: "user", subjectId: mia.id, role: "commenter" }] })).statusCode).toBe(200);
    const team = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/teams`, { name: "Design", members: [mia.id] })).json() as { id: string };
    const viaTeam = await newFile("Übers Team");
    expect((await ctx.owner.put(`/api/files/${viaTeam.id}/grants`, { grants: [{ subjectType: "team", subjectId: team.id, role: "editor" }] })).statusCode).toBe(200);

    // Projekt mit Mia als Mitglied
    const proj = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Kampagne", defaultRole: null })).json() as { id: string };
    await newFile("Im Projekt", proj.id);
    const g = await ctx.owner.put(`/api/projects/${proj.id}/grants`, { grants: [{ subjectType: "user", subjectId: ctx.ownerId, role: "admin" }, { subjectType: "user", subjectId: mia.id, role: "editor" }] });
    expect(g.statusCode, g.body).toBe(200);

    // Eigenes zählt nicht: Mia legt im Projekt selbst eine Datei an
    expect((await mia.client.post(`/api/projects/${proj.id}/files/new`, { name: "Von Mia" })).statusCode).toBe(201);

    r = await mia.client.get("/api/shared-with-me");
    const items = r.json().items as { kind: string; id: string; name: string; role: string; team: string | null; sharedBy: { name: string } | null; sharedAt: string | null; guest: boolean; fileCount?: number; file?: { version: number; favorite: boolean } }[];
    expect(items.map((i) => i.name).sort()).toEqual(["Direkt", "Kampagne", "Übers Team"]);
    expect(items.find((i) => i.id === direct.id)).toMatchObject({ kind: "file", role: "commenter", team: null, sharedBy: { name: "Olga Owner" }, guest: false, file: { version: expect.any(Number), favorite: false } });
    expect(items.find((i) => i.id === viaTeam.id)).toMatchObject({ role: "editor", team: "Design" });
    const p = items.find((i) => i.id === proj.id)!;
    expect(p).toMatchObject({ kind: "project", role: "editor", sharedBy: { name: "Olga Owner" }, fileCount: 2 });
    expect(Date.parse(p.sharedAt!)).toBeGreaterThan(Date.now() - 60_000);

    // erneutes Speichern der Freigaben behält „geteilt am“
    await ctx.owner.put(`/api/projects/${proj.id}/grants`, { grants: [{ subjectType: "user", subjectId: ctx.ownerId, role: "admin" }, { subjectType: "user", subjectId: mia.id, role: "viewer" }] });
    const again = ((await mia.client.get("/api/shared-with-me")).json().items as typeof items).find((i) => i.id === proj.id)!;
    expect(again).toMatchObject({ role: "viewer", sharedAt: p.sharedAt });

    // der Owner hat nichts mit sich geteilt bekommen
    expect((await ctx.owner.get("/api/shared-with-me")).json().items).toEqual([]);

    // Gast mit Dateifreigabe; Organisationszugriff gilt für Gäste ohnehin nicht
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { guestFileSharing: true })).statusCode).toBeLessThan(300);
    const forGuest = await newFile("Für den Gast");
    const gg = await ctx.owner.put(`/api/files/${forGuest.id}/grants`, { grants: [{ subjectType: "user", subjectId: gast.id, role: "viewer" }] });
    expect(gg.statusCode, gg.body).toBe(200);
    const gi = (await gast.client.get("/api/shared-with-me")).json().items;
    expect(gi).toMatchObject([{ id: forGuest.id, guest: true, role: "viewer" }]);

    // Papierkorb und entzogene Freigaben verschwinden
    expect((await ctx.owner.del(`/api/files/${direct.id}`)).statusCode).toBeLessThan(300);
    await ctx.owner.put(`/api/projects/${proj.id}/grants`, { grants: [{ subjectType: "user", subjectId: ctx.ownerId, role: "admin" }] });
    expect(((await mia.client.get("/api/shared-with-me")).json().items as typeof items).map((i) => i.name)).toEqual(["Übers Team"]);

    // ohne Anmeldung nichts
    expect((await t.app.inject({ method: "GET", url: "/api/shared-with-me" })).statusCode).toBe(401);
  }, 60_000);
});
