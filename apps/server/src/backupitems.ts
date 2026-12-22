/**
 * Arbeiten mit einzelnen Sicherungen: Inhalt ansehen, einzelne Dateien oder Projekte zurückholen und die
 * Sicherung probeweise vollständig wiederherstellen (Wiederherstellungstest).
 *
 * Einzelne Wiederherstellung: Gelöschte Dateien und Projekte kommen mit ihrer alten ID zurück (Links bleiben
 * gültig), noch vorhandene als Kopie mit neuer ID. Mit zurück kommen Versionen, ungesicherte Änderungen,
 * Kommentare, Anmerkungen, Barrierefreiheits-Angaben und Entwicklungsstatus; Verweise auf Personen, die es
 * nicht mehr gibt, werden geleert.
 */
import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { httpError } from "./access.ts";
import { readTarEntries, restoreBackup, type Manifest } from "./backup.ts";
import type { BlobStore } from "./blobs.ts";
import { openDatabase, type Database, type Sql } from "./db.ts";

type Row = Record<string, unknown>;
const dec = new TextDecoder();

export interface BackupContents {
  manifest: Manifest;
  orgs: { id: string; name: string }[];
  projects: { id: string; orgId: string; name: string }[];
  files: { id: string; projectId: string; name: string; version: number; updatedAt: string }[];
}

const tableOf = (name: string) => /^db\/([a-z][a-z0-9_]*)\.\d+\.json\.gz$/.exec(name)?.[1];

/** Organisationen, Projekte und Dateien einer Sicherung (liest nur diese Tabellen, Objekte werden übersprungen) */
export async function inspectBackup(file: string): Promise<BackupContents> {
  let manifest: Manifest | undefined;
  const out: Omit<BackupContents, "manifest"> = { orgs: [], projects: [], files: [] };
  await readTarEntries(file, async (name, data) => {
    if (name === "moqli-backup.json") { manifest = JSON.parse(dec.decode(data)) as Manifest; return; }
    const rows = JSON.parse(dec.decode(gunzipSync(data))) as Row[];
    const t = tableOf(name);
    if (t === "orgs") out.orgs.push(...rows.map((r) => ({ id: String(r["id"]), name: String(r["name"]) })));
    if (t === "projects") out.projects.push(...rows.map((r) => ({ id: String(r["id"]), orgId: String(r["org_id"]), name: String(r["name"]) })));
    if (t === "files") out.files.push(...rows.map((r) => ({ id: String(r["id"]), projectId: String(r["project_id"]), name: String(r["name"]), version: Number(r["version"] ?? 1), updatedAt: String(r["updated_at"]) })));
  }, (name) => name === "moqli-backup.json" || ["orgs", "projects", "files"].includes(tableOf(name) ?? ""));
  if (!manifest) throw httpError(400, "Keine Moqli-Sicherung");
  return { manifest, ...out };
}

/** Tabellen, die zu einer Datei gehören: neue Zeilen-ID (uuid), wegfallende Seriennummer, Verweis auf sich selbst */
const FILE_TABLES: Record<string, { id?: true; drop?: string; self?: string }> = {
  file_versions: {}, live_docs: {}, live_updates: { drop: "seq" }, comments: { id: true, self: "thread_id" },
  a11y_annotations: {}, annotations: { id: true }, dev_items: {},
};
const USER_COLUMNS = ["created_by", "author_id", "resolved_by", "updated_by", "user_id", "last_user", "decided_by", "published_by"];

export interface RestoreItemsInput {
  /** einzelne Dateien … */
  fileIds?: string[] | undefined;
  /** … oder ein ganzes Projekt */
  projectId?: string | undefined;
  /** Ziel für Dateien (Standard: ihr bisheriges Projekt, falls es noch existiert) */
  targetProjectId?: string | undefined;
}

export interface RestoreItemsResult {
  project?: { id: string; name: string; recreated: boolean } | undefined;
  files: { id: string; sourceId: string; name: string; copy: boolean }[];
  rows: Record<string, number>;
  blobs: number;
}

export async function restoreItems(db: Database, blobs: BlobStore, file: string, input: RestoreItemsInput, createdAt: string): Promise<RestoreItemsResult> {
  if (!input.fileIds?.length && !input.projectId) throw httpError(400, "Dateien oder ein Projekt angeben");
  const wanted = new Set(input.fileIds ?? []);
  let project: Row | undefined;
  const grants: Row[] = [];
  const files: Row[] = [];
  const rows: Record<string, Row[]> = {};
  /** alte → neue Datei-ID; erst bekannt, wenn die Dateien gelesen sind */
  const idMap = new Map<string, string>();
  const written: string[] = [];
  const day = createdAt.slice(0, 10);
  let blobCount = 0;
  let decided = false;
  let target: { projectId: string; recreate: boolean; projectCopyId?: string } | undefined;

  const decide = async () => {
    decided = true;
    if (input.projectId) {
      if (!project) throw httpError(404, "Projekt ist in dieser Sicherung nicht enthalten");
      const org = await db.one("select 1 from orgs where id = $1", [project["org_id"]]);
      if (!org) throw httpError(409, "Die Organisation des Projekts gibt es nicht mehr");
      const exists = await db.one("select 1 from projects where id = $1", [project["id"]]);
      target = exists ? { projectId: randomUUID(), recreate: true, projectCopyId: String(project["id"]) } : { projectId: String(project["id"]), recreate: true };
    } else {
      const missing = [...wanted].filter((id) => !files.some((f) => f["id"] === id));
      if (missing.length) throw httpError(404, `Nicht in dieser Sicherung: ${missing.join(", ")}`);
      const pid = input.targetProjectId ?? String(files[0]!["project_id"]);
      if (!input.targetProjectId && files.some((f) => f["project_id"] !== pid)) throw httpError(400, "Die Dateien liegen in verschiedenen Projekten – bitte ein Zielprojekt wählen");
      if (!(await db.one("select 1 from projects where id = $1", [pid]))) throw httpError(409, "Das Projekt der Datei gibt es nicht mehr – bitte ein Zielprojekt wählen oder das ganze Projekt wiederherstellen");
      target = { projectId: pid, recreate: false };
    }
    const ids = files.map((f) => String(f["id"]));
    const existing = new Set((await db.query<{ id: string }>("select id from files where id = any($1::uuid[])", [ids])).map((r) => r.id));
    for (const id of ids) idMap.set(id, existing.has(id) || target.projectCopyId ? randomUUID() : id);
  };

  try {
    await readTarEntries(file, async (name, data) => {
      if (name.startsWith("blobs/")) {
        if (!decided) await decide();
        const key = name.slice(6);
        const m = /^files\/([0-9a-f-]{36})\/(.+)$/.exec(key);
        const to = m && idMap.get(m[1]!);
        if (!to) return;
        const fileKey = `files/${to}/`;
        if (!written.includes(fileKey)) written.push(fileKey);
        await blobs.put(`${fileKey}${m[2]}`, data);
        blobCount++;
        return;
      }
      const t = tableOf(name);
      if (!t) return;
      const list = JSON.parse(dec.decode(gunzipSync(data))) as Row[];
      if (t === "projects" && input.projectId) project = list.find((r) => r["id"] === input.projectId) ?? project;
      else if (t === "project_grants" && input.projectId) grants.push(...list.filter((r) => r["project_id"] === input.projectId));
      else if (t === "files") files.push(...list.filter((r) => (input.projectId ? r["project_id"] === input.projectId : wanted.has(String(r["id"])))));
      else if (FILE_TABLES[t]) {
        const ids = new Set(files.map((f) => f["id"]));
        (rows[t] ??= []).push(...list.filter((r) => ids.has(r["file_id"])));
      }
    }, (name) => {
      if (name.startsWith("blobs/")) return /^blobs\/files\//.test(name);
      const t = tableOf(name);
      return !!t && (["projects", "project_grants", "files"].includes(t) || !!FILE_TABLES[t]);
    });
    if (!decided) await decide();

    const result = await db.tx(async (sql) => {
      const userIds = new Set<string>();
      for (const r of [project, ...files, ...Object.values(rows).flat()]) for (const c of USER_COLUMNS) if (r && typeof r[c] === "string") userIds.add(r[c] as string);
      const users = new Set((await sql.query<{ id: string }>("select id from users where id = any($1::uuid[])", [[...userIds]])).map((r) => r.id));
      const clean = (r: Row) => { for (const c of USER_COLUMNS) if (c in r && r[c] && !users.has(r[c] as string)) r[c] = null; return r; };

      let proj: RestoreItemsResult["project"];
      if (input.projectId && project && target) {
        const name = target.projectCopyId ? `${String(project["name"])} (Sicherung ${day})` : String(project["name"]);
        await insert(sql, "projects", [clean({ ...project, id: target.projectId, name })]);
        const subjects = await existingSubjects(sql, grants);
        await insert(sql, "project_grants", grants.filter((g) => subjects.has(`${g["subject_type"]}:${g["subject_id"]}`)).map((g) => ({ ...g, project_id: target!.projectId })));
        proj = { id: target.projectId, name, recreated: !target.projectCopyId };
      }
      const count: Record<string, number> = {};
      const out: RestoreItemsResult["files"] = [];
      for (const f of files) {
        const id = idMap.get(String(f["id"]))!;
        const copy = id !== f["id"];
        const name = copy && !target!.projectCopyId ? `${String(f["name"])} (Sicherung ${day})` : String(f["name"]);
        await insert(sql, "files", [clean({ ...f, id, project_id: target!.projectId, name })]);
        out.push({ id, sourceId: String(f["id"]), name, copy });
      }
      for (const [t, cfg] of Object.entries(FILE_TABLES)) {
        const list = rows[t] ?? [];
        const rowIds = new Map<unknown, string>();
        if (cfg.id) for (const r of list) rowIds.set(r["id"], randomUUID());
        const mapped = list.map((r) => {
          const copy = clean({ ...r, file_id: idMap.get(String(r["file_id"])) });
          if (cfg.id) copy["id"] = rowIds.get(r["id"]);
          if (cfg.self && r[cfg.self]) copy[cfg.self] = rowIds.get(r[cfg.self]) ?? null;
          if (cfg.drop) delete copy[cfg.drop];
          return copy;
        });
        await insert(sql, t, mapped);
        count[t] = mapped.length;
      }
      return { project: proj, files: out, rows: count };
    });
    return { ...result, blobs: blobCount };
  } catch (e) {
    for (const prefix of written) await blobs.removePrefix(prefix).catch(() => {});
    throw e;
  }
}

async function existingSubjects(sql: Sql, grants: Row[]) {
  const users = grants.filter((g) => g["subject_type"] === "user").map((g) => g["subject_id"]);
  const teams = grants.filter((g) => g["subject_type"] === "team").map((g) => g["subject_id"]);
  const u = await sql.query<{ id: string }>("select id from users where id = any($1::uuid[])", [users]);
  const t = await sql.query<{ id: string }>("select id from teams where id = any($1::uuid[])", [teams]);
  return new Set([...u.map((r) => `user:${r.id}`), ...t.map((r) => `team:${r.id}`)]);
}

async function insert(sql: Sql, table: string, rows: Row[]) {
  if (!rows.length) return;
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  if (!cols.every((c) => /^[a-z][a-z0-9_]*$/.test(c))) throw new Error(`Ungültige Spalte in ${table}`);
  const list = cols.join(", ");
  for (let i = 0; i < rows.length; i += 1000) {
    await sql.query(`insert into ${table} (${list}) select ${list} from jsonb_populate_recordset(null::${table}, $1::jsonb)`, [JSON.stringify(rows.slice(i, i + 1000))]);
  }
}

/** Objektspeicher für den Test: merkt sich nur Schlüssel und Größen */
class CountingBlobStore implements BlobStore {
  readonly kind = "fs";
  readonly keys = new Map<string, number>();
  async put(key: string, bytes: Uint8Array) { this.keys.set(key, bytes.length); }
  async get() { return undefined; }
  async removePrefix() { /* nichts */ }
  async *list(): AsyncIterable<string> { /* leer */ }
  async *sizes(): AsyncIterable<{ key: string; size: number }> { /* leer */ }
}

export interface BackupCheck {
  ok: boolean;
  at: string;
  durationMs: number;
  error?: string;
  tables?: Record<string, number>;
  blobs?: number;
  files?: number;
  /** Dateien ohne lesbaren Inhalt in der Sicherung */
  incomplete?: string[];
}

/**
 * Wiederherstellungstest: spielt die Sicherung in eine leere, flüchtige Datenbank ein (gleiche Prüfungen wie
 * beim echten Einspielen: Kennung, Schema, Prüfsummen, Zeilen- und Objektzahlen) und prüft, dass jede Datei
 * ihren Inhalt hat. Objekte werden dabei nur gezählt, nicht geschrieben.
 */
export async function verifyBackup(file: string): Promise<BackupCheck> {
  const t0 = Date.now();
  const at = new Date().toISOString();
  let db: Database | undefined;
  try {
    db = await openDatabase("memory");
    const blobs = new CountingBlobStore();
    const end = await restoreBackup(db, blobs, file);
    const files = await db.query<{ id: string; name: string }>("select id, name from files");
    // Inhalt: Browser-Dokument (v1), Manifest (Ablage v2) oder die Quelldatei
    const incomplete = files.filter((f) => ![`document.client.json.gz`, `manifest.json.gz`, `source.fig`].some((k) => blobs.keys.has(`files/${f.id}/${k}`))).map((f) => f.name);
    return { ok: !incomplete.length, at, durationMs: Date.now() - t0, tables: end.tables, blobs: end.blobs, files: files.length, ...(incomplete.length ? { incomplete, error: `${incomplete.length} Dateien ohne Inhalt` } : {}) };
  } catch (e) {
    return { ok: false, at, durationMs: Date.now() - t0, error: (e as Error).message };
  } finally {
    await db?.close();
  }
}
