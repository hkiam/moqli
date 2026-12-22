/**
 * Papierkorb und Löschschutz: weiches Löschen von Dateien und Projekten, Wiederherstellen, endgültiges Löschen,
 * Frist der Organisation, Schutz und Warnung bei verwendeten Bibliotheken.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Papierkorb und Löschschutz", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let mia: Awaited<ReturnType<typeof member>>;

  const newFile = async (c = ctx.owner, name = "Datei", projectId = ctx.projectId) => (await c.post(`/api/projects/${projectId}/files/new`, { name })).json().id as string;
  const newProject = async (name: string) => (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name })).json().id as string;
  const trash = async (c = ctx.owner) => (await c.get(`/api/orgs/${ctx.orgId}/trash`)).json() as { days: number; files: { id: string; canPurge: boolean; purgeAt: string }[]; projects: { id: string; files: number }[] };

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    mia = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: mia.id, role: "editor" }] });
  });
  afterAll(() => t.close());

  it("Datei: löschen, im Papierkorb sehen, wiederherstellen, endgültig löschen", async () => {
    const id = await newFile(mia.client, "Entwurf");
    const del = await mia.client.del(`/api/files/${id}`);
    expect(del.statusCode).toBe(200);
    expect(del.json()).toMatchObject({ trashed: true, name: "Entwurf" });
    // unsichtbar für alle Zugriffe und Listen
    expect((await ctx.owner.get(`/api/files/${id}`)).statusCode).toBe(404);
    expect((await ctx.owner.get(`/api/files?projectId=${ctx.projectId}`)).json().map((f: { id: string }) => f.id)).not.toContain(id);
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/projects`)).json()[0].fileCount).toBe(0);
    // Papierkorb: Mia (selbst gelöscht) und Owner (verwaltet) sehen sie; Frist 30 Tage
    const mine = await trash(mia.client);
    expect(mine.days).toBe(30);
    expect(mine.files).toEqual([expect.objectContaining({ id, canPurge: true })]);
    expect(Math.round((Date.parse(mine.files[0]!.purgeAt) - Date.now()) / 86_400_000)).toBe(30);
    expect((await trash()).files.map((f) => f.id)).toContain(id);

    expect((await mia.client.post(`/api/files/${id}/restore`, {})).json()).toMatchObject({ id, name: "Entwurf" });
    expect((await ctx.owner.get(`/api/files/${id}`)).statusCode).toBe(200);
    // endgültig nur aus dem Papierkorb
    expect((await mia.client.del(`/api/files/${id}/purge`)).statusCode).toBe(404);
    await mia.client.del(`/api/files/${id}`);
    expect((await mia.client.del(`/api/files/${id}/purge`)).statusCode).toBe(204);
    expect((await mia.client.post(`/api/files/${id}/restore`, {})).statusCode).toBe(404);
    const audit = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=file.`)).json();
    expect((Array.isArray(audit) ? audit : audit.entries).map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(["file.trashed", "file.restored", "file.purged"]));
  });

  it("Fremde Dateien: nur Ersteller oder Projekt-Admins löschen endgültig", async () => {
    const id = await newFile(ctx.owner, "Von Olga");
    await mia.client.del(`/api/files/${id}`);
    expect((await trash(mia.client)).files.find((f) => f.id === id)).toMatchObject({ canPurge: false });
    expect((await mia.client.del(`/api/files/${id}/purge`)).statusCode).toBe(403);
    expect((await ctx.owner.del(`/api/files/${id}/purge`)).statusCode).toBe(204);
  });

  it("Schutz: geschützte Dateien und Projekte lassen sich nicht löschen oder verschieben", async () => {
    const id = await newFile(ctx.owner, "Wichtig");
    // nur wer das Projekt verwaltet, setzt den Schutz
    expect((await mia.client.patch(`/api/files/${id}`, { protected: true })).statusCode).toBe(403);
    expect((await ctx.owner.patch(`/api/files/${id}`, { protected: true })).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/files/${id}`)).json().protected).toBe(true);
    const del = await mia.client.del(`/api/files/${id}`);
    expect(del.statusCode).toBe(409);
    expect(del.json().error).toContain("geschützt");
    const other = await newProject("Anderes");
    expect((await ctx.owner.patch(`/api/files/${id}`, { projectId: other })).statusCode).toBe(409);
    // Projekt mit geschützter Datei nicht löschbar; geschütztes Projekt auch nicht
    expect((await ctx.owner.del(`/api/projects/${ctx.projectId}`)).json().error).toContain("geschützte Dateien");
    await ctx.owner.patch(`/api/projects/${other}`, { protected: true });
    expect((await ctx.owner.get(`/api/projects/${other}`)).json().protected).toBe(true);
    expect((await ctx.owner.del(`/api/projects/${other}`)).statusCode).toBe(409);
    await ctx.owner.patch(`/api/projects/${other}`, { protected: false });
    await ctx.owner.patch(`/api/files/${id}`, { protected: false });
    expect((await mia.client.del(`/api/files/${id}`)).statusCode).toBe(200);
  });

  it("Projekt: samt Dateien in den Papierkorb, Name bestätigen, wiederherstellen, endgültig löschen", async () => {
    const pid = await newProject("Altprojekt");
    const a = await newFile(ctx.owner, "A", pid), b = await newFile(ctx.owner, "B", pid);
    await ctx.owner.del(`/api/files/${b}`); // B lag schon vorher im Papierkorb
    expect((await ctx.owner.del(`/api/projects/${pid}?confirmName=altprojekt`)).statusCode).toBe(400);
    const r = await ctx.owner.del(`/api/projects/${pid}?confirmName=Altprojekt`);
    expect(r.json()).toMatchObject({ trashed: true, files: 1 });
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/projects`)).json().map((p: { id: string }) => p.id)).not.toContain(pid);
    expect((await ctx.owner.get(`/api/files/${a}`)).statusCode).toBe(404);
    const tr = await trash();
    expect(tr.projects).toEqual([expect.objectContaining({ id: pid, files: 1 })]);
    // Dateien eines gelöschten Projekts erscheinen nicht einzeln; einzeln wiederherstellen geht nicht
    expect(tr.files.map((f) => f.id)).not.toContain(b);
    expect((await ctx.owner.post(`/api/files/${b}/restore`, {})).statusCode).toBe(409);
    // Mia verwaltet das Projekt nicht
    expect((await trash(mia.client)).projects).toEqual([]);
    expect((await mia.client.post(`/api/projects/${pid}/restore`, {})).statusCode).toBe(403);

    expect((await ctx.owner.post(`/api/projects/${pid}/restore`, {})).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/files/${a}`)).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/files/${b}`)).statusCode).toBe(404); // bleibt im Papierkorb
    await ctx.owner.del(`/api/projects/${pid}`);
    expect((await ctx.owner.del(`/api/projects/${pid}/purge`)).statusCode).toBe(204);
    expect(await t.services.files.get(a)).toBeUndefined();
    expect(await t.services.files.get(b)).toBeUndefined();
  });

  it("Frist: Abgelaufenes löscht die Wartung endgültig", async () => {
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { trashDays: 7 })).statusCode).toBe(200);
    const old = await newFile(ctx.owner, "Alt"), fresh = await newFile(ctx.owner, "Frisch");
    await ctx.owner.del(`/api/files/${old}`);
    await ctx.owner.del(`/api/files/${fresh}`);
    const pid = await newProject("Altes Projekt");
    await newFile(ctx.owner, "Darin", pid);
    await ctx.owner.del(`/api/projects/${pid}`);
    await t.services.db.query("update files set deleted_at = now() - interval '8 days' where id = $1", [old]);
    await t.services.db.query("update projects set deleted_at = now() - interval '8 days' where id = $1", [pid]);
    expect((await trash()).days).toBe(7);
    expect(await t.services.trash.purgeExpired()).toEqual({ files: 1, projects: 1 });
    expect(await t.services.files.get(old)).toBeUndefined();
    expect(await t.services.files.get(fresh)).toBeDefined();
    expect((await t.services.db.query("select 1 from projects where id = $1", [pid])).length).toBe(0);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { trashDays: 30 });
  });

  it("Bibliotheken mit Nutzern: Löschen nur mit Bestätigung", async () => {
    const lib = await newFile(ctx.owner, "Kit");
    const page = (await ctx.owner.get(`/api/files/${lib}`)).json().pages[0].id as string;
    const pr = await ctx.owner.post("/api/q/propose_changes", { fileId: lib, title: "Knopf", apply: true, ops: [{ op: "create", type: "component", parent: page, props: { name: "Knopf", width: 80, height: 32, fill: "#336699" } }] });
    expect(pr.statusCode, pr.body).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib}/library`, {})).statusCode).toBe(200);
    const other = await newProject("Nutzer");
    const app = await newFile(ctx.owner, "App", other);
    expect((await ctx.owner.put(`/api/files/${app}/libraries/${lib}`, {})).statusCode).toBe(204);

    const r = await ctx.owner.del(`/api/files/${lib}`);
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: "library-in-use" });
    expect(r.json().error).toContain("1 Datei(en) in 1 Projekt(en)");
    // Projekt mit verwendeter Bibliothek ebenso
    const p2 = await newProject("Kit-Projekt");
    await ctx.owner.patch(`/api/files/${lib}`, { projectId: p2 });
    expect((await ctx.owner.del(`/api/projects/${p2}`)).json()).toMatchObject({ code: "library-in-use" });
    expect((await ctx.owner.del(`/api/files/${lib}?inUse=1`)).statusCode).toBe(200);
    // gelöschte Bibliotheken erscheinen nicht mehr in der Liste
    expect((await ctx.owner.get(`/api/libraries?fileId=${app}`)).json().map((l: { fileId: string }) => l.fileId)).not.toContain(lib);
  });
});
