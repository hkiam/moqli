/**
 * Zeitgesteuerte Sicherungen im laufenden Server und Zustand für die Verwaltung.
 *
 * Zeitplan: Uhrzeit, Anzahl und Wiederherstellungstest kommen aus der Verwaltung (Tabelle `instance_settings`,
 * Schlüssel „backup“); ohne Eintrag gelten MOQLI_BACKUP_AT und MOQLI_BACKUP_KEEP. Das Ergebnis eines Tests liegt
 * neben der Sicherung (`<name>.check.json`) und wandert mit ihr.
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { httpError } from "./access.ts";
import { listBackups, nextRun, rotateBackup, type BackupInfo, type BackupSummary } from "./backup.ts";
import { inspectBackup, restoreItems, verifyBackup, type BackupCheck, type RestoreItemsInput } from "./backupitems.ts";
import type { BlobStore } from "./blobs.ts";
import type { Config } from "./config.ts";
import type { Database } from "./db.ts";
import type { Principal } from "./access.ts";
import type { AuditEntry } from "./services.ts";

export interface BackupSettings {
  /** tägliche Uhrzeit „HH:MM“ (Ortszeit des Servers) oder null = keine automatische Sicherung */
  at: string | null;
  /** so viele Sicherungen behalten */
  keep: number;
  /** nach jeder automatischen Sicherung einen Wiederherstellungstest machen */
  verify: boolean;
}

export const backupSettingsPatch = z.object({
  at: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, "Uhrzeit als HH:MM").nullable(),
  keep: z.number().int().min(1).max(365),
  verify: z.boolean(),
}).partial();

export interface BackupStatus {
  dir: string; at: string | null; keep: number; verify: boolean; nextRun: string | null; running: boolean; checking: string | null;
  /** Einstellungen kommen aus der Verwaltung (sonst aus Umgebungsvariablen) */
  fromSettings: boolean;
  last: { ok: true; summary: BackupSummary } | { ok: false; error: string; at: string } | null;
}

const NAME = /^moqli-[\w.-]+\.moqli-backup$/;

export class BackupService {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<BackupSummary> | undefined;
  private checking: { name: string; promise: Promise<BackupCheck> } | undefined;
  private next: Date | undefined;
  private last: BackupStatus["last"] = null;
  private settings: BackupSettings;
  private fromSettings = false;
  private active = false;

  constructor(private readonly db: Database, private readonly blobs: BlobStore, private readonly cfg: Config["backup"], private readonly log: (msg: string, err?: unknown) => void = () => {}) {
    this.settings = { at: cfg.at, keep: cfg.keep, verify: true };
  }

  /** Einstellungen aus der Datenbank (falls in der Verwaltung gespeichert) */
  async load() {
    const r = await this.db.one<{ value: Partial<BackupSettings> }>("select value from instance_settings where key = 'backup'");
    this.fromSettings = !!r;
    this.settings = { at: this.cfg.at, keep: this.cfg.keep, verify: true, ...(r?.value ?? {}) };
    return this.settings;
  }

  /** Plant die tägliche Sicherung (nur im Serverbetrieb, nicht in Tests). */
  async schedule() {
    this.active = true;
    await this.load().catch((e) => this.log("Einstellungen der Sicherung nicht lesbar", e));
    this.plan();
  }

  private plan() {
    clearTimeout(this.timer);
    this.next = undefined;
    if (!this.active || !this.settings.at) return;
    this.next = nextRun(this.settings.at);
    this.timer = setTimeout(() => {
      void this.run()
        .then((s) => (this.settings.verify ? this.verify(s.file.split(/[\\/]/).pop()!) : undefined))
        .catch(() => {})
        .finally(() => this.plan());
    }, this.next.getTime() - Date.now());
    this.timer.unref();
  }

  stop() { this.active = false; clearTimeout(this.timer); }

  async updateSettings(patch: z.infer<typeof backupSettingsPatch>): Promise<BackupSettings> {
    const next = { ...this.settings, ...patch };
    await this.db.query("insert into instance_settings (key, value) values ('backup', $1) on conflict (key) do update set value = excluded.value, updated_at = now()", [JSON.stringify(next)]);
    this.settings = next;
    this.fromSettings = true;
    this.plan();
    return next;
  }

  /** Startet eine Sicherung; läuft schon eine, wird auf diese gewartet. */
  run(): Promise<BackupSummary> {
    this.running ??= rotateBackup(this.db, this.blobs, this.cfg.dir, this.settings.keep)
      .then((summary) => { this.last = { ok: true, summary }; this.log(`Sicherung geschrieben: ${summary.file} (${(summary.bytes / 1e6).toFixed(1)} MB)`); return summary; })
      .catch((e: Error) => { this.last = { ok: false, error: e.message, at: new Date().toISOString() }; this.log("Sicherung fehlgeschlagen", e); throw e; })
      .finally(() => { this.running = undefined; });
    return this.running;
  }

  private path(name: string) {
    if (!NAME.test(name)) throw httpError(400, "Ungültiger Name");
    const p = join(this.cfg.dir, name);
    if (!existsSync(p)) throw httpError(404, "Sicherung nicht gefunden");
    return p;
  }

  /** Wiederherstellungstest einer Sicherung; das Ergebnis wird neben ihr abgelegt */
  verify(name: string): Promise<BackupCheck> {
    const file = this.path(name);
    if (this.checking) return this.checking.name === name ? this.checking.promise : Promise.reject(httpError(409, "Es läuft bereits ein Wiederherstellungstest"));
    const promise = verifyBackup(file).then(async (check) => {
      await writeFile(`${file}.check.json`, JSON.stringify(check, null, 1));
      this.log(check.ok ? `Wiederherstellungstest bestanden: ${name} (${(check.durationMs / 1000).toFixed(1)} s)` : `Wiederherstellungstest fehlgeschlagen: ${name}: ${check.error}`);
      return check;
    }).finally(() => { this.checking = undefined; });
    this.checking = { name, promise };
    return promise;
  }

  async list(): Promise<(BackupInfo & { check: BackupCheck | null })[]> {
    const all = await listBackups(this.cfg.dir);
    return Promise.all(all.map(async (b) => {
      const p = join(this.cfg.dir, `${b.name}.check.json`);
      const check = existsSync(p) ? JSON.parse(await readFile(p, "utf8")) as BackupCheck : null;
      return { ...b, check };
    }));
  }

  inspect(name: string) { return inspectBackup(this.path(name)); }

  /** Dateien oder ein Projekt aus einer Sicherung zurückholen und protokollieren */
  async restore(p: Principal, name: string, input: RestoreItemsInput, audit: (p: Principal, e: AuditEntry) => Promise<void>) {
    const file = this.path(name);
    const { manifest } = await inspectBackup(file);
    const r = await restoreItems(this.db, this.blobs, file, input, manifest.createdAt);
    const orgOf = async (sql: string, id: string) => (await this.db.one<{ org_id: string }>(sql, [id]))?.org_id;
    for (const f of r.files) {
      await audit(p, { orgId: await orgOf("select p.org_id from files f join projects p on p.id = f.project_id where f.id = $1", f.id), action: "file.restored", targetType: "file", targetId: f.id, data: { backup: name, sourceId: f.sourceId, copy: f.copy, name: f.name } });
    }
    if (r.project) await audit(p, { orgId: await orgOf("select org_id from projects where id = $1", r.project.id), action: "project.restored", targetType: "project", targetId: r.project.id, data: { backup: name, ...r.project } });
    return r;
  }

  /** Inhalt einer Sicherung mit Kennzeichen, ob Projekte und Dateien heute noch existieren */
  async contents(name: string) {
    const c = await this.inspect(name);
    const [projects, files] = await Promise.all([
      this.db.query<{ id: string; trashed: boolean }>("select id, deleted_at is not null as trashed from projects where id = any($1::uuid[])", [c.projects.map((p) => p.id)]),
      this.db.query<{ id: string; trashed: boolean }>("select f.id, (f.deleted_at is not null or p.deleted_at is not null) as trashed from files f join projects p on p.id = f.project_id where f.id = any($1::uuid[])", [c.files.map((f) => f.id)]),
    ]);
    const liveP = new Set(projects.map((r) => r.id)), liveF = new Set(files.map((r) => r.id));
    // im Papierkorb: existiert noch (Wiederherstellen dort ist der bessere Weg; aus der Sicherung entsteht eine Kopie)
    const trashP = new Set(projects.filter((r) => r.trashed).map((r) => r.id)), trashF = new Set(files.filter((r) => r.trashed).map((r) => r.id));
    return {
      createdAt: c.manifest.createdAt, schemaVersion: c.manifest.schemaVersion, orgs: c.orgs,
      projects: c.projects.map((x) => ({ ...x, exists: liveP.has(x.id), ...(trashP.has(x.id) ? { trashed: true } : {}) })),
      files: c.files.map((x) => ({ ...x, exists: liveF.has(x.id), ...(trashF.has(x.id) ? { trashed: true } : {}) })),
    };
  }

  filePath(name: string) { return this.path(name); }

  status(): BackupStatus {
    return {
      dir: this.cfg.dir, at: this.settings.at, keep: this.settings.keep, verify: this.settings.verify, fromSettings: this.fromSettings,
      nextRun: this.next?.toISOString() ?? null, running: !!this.running, checking: this.checking?.name ?? null, last: this.last,
    };
  }
}
