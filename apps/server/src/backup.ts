/**
 * Backup und Wiederherstellung der ganzen Instanz: Datenbank (logisch, als JSON) und Objektspeicher.
 *
 * Eine Sicherung (*.moqli-backup) ist ein TAR-Archiv (ustar) – als Strom les- und schreibbar, ohne
 * Größengrenze, und mit `tar -tf` einsehbar:
 *   moqli-backup.json          Kennung, Formatversion, Schemaversion, Zeitpunkt
 *   db/<tabelle>.<n>.json.gz   Zeilen (je bis zu 5000), in Abhängigkeitsreihenfolge
 *   blobs/<schlüssel>          Objekte aus dem Objektspeicher (files/<id>/…), unverändert
 *   end.json                   Zeilen- und Objektzahlen; fehlt sie, ist die Sicherung unvollständig
 *
 * Das logische Format ist unabhängig vom Treiber: Ein Backup aus dem eingebetteten PostgreSQL (PGlite)
 * lässt sich in ein externes PostgreSQL einspielen und umgekehrt – so geht auch der Umzug.
 * Sitzungen werden nicht gesichert; nach einer Wiederherstellung melden sich alle neu an.
 */
import { closeSync, existsSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { mkdir, open, readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { BlobStore } from "./blobs.ts";
import type { Database, Sql } from "./db.ts";
import { migrations } from "./schema.ts";

/** Tabellen in Abhängigkeitsreihenfolge (Eltern vor Kindern). `sessions` und `oauth_codes` (kurzlebig) fehlen bewusst. */
export const BACKUP_TABLES = [
  "instance_settings", "orgs", "users", "oauth_clients", "identities", "org_members", "teams", "team_members", "projects", "project_grants", "webhooks",
  "files", "file_versions", "file_grants", "access_requests", "dev_items", "access_tokens", "scim_tokens", "share_links", "comments", "comment_mentions", "comment_reactions", "comment_reads", "comment_attachments",
  "a11y_annotations", "annotations", "reviews", "review_reviewers", "review_issues", "live_docs", "live_updates", "fonts", "audit_log",
  "change_sets", "libraries", "library_versions", "library_grants", "library_publish_requests", "file_libraries", "library_stats", "project_repos", "repo_mentions", "project_releases", "derived_files", "feedback", "org_ai", "ai_usage",
  "usability_tests", "usability_sessions", "branches", "branch_reviews", "branch_reviewers", "requirements", "plugins", "ai_agents", "ai_agent_runs",
  // Dateibrowser (Welle 11): Favoriten, eigene Vorlagen, Benachrichtigungen
  "file_favorites", "file_templates", "notifications",
  // Zwei-Faktor-Anmeldung (Welle 15.1): sonst wäre 2FA nach dem Wiederherstellen ohne Codes und Passkeys
  "recovery_codes", "passkeys",
] as const;
/** Tabellen, die bewusst nicht gesichert werden (kurzlebig, abgeleiteter Zwischenspeicher bzw. Verwaltung der Migrationen; Zustellungsprotokoll der Webhooks) */
export const UNSAVED_TABLES = ["sessions", "oauth_codes", "schema_migrations", "library_usage", "library_file_stats", "webhook_deliveries"];
/** Gesicherte Objekte: Dateien, hochgeladene Schriften, Bildschirmfotos von Rückmeldungen, Bibliotheksversionen */
const BLOB_PREFIXES = ["files/", "fonts/", "feedback/", "libraries/"];
async function* listAll(blobs: { list(prefix: string): AsyncIterable<string> }) {
  for (const prefix of BLOB_PREFIXES) yield* blobs.list(prefix);
}

/** Antworten verweisen auf den ersten Kommentar eines Fadens, also erst die Fäden. */
const ORDER: Partial<Record<string, string>> = { comments: "order by (thread_id is not null), created_at", audit_log: "order by id", live_updates: "order by seq", ai_usage: "order by id" };
const CHUNK = 5000;
const FORMAT = "moqli-backup";
const VERSION = 1;

export interface BackupSummary { file: string; bytes: number; tables: Record<string, number>; blobs: number; createdAt: string }
export interface Manifest { format: string; version: number; schemaVersion: number; createdAt: string }
interface End { tables: Record<string, number>; blobs: number }

const enc = new TextEncoder();
const dec = new TextDecoder();
export const schemaVersion = () => Math.max(...migrations.map((m) => m.version));

// ---- TAR (ustar), gerade so viel wie nötig ----

function tarHeader(name: string, size: number, mtime: Date): Uint8Array {
  let prefix = "", base = name;
  if (enc.encode(name).length > 100) {
    const cut = name.lastIndexOf("/", 155);
    prefix = name.slice(0, cut); base = name.slice(cut + 1);
    if (cut <= 0 || enc.encode(base).length > 100 || enc.encode(prefix).length > 155) throw new Error(`Name zu lang für TAR: ${name}`);
  }
  const h = new Uint8Array(512);
  const put = (off: number, len: number, v: string) => h.set(enc.encode(v).subarray(0, len), off);
  const oct = (off: number, len: number, n: number) => put(off, len, n.toString(8).padStart(len - 1, "0") + "\0");
  put(0, 100, base);
  oct(100, 8, 0o644); oct(108, 8, 0); oct(116, 8, 0);
  if (size >= 8 ** 11) throw new Error(`Objekt zu groß für TAR: ${name}`);
  oct(124, 12, size); oct(136, 12, Math.floor(mtime.getTime() / 1000));
  put(148, 8, "        ");
  put(156, 1, "0");
  put(257, 6, "ustar\0"); put(263, 2, "00");
  put(345, 155, prefix);
  oct(148, 7, h.reduce((a, b) => a + b, 0));
  return h;
}

const PAD = new Uint8Array(512);

/** Schreibt ein vollständiges Backup nach `outFile` (erst als .part, dann umbenannt). */
export async function createBackup(db: Database, blobs: BlobStore, outFile: string): Promise<BackupSummary> {
  const part = `${outFile}.part`;
  const fd = openSync(part, "w");
  const now = new Date();
  const add = (name: string, data: Uint8Array) => {
    writeSync(fd, tarHeader(name, data.length, now));
    writeSync(fd, data);
    if (data.length % 512) writeSync(fd, PAD, 0, 512 - (data.length % 512));
  };
  try {
    const createdAt = now.toISOString();
    add("moqli-backup.json", enc.encode(JSON.stringify({ format: FORMAT, version: VERSION, schemaVersion: schemaVersion(), createdAt } satisfies Manifest, null, 2)));

    // Ein einheitlicher Stand aller Tabellen
    const tables: Record<string, number> = {};
    await db.tx(async (sql) => {
      await sql.query("set transaction isolation level repeatable read");
      for (const t of BACKUP_TABLES) {
        const rows = (await sql.query<{ r: unknown }>(`select to_jsonb(t) as r from ${t} t ${ORDER[t] ?? ""}`)).map((x) => x.r);
        tables[t] = rows.length;
        for (let i = 0; i * CHUNK < rows.length; i++) add(`db/${t}.${i}.json.gz`, gzipSync(JSON.stringify(rows.slice(i * CHUNK, (i + 1) * CHUNK))));
      }
    });

    let count = 0;
    for await (const key of listAll(blobs)) {
      const data = await blobs.get(key);
      if (!data) continue; // zwischenzeitlich gelöscht
      add(`blobs/${key}`, data);
      count++;
    }
    add("end.json", enc.encode(JSON.stringify({ tables, blobs: count } satisfies End)));
    writeSync(fd, new Uint8Array(1024)); // Archivende
    closeSync(fd);
    renameSync(part, outFile);
    return { file: outFile, bytes: (await stat(outFile)).size, tables, blobs: count, createdAt };
  } catch (e) {
    try { closeSync(fd); } catch { /* schon zu */ }
    rmSync(part, { force: true });
    throw e;
  }
}

/** Liest ein TAR nacheinander; der Speicherbedarf bleibt beim größten Eintrag. */
export async function readTarEntries(file: string, onEntry: (name: string, data: Uint8Array) => Promise<void>, want: (name: string) => boolean = () => true) {
  const fh = await open(file, "r");
  try {
    const head = new Uint8Array(512);
    let pos = 0;
    for (;;) {
      const { bytesRead } = await fh.read(head, 0, 512, pos);
      if (bytesRead < 512) throw new Error("Sicherung ist abgeschnitten");
      if (head.every((b) => b === 0)) return;
      const str = (off: number, len: number) => dec.decode(head.subarray(off, off + len)).replace(/\0.*$/s, "");
      if (str(257, 5) !== "ustar") throw new Error("Keine Moqli-Sicherung (kein TAR-Archiv)");
      const sum = head.reduce((a, b, i) => a + (i >= 148 && i < 156 ? 32 : b), 0);
      if (sum !== parseInt(str(148, 8).trim(), 8)) throw new Error("Sicherung ist beschädigt (Prüfsumme)");
      const size = parseInt(str(124, 12).trim() || "0", 8);
      const prefix = str(345, 155), name = prefix ? `${prefix}/${str(0, 100)}` : str(0, 100);
      const regular = str(156, 1) === "0" || str(156, 1) === "";
      if (regular && want(name)) {
        const data = new Uint8Array(size);
        const r = size ? await fh.read(data, 0, size, pos + 512) : { bytesRead: 0 };
        if (r.bytesRead < size) throw new Error("Sicherung ist abgeschnitten");
        await onEntry(name, data);
      }
      pos += 512 + Math.ceil(size / 512) * 512;
    }
  } finally {
    await fh.close();
  }
}

export interface RestoreOptions {
  /** Vorhandene Daten ersetzen. Ohne diese Option muss die Zielinstanz leer sein. */
  force?: boolean;
  log?: (msg: string) => void;
}

/**
 * Spielt ein Backup ein. Die Datenbank wird in einer Transaktion ersetzt – bricht etwas ab (auch ein
 * unvollständiges Backup), bleibt sie unverändert. Objekte werden erst geschrieben, nach dem Erfolg
 * werden übrige Objekte entfernt, die nicht zum Backup gehören.
 */
export async function restoreBackup(db: Database, blobs: BlobStore, file: string, opts: RestoreOptions = {}): Promise<End & { manifest: Manifest }> {
  const log = opts.log ?? (() => {});
  const existing = await db.one<{ n: number }>("select (select count(*) from users)::int + (select count(*) from orgs)::int as n");
  if (existing!.n > 0 && !opts.force) throw new Error("Die Zielinstanz enthält bereits Daten. Mit --force werden sie ersetzt.");

  let manifest: Manifest | undefined;
  let end: End | undefined;
  const tables: Record<string, number> = {};
  const restored = new Set<string>();

  await db.tx(async (sql) => {
    if (opts.force) {
      for (const t of ["sessions", "oauth_codes", ...[...BACKUP_TABLES].reverse()]) await sql.query(`delete from ${t}`);
    }
    await readTarEntries(file, async (name, data) => {
      if (!manifest) {
        if (name !== "moqli-backup.json") throw new Error("Keine Moqli-Sicherung (Kennung fehlt)");
        manifest = JSON.parse(dec.decode(data)) as Manifest;
        if (manifest.format !== FORMAT || manifest.version > VERSION) throw new Error(`Unbekanntes Format: ${manifest.format} v${manifest.version}`);
        if (manifest.schemaVersion > schemaVersion()) throw new Error(`Sicherung stammt aus einer neueren Moqli-Version (Schema ${manifest.schemaVersion}, hier ${schemaVersion()})`);
        log(`Sicherung vom ${manifest.createdAt}, Schema ${manifest.schemaVersion}`);
        return;
      }
      if (end) throw new Error(`Unerwarteter Eintrag nach dem Ende: ${name}`);
      const m = /^db\/([a-z][a-z0-9_]*)\.\d+\.json\.gz$/.exec(name);
      if (m) {
        const t = m[1]!;
        if (!(BACKUP_TABLES as readonly string[]).includes(t)) throw new Error(`Unbekannte Tabelle: ${t}`);
        const rows = JSON.parse(dec.decode(gunzipSync(data))) as Record<string, unknown>[];
        await insertRows(sql, t, rows);
        tables[t] = (tables[t] ?? 0) + rows.length;
        return;
      }
      if (name.startsWith("blobs/")) {
        const key = name.slice(6);
        await blobs.put(key, data);
        restored.add(key);
        return;
      }
      if (name === "end.json") {
        end = JSON.parse(dec.decode(data)) as End;
        for (const t of BACKUP_TABLES) {
          if ((end.tables[t] ?? 0) !== (tables[t] ?? 0)) throw new Error(`Tabelle ${t}: ${tables[t] ?? 0} statt ${end.tables[t] ?? 0} Zeilen`);
        }
        if (end.blobs !== restored.size) throw new Error(`Objekte: ${restored.size} statt ${end.blobs}`);
        return;
      }
      throw new Error(`Unbekannter Eintrag: ${name}`);
    });
    if (!manifest) throw new Error("Leere oder beschädigte Sicherung");
    if (!end) throw new Error("Sicherung ist unvollständig (end.json fehlt)");
    await sql.query("select setval(pg_get_serial_sequence('audit_log', 'id'), (select coalesce(max(id), 0) + 1 from audit_log), false)");
    await sql.query("select setval(pg_get_serial_sequence('live_updates', 'seq'), (select coalesce(max(seq), 0) + 1 from live_updates), false)");
    await sql.query("select setval(pg_get_serial_sequence('ai_usage', 'id'), (select coalesce(max(id), 0) + 1 from ai_usage), false)");
    // Sicherungen aus älteren Schemaständen: fehlende Versionseinträge nachziehen (Schema 3)
    await sql.query(`insert into file_versions (file_id, number, meta, created_by, created_at)
      select f.id, f.version, f.meta, f.created_by, f.updated_at from files f
      where not exists (select 1 from file_versions v where v.file_id = f.id and v.number = f.version)`);
  });

  // Übrige Objekte entfernen (nur nach erfolgreicher Transaktion)
  const stale: string[] = [];
  for await (const key of listAll(blobs)) if (!restored.has(key)) stale.push(key);
  for (const key of stale) await blobs.removePrefix(key);
  if (stale.length) log(`${stale.length} Objekte entfernt, die nicht zur Sicherung gehörten`);
  return { ...end!, manifest: manifest! };
}

/** Fügt Zeilen ein. Spalten kommen aus dem Backup; fehlende (ältere Sicherung) erhalten ihren Standardwert. */
async function insertRows(sql: Sql, table: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]!);
  if (!cols.every((c) => /^[a-z][a-z0-9_]*$/.test(c))) throw new Error(`Ungültige Spalte in ${table}`);
  const list = cols.join(", ");
  for (let i = 0; i < rows.length; i += 1000) {
    await sql.query(`insert into ${table} (${list}) select ${list} from jsonb_populate_recordset(null::${table}, $1::jsonb)`, [JSON.stringify(rows.slice(i, i + 1000))]);
  }
}

/** Dateiname für eine Sicherung zum Zeitpunkt `d`. */
export const backupName = (d = new Date()) => `moqli-${d.toISOString().replace(/[:]/g, "-").replace(/\.\d+Z$/, "Z")}.moqli-backup`;

export interface BackupInfo { name: string; bytes: number; createdAt: string }

export async function listBackups(dir: string): Promise<BackupInfo[]> {
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).filter((n) => n.endsWith(".moqli-backup")).sort().reverse();
  return Promise.all(names.map(async (name) => {
    const s = await stat(join(dir, name));
    return { name, bytes: s.size, createdAt: s.mtime.toISOString() };
  }));
}

/** Sichert in `dir` und behält die neuesten `keep` Sicherungen. */
export async function rotateBackup(db: Database, blobs: BlobStore, dir: string, keep: number): Promise<BackupSummary> {
  await mkdir(dir, { recursive: true });
  const summary = await createBackup(db, blobs, join(dir, backupName()));
  const all = await listBackups(dir);
  for (const old of all.slice(Math.max(keep, 1))) {
    await unlink(join(dir, old.name));
    await unlink(join(dir, `${old.name}.check.json`)).catch(() => {});
  }
  return summary;
}

/** Nächster Zeitpunkt für „HH:MM“ (Ortszeit des Servers). */
export function nextRun(at: string, now = new Date()): Date {
  const m = /^(\d{1,2}):(\d{2})$/.exec(at);
  if (!m) throw new Error(`MOQLI_BACKUP_AT: „${at}“ ist keine Uhrzeit (HH:MM)`);
  const d = new Date(now);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d;
}
