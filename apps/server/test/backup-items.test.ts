import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BACKUP_TABLES, UNSAVED_TABLES } from "../src/backup.ts";
import { verifyBackup } from "../src/backupitems.ts";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

const apps: TestApp[] = [];
async function app() { const t = await testApp(); apps.push(t); return t; }
afterEach(async () => { while (apps.length) await apps.pop()!.close(); });

async function fakeFile(t: TestApp, projectId: string, createdBy: string, name: string) {
  const id = randomUUID();
  await t.services.files.create(id, projectId, createdBy, {
    name, source: { format: "figma", originalName: `${name}.fig`, bytes: 4, figVersion: 1 },
    stats: { nodes: 1, pages: 1, variables: 0, images: 0 }, pages: [{ id: "0:1", name: "Seite 1", internal: false, nodeCount: 1 }],
  }, { source: new Uint8Array([1, 2, 3, 4]), report: { ok: true }, clientDocGz: new Uint8Array([31, 139, 8, 0]), thumbnail: new Uint8Array([137, 80, 78, 71]) });
  return id;
}

async function scenario() {
  const t = await app();
  const ctx = await setup(t.app);
  const anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org");
  const a = await fakeFile(t, ctx.projectId, ctx.ownerId, "Startseite");
  const b = await fakeFile(t, ctx.projectId, anna.id, "Warenkorb");
  const root = (await ctx.owner.post(`/api/files/${a}/comments`, { body: "Abstand prüfen", pageId: "0:1", x: 1, y: 2 })).json();
  await anna.client.post(`/api/files/${a}/comments`, { body: "Erledigt", threadId: root.id });
  // Exportsperre muss mit der Datei zurückkommen
  await ctx.owner.patch(`/api/files/${b}`, { viewerExport: false });
  const made = await ctx.owner.post("/api/admin/backups");
  expect(made.statusCode, made.body).toBe(201);
  const name = (made.json().file as string).split("/").pop()!;
  return { t, ctx, anna, a, b, name };
}

describe("Sicherungen: Zeitplan, Test und einzelne Wiederherstellung", () => {
  it("sichert jede Tabelle (außer kurzlebigen)", async () => {
    const t = await app();
    const tables = (await t.services.db.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")).map((r) => r.table_name);
    expect(tables.filter((x) => !UNSAVED_TABLES.includes(x) && !(BACKUP_TABLES as readonly string[]).includes(x))).toEqual([]);
    expect(BACKUP_TABLES.filter((x) => !tables.includes(x))).toEqual([]);
  });

  it("Zeitplan aus der Verwaltung", async () => {
    const t = await app();
    const ctx = await setup(t.app);
    const anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org", "admin");
    expect((await ctx.owner.get("/api/admin/backups")).json().status).toMatchObject({ at: "03:00", keep: 7, verify: true, fromSettings: false });
    expect((await ctx.owner.put("/api/admin/backups/settings", { at: "25:00" })).statusCode).toBe(400);
    expect((await anna.client.put("/api/admin/backups/settings", { at: "02:30" })).statusCode).toBe(403);
    const r = await ctx.owner.put("/api/admin/backups/settings", { at: "02:30", keep: 3, verify: false });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().status).toMatchObject({ at: "02:30", keep: 3, verify: false, fromSettings: true });
    // überlebt einen Neustart des Dienstes
    await t.services.backups.load();
    expect(t.services.backups.status()).toMatchObject({ at: "02:30", keep: 3 });
    expect((await ctx.owner.put("/api/admin/backups/settings", { at: null })).json().status).toMatchObject({ at: null, nextRun: null });
  });

  it("Wiederherstellungstest erkennt gute und beschädigte Sicherungen", async () => {
    const { t, ctx, name } = await scenario();
    const check = await ctx.owner.post(`/api/admin/backups/${name}/verify?wait=1`);
    expect(check.statusCode, check.body).toBe(200);
    expect(check.json()).toMatchObject({ ok: true, files: 2, blobs: 8 });
    expect(check.json().tables.comments).toBe(2);
    const { backups } = (await ctx.owner.get("/api/admin/backups")).json();
    expect(backups[0]).toMatchObject({ name, check: { ok: true, files: 2 } });

    const path = join(t.services.config.backup.dir, name);
    const bytes = readFileSync(path);
    const cut = join(t.dir, "kaputt.moqli-backup");
    writeFileSync(cut, bytes.subarray(0, Math.floor(bytes.length * 0.6)));
    const bad = await verifyBackup(cut);
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/abgeschnitten|unvollständig|Prüfsumme/);
  });

  it("holt eine gelöschte Datei mit alter ID samt Kommentaren zurück, eine vorhandene als Kopie", async () => {
    const { ctx, anna, a, b, name } = await scenario();
    expect((await ctx.owner.del(`/api/files/${a}`)).statusCode).toBe(200);
    // im Papierkorb gilt die Datei noch als vorhanden
    expect((await ctx.owner.get(`/api/admin/backups/${name}/contents`)).json().files.find((f: { id: string }) => f.id === a)).toMatchObject({ exists: true, trashed: true });
    expect((await ctx.owner.del(`/api/files/${a}/purge`)).statusCode).toBe(204);
    const contents = (await ctx.owner.get(`/api/admin/backups/${name}/contents`)).json();
    expect(contents.files.map((f: { name: string; exists: boolean }) => [f.name, f.exists]).sort()).toEqual([["Startseite", false], ["Warenkorb", true]]);
    expect(contents.projects).toEqual([expect.objectContaining({ id: ctx.projectId, exists: true })]);
    // nur die Administration der Instanz
    expect((await anna.client.post(`/api/admin/backups/${name}/restore`, { fileIds: [a] })).statusCode).toBe(403);

    const r = await ctx.owner.post(`/api/admin/backups/${name}/restore`, { fileIds: [a, b] });
    expect(r.statusCode, r.body).toBe(200);
    const files = r.json().files as { id: string; sourceId: string; name: string; copy: boolean }[];
    expect(files.find((f) => f.sourceId === a)).toMatchObject({ id: a, name: "Startseite", copy: false });
    const copy = files.find((f) => f.sourceId === b)!;
    expect(copy.copy).toBe(true);
    expect(copy.id).not.toBe(b);
    expect(copy.name).toMatch(/^Warenkorb \(Sicherung \d{4}-\d{2}-\d{2}\)$/);
    expect((await ctx.owner.get(`/api/files/${copy.id}`)).json()).toMatchObject({ viewerExport: false });
    expect((await ctx.owner.get(`/api/files/${a}`)).json()).toMatchObject({ viewerExport: true });
    expect(r.json().rows).toMatchObject({ comments: 2, file_versions: 2 });

    expect((await ctx.owner.get(`/api/files/${a}`)).statusCode).toBe(200);
    const comments = (await ctx.owner.get(`/api/files/${a}/comments`)).json();
    expect(comments).toHaveLength(2);
    expect(comments[1].threadId).toBe(comments[0].id);
    expect((await anna.client.get(`/api/files/${copy.id}`)).json().name).toBe(copy.name);
    // Kommentare der Kopie hängen an der Kopie, das Original bleibt unberührt
    expect((await ctx.owner.get(`/api/files/${b}/comments`)).json()).toHaveLength(0);
    const audit = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=file.restored`)).json();
    expect(Array.isArray(audit) ? audit : audit.entries).toHaveLength(2);
  });

  it("holt ein gelöschtes Projekt zurück; vorhandenes als Kopie; Fehler lassen nichts zurück", async () => {
    const { t, ctx, anna, a, name } = await scenario();
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: anna.id, role: "editor" }] });
    // vorhandenes Projekt → Kopie mit neuen IDs
    const copy = await ctx.owner.post(`/api/admin/backups/${name}/restore`, { projectId: ctx.projectId });
    expect(copy.statusCode, copy.body).toBe(200);
    expect(copy.json().project).toMatchObject({ recreated: false, name: expect.stringMatching(/\(Sicherung /) });
    expect(copy.json().files.every((f: { copy: boolean; name: string }) => f.copy && !/Sicherung/.test(f.name))).toBe(true);

    expect((await ctx.owner.del(`/api/projects/${ctx.projectId}`)).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/files/${a}`)).statusCode).toBe(404);
    expect((await ctx.owner.del(`/api/projects/${ctx.projectId}/purge`)).statusCode).toBe(204);
    const r = await ctx.owner.post(`/api/admin/backups/${name}/restore`, { projectId: ctx.projectId });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().project).toMatchObject({ id: ctx.projectId, recreated: true });
    expect((await ctx.owner.get(`/api/files/${a}`)).statusCode).toBe(200);
    expect([...(await t.services.files.readSource(a))]).toEqual([1, 2, 3, 4]);

    // Datei, deren Projekt fehlt, ohne Ziel → Fehler, keine Reste im Objektspeicher
    await ctx.owner.del(`/api/projects/${ctx.projectId}`);
    await ctx.owner.del(`/api/projects/${ctx.projectId}/purge`);
    const before: string[] = [];
    for await (const k of t.services.blobs.list("files/")) before.push(k);
    const fail = await ctx.owner.post(`/api/admin/backups/${name}/restore`, { fileIds: [a] });
    expect(fail.statusCode).toBe(409);
    const after: string[] = [];
    for await (const k of t.services.blobs.list("files/")) after.push(k);
    expect(after).toEqual(before);
    expect((await ctx.owner.post(`/api/admin/backups/${name}/restore`, { fileIds: [randomUUID()], targetProjectId: copy.json().project.id })).statusCode).toBe(404);
    expect((await ctx.owner.post(`/api/admin/backups/${name}/restore`, {})).statusCode).toBe(400);
  });

  it("über MCP-Abfragen (Scope admin)", async () => {
    const { t, ctx, a, name } = await scenario();
    await ctx.owner.del(`/api/files/${a}`);
    await ctx.owner.del(`/api/files/${a}/purge`);
    const list = (await ctx.owner.post("/api/q/list_backups", {})).json();
    expect(list.backups[0].name).toBe(name);
    const c = (await ctx.owner.post("/api/q/get_backup_contents", { backup: name })).json();
    expect(c.files.find((f: { id: string }) => f.id === a).exists).toBe(false);
    const r = await ctx.owner.post("/api/q/restore_from_backup", { backup: name, fileIds: [a] });
    expect(r.statusCode, r.body).toBe(200);
    expect((await ctx.owner.get(`/api/files/${a}`)).statusCode).toBe(200);
    // Token ohne admin-Scope
    const token = (await ctx.owner.post("/api/me/tokens", { name: "ci", scopes: ["read", "write"] })).json().token as string;
    const denied = await t.app.inject({ method: "POST", url: "/api/q/list_backups", headers: { authorization: `Bearer ${token}` }, payload: {} });
    expect(denied.statusCode).toBe(403);
  });
});
