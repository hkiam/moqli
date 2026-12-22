import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBackup, listBackups, nextRun, restoreBackup, rotateBackup } from "../src/backup.ts";
import { Client, member, multipartBody, PW, setup, testApp, type TestApp } from "./helpers.ts";

const apps: TestApp[] = [];
async function app() { const t = await testApp(); apps.push(t); return t; }
afterEach(async () => { while (apps.length) await apps.pop()!.close(); });

/** Legt eine Datei ohne echten Figma-Import an (Inhalte sind für Backup und Export nur Bytes). */
async function fakeFile(t: TestApp, projectId: string, createdBy: string, name = "Entwurf") {
  const id = randomUUID();
  await t.services.files.create(id, projectId, createdBy, {
    name, source: { format: "figma", originalName: `${name}.fig`, bytes: 4, figVersion: 1 },
    stats: { nodes: 1, pages: 1, variables: 0, images: 0 }, pages: [{ id: "0:1", name: "Seite 1", internal: false, nodeCount: 1 }],
  }, { source: new Uint8Array([1, 2, 3, 4]), report: { ok: true }, clientDocGz: new Uint8Array([31, 139, 8, 0]), thumbnail: new Uint8Array([137, 80, 78, 71]) });
  return id;
}

async function populated() {
  const t = await app();
  const ctx = await setup(t.app);
  const anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org");
  const fileId = await fakeFile(t, ctx.projectId, ctx.ownerId);
  const root = (await ctx.owner.post(`/api/files/${fileId}/comments`, { body: "Abstand prüfen @anna", pageId: "0:1", x: 1, y: 2, mentions: [anna.id] })).json();
  await anna.client.post(`/api/files/${fileId}/comments`, { body: "Erledigt", threadId: root.id });
  const token = (await ctx.owner.post("/api/me/tokens", { name: "ci", scopes: ["read"] })).json().token as string;
  // Tabelle mit Ziffer im Namen (Sicherungseintrag db/a11y_annotations.0.json.gz)
  await t.services.db.query("insert into a11y_annotations (file_id, address, data, updated_by, updated_via, updated_at) values ($1, '0:2', '{}'::jsonb, $2, 'ui', now())", [fileId, ctx.ownerId]);
  return { t, ctx, anna, fileId, token };
}

describe("Backup und Wiederherstellung", () => {
  it("überträgt eine Instanz vollständig in eine leere", async () => {
    const { t, fileId, token } = await populated();
    const file = join(t.dir, "test.moqli-backup");
    const sum = await createBackup(t.services.db, t.services.blobs, file);
    expect(sum.tables["users"]).toBe(2);
    expect(sum.tables["comments"]).toBe(2);
    expect(sum.blobs).toBe(4);

    const target = await app();
    const r = await restoreBackup(target.services.db, target.services.blobs, file);
    expect(r.tables["files"]).toBe(1);
    expect(r.tables["a11y_annotations"]).toBe(1);

    // Anmeldung, Datei, Kommentare, Erwähnungen, Inhalte und Tokens sind wieder da
    const owner = new Client(target.app);
    expect((await owner.post("/api/auth/login", { email: "owner@example.org", password: PW })).statusCode).toBe(200);
    const list = (await owner.get("/api/files")).json();
    expect(list.map((f: { id: string }) => f.id)).toEqual([fileId]);
    const comments = (await owner.get(`/api/files/${fileId}/comments`)).json();
    expect(comments).toHaveLength(2);
    expect(comments[0].mentions).toHaveLength(1);
    expect([...(await target.services.files.readSource(fileId))]).toEqual([1, 2, 3, 4]);
    const auth = await target.app.inject({ method: "GET", url: "/api/me", headers: { authorization: `Bearer ${token}` } });
    expect(auth.json().user?.email).toBe("owner@example.org");
    // Protokoll läuft weiter, ohne Schlüsselkonflikt
    expect((await owner.patch(`/api/files/${fileId}`, { name: "Umbenannt" })).statusCode).toBe(200);
  });

  it("verweigert eine Zielinstanz mit Daten, ersetzt sie mit force und räumt fremde Objekte weg", async () => {
    const { t } = await populated();
    const file = join(t.dir, "a.moqli-backup");
    await createBackup(t.services.db, t.services.blobs, file);

    const target = await app();
    const other = await setup(target.app);
    const foreign = await fakeFile(target, other.projectId, other.ownerId, "Fremd");
    await expect(restoreBackup(target.services.db, target.services.blobs, file)).rejects.toThrow(/bereits Daten/);
    await restoreBackup(target.services.db, target.services.blobs, file, { force: true });
    expect(await target.services.files.get(foreign)).toBeUndefined();
    expect(await target.services.blobs.get(`files/${foreign}/source.fig`)).toBeUndefined();
    // Die alte Sitzung gilt nicht mehr
    expect((await other.owner.get("/api/me")).json().user).toBeNull();
  });

  it("zieht bei Sicherungen älterer Schemastände die Versionseinträge nach", async () => {
    const { t, fileId } = await populated();
    await t.services.db.query("delete from file_versions"); // wie eine Sicherung aus Schema 1/2
    const file = join(t.dir, "alt.moqli-backup");
    await createBackup(t.services.db, t.services.blobs, file);
    const target = await app();
    await restoreBackup(target.services.db, target.services.blobs, file);
    expect((await target.services.files.versions(fileId)).map((v) => v.number)).toEqual([1]);
  });

  it("lässt die Datenbank bei einer abgeschnittenen Sicherung unverändert", async () => {
    const { t } = await populated();
    const file = join(t.dir, "b.moqli-backup");
    await createBackup(t.services.db, t.services.blobs, file);
    const bytes = readFileSync(file);
    writeFileSync(file, bytes.subarray(0, Math.floor(bytes.length * 0.6)));

    const target = await app();
    const other = await setup(target.app);
    await expect(restoreBackup(target.services.db, target.services.blobs, file, { force: true })).rejects.toThrow();
    expect((await other.owner.get("/api/me")).json().user?.email).toBe("owner@example.org");
  });

  it("behält beim Rotieren nur die neuesten Sicherungen", async () => {
    const { t } = await populated();
    const dir = join(t.dir, "backups");
    for (let i = 0; i < 3; i++) { await rotateBackup(t.services.db, t.services.blobs, dir, 2); await new Promise((r) => setTimeout(r, 1100)); }
    const names = (await listBackups(dir)).map((b) => b.name);
    expect(names).toHaveLength(2);
    expect(names[0]! > names[1]!).toBe(true);
  }, 15_000);

  it("berechnet den nächsten Termin", () => {
    const now = new Date(2026, 10, 16, 4, 0);
    expect(nextRun("03:00", now)).toEqual(new Date(2026, 10, 17, 3, 0));
    expect(nextRun("23:30", now)).toEqual(new Date(2026, 10, 16, 23, 30));
    expect(() => nextRun("3 Uhr")).toThrow();
  });

  it("Sicherungen über die API nur für die Administration", async () => {
    const { t, ctx, anna } = await populated();
    expect((await anna.client.get("/api/admin/backups")).statusCode).toBe(403);
    const made = await ctx.owner.post("/api/admin/backups");
    expect(made.statusCode).toBe(201);
    const { backups } = (await ctx.owner.get("/api/admin/backups")).json();
    expect(backups).toHaveLength(1);
    const dl = await ctx.owner.get(`/api/admin/backups/${backups[0].name}`);
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.subarray(257, 262).toString()).toBe("ustar");
    expect((await ctx.owner.get("/api/admin/backups/..%2Fpg")).statusCode).toBe(400);
    expect(backups[0].name).toMatch(/\.moqli-backup$/);
    expect(t.services.config.backup.dir.startsWith(t.dir)).toBe(true);
  });
});

describe(".moqli-Export und -Import", () => {
  it("überträgt Datei und Kommentare in eine andere Instanz", async () => {
    const { t, ctx, fileId } = await populated();
    const viewer = await member(t.app, ctx.owner, ctx.orgId, "vera@example.org");
    expect((await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: "viewer" })).statusCode).toBe(200);
    expect((await viewer.client.get(`/api/files/${fileId}/export`)).statusCode).toBe(403);

    const res = await ctx.owner.get(`/api/files/${fileId}/export`);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toContain("Entwurf.moqli");

    const target = await app();
    const other = await setup(target.app);
    const body = multipartBody("Entwurf.moqli", res.rawPayload);
    const up = await target.app.inject({ method: "POST", url: `/api/projects/${other.projectId}/files`, headers: { cookie: other.owner.cookie, ...body.headers }, payload: body.payload });
    expect(up.statusCode).toBe(201);
    const [meta] = up.json();
    expect(meta.id).not.toBe(fileId);
    expect(meta.name).toBe("Entwurf");
    const comments = (await other.owner.get(`/api/files/${meta.id}/comments`)).json();
    expect(comments).toHaveLength(2);
    // Owner gibt es dort auch (gleiche E-Mail) → zugeordnet; Anna nicht → Name im Text
    expect(comments[0].author?.name).toBe("Olga Owner");
    expect(comments[1].author).toBeNull();
    expect(comments[1].body).toContain("— anna");
    expect(comments[1].threadId).toBe(comments[0].id);
    expect([...(await target.services.files.readThumbnail(meta.id))!]).toEqual([137, 80, 78, 71]);
  });
});
