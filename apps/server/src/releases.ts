/**
 * Projekt-Releases: ein benannter Stand über mehrere Dateien („Baukasten 2026.4 = Fundament v3, Bausteine v5 …“)
 * als Bezugspunkt für Entwicklung und Abnahme. Je Datei werden gespeicherte Version und – bei Bibliotheken –
 * veröffentlichte Version festgehalten; optional werden ungespeicherte Live-Stände vorher als Version gesichert.
 * Ein Git-Tag kann zugeordnet und mit `createTag` gleich im verbundenen Repository angelegt werden.
 */
import { randomUUID } from "node:crypto";
import { httpError, type Access, type Principal } from "./access.ts";
import type { Sql } from "./db.ts";
import type { LiveDocs } from "./livedoc.ts";
import type { Roundtrip } from "./roundtrip.ts";

export interface ReleaseFile { fileId: string; name: string; version: number; library: number | null }
export interface Release {
  id: string; projectId: string; name: string; description: string | null; gitTag: string | null;
  files: ReleaseFile[]; createdBy: { id: string; name: string } | null; createdAt: string;
}
/** Release mit dem Stand seither (für Abnahme und Übergabe) */
export interface ReleaseStatus extends Release {
  current: { fileId: string; name: string; version: number | null; library: number | null; deleted: boolean; changed: boolean }[];
}

export interface ReleasesDeps {
  sql: Sql; access: Access; live: LiveDocs; roundtrip: Roundtrip;
  audit(p: Principal, e: { action: string; targetType: string; targetId: string; data?: Record<string, unknown> }): Promise<void>;
  /** Tag im verbundenen Repository anlegen */
  tag(p: Principal, projectId: string, tag: string, message: string): Promise<{ tag: string; url: string; sha: string | null }>;
}

interface Row { id: string; project_id: string; name: string; description: string | null; git_tag: string | null; files: ReleaseFile[]; created_by: string | null; creator: string | null; created_at: Date }

export class Releases {
  constructor(private readonly d: ReleasesDeps) {}

  private toRelease(r: Row): Release {
    return { id: r.id, projectId: r.project_id, name: r.name, description: r.description, gitTag: r.git_tag, files: r.files,
      createdBy: r.created_by ? { id: r.created_by, name: r.creator ?? "" } : null, createdAt: new Date(r.created_at).toISOString() };
  }

  private async rows(where: string, args: unknown[]) {
    return this.d.sql.query<Row>(`select r.*, u.name as creator from project_releases r left join users u on u.id = r.created_by where ${where} order by r.created_at desc`, args);
  }

  async list(p: Principal, projectId: string): Promise<Release[]> {
    await this.d.access.requireProject(p, projectId, "read");
    return (await this.rows("r.project_id = $1", [projectId])).map((r) => this.toRelease(r));
  }

  /** Release mit dem heutigen Stand jeder Datei */
  async get(p: Principal, id: string): Promise<ReleaseStatus> {
    const r = (await this.rows("r.id = $1", [id]))[0];
    if (!r) throw httpError(404, "Release nicht gefunden");
    await this.d.access.requireProject(p, r.project_id, "read");
    const rel = this.toRelease(r);
    const now = await this.d.sql.query<{ id: string; name: string; version: number; deleted_at: Date | null; lib: number | null }>(
      "select f.id, f.name, f.version, f.deleted_at, l.version as lib from files f left join libraries l on l.file_id = f.id where f.id = any($1::uuid[])", [rel.files.map((f) => f.fileId)]);
    const byId = new Map(now.map((x) => [x.id, x]));
    return { ...rel, current: rel.files.map((f) => {
      const x = byId.get(f.fileId);
      return { fileId: f.fileId, name: x?.name ?? f.name, version: x?.version ?? null, library: x?.lib ?? null, deleted: !x || !!x.deleted_at,
        changed: !x || !!x.deleted_at || x.version !== f.version || (x.lib ?? null) !== f.library };
    }) };
  }

  /**
   * Release anlegen: alle (oder die gewählten) Dateien des Projekts mit ihrer Version. `saveLive` sichert
   * ungespeicherte Live-Stände vorher als Version (Bezeichnung = Release-Name), sonst gilt die letzte Version.
   */
  async create(p: Principal, projectId: string, b: { name: string; description?: string | undefined; gitTag?: string | undefined; fileIds?: string[] | undefined; saveLive?: boolean | undefined; createTag?: boolean | undefined }): Promise<Release & { tag?: { tag: string; url: string; sha: string | null }; tagError?: string }> {
    await this.d.access.requireProject(p, projectId, "write");
    const name = b.name.trim();
    if (await this.d.sql.one("select 1 from project_releases where project_id = $1 and lower(name) = lower($2)", [projectId, name])) throw httpError(409, `Ein Release „${name}“ gibt es schon.`);
    let files = await this.d.sql.query<{ id: string; name: string }>("select id, name from files where project_id = $1 and deleted_at is null order by name", [projectId]);
    if (b.fileIds) {
      const want = new Set(b.fileIds);
      files = files.filter((f) => want.has(f.id));
      if (files.length !== want.size) throw httpError(400, "Nicht alle Dateien gehören zu diesem Projekt.");
    }
    if (!files.length) throw httpError(400, "Das Projekt hat keine Dateien.");
    if (b.createTag && !b.gitTag?.trim()) throw httpError(400, "Zum Anlegen eines Tags bitte einen Git-Tag angeben.");
    if (b.saveLive) {
      for (const f of files) {
        if (!(await this.d.live.dirty(f.id))) continue;
        await this.d.live.commitIfChanged(p, f.id, (doc) => this.d.roundtrip.saveDocumentVersion(p, f.id, doc, name));
      }
    }
    const rows = await this.d.sql.query<{ id: string; name: string; version: number; lib: number | null }>(
      "select f.id, f.name, f.version, l.version as lib from files f left join libraries l on l.file_id = f.id where f.id = any($1::uuid[]) order by f.name", [files.map((f) => f.id)]);
    const list: ReleaseFile[] = rows.map((x) => ({ fileId: x.id, name: x.name, version: x.version, library: x.lib }));
    const id = randomUUID();
    await this.d.sql.query("insert into project_releases (id, project_id, name, description, git_tag, files, created_by) values ($1, $2, $3, $4, $5, $6, $7)",
      [id, projectId, name, b.description?.trim() || null, b.gitTag?.trim() || null, JSON.stringify(list), p.user?.id ?? null]);
    await this.d.audit(p, { action: "project.release_created", targetType: "project", targetId: projectId, data: { release: id, name, files: list.length } });
    const rel = this.toRelease((await this.rows("r.id = $1", [id]))[0]!);
    if (!b.createTag) return rel;
    // Tag im Repository; scheitert es, bleibt das Release bestehen (Tag später erneut anlegen)
    const message = `${name}${b.description?.trim() ? `\n\n${b.description.trim()}` : ""}\n\n${list.map((f) => `${f.name} v${f.version}${f.library ? ` (Bibliothek v${f.library})` : ""}`).join("\n")}`;
    try { return { ...rel, tag: await this.d.tag(p, projectId, b.gitTag!.trim(), message) }; }
    catch (e) { return { ...rel, tagError: (e as Error).message }; }
  }

  async update(p: Principal, id: string, b: { description?: string | null | undefined; gitTag?: string | null | undefined }) {
    const r = (await this.rows("r.id = $1", [id]))[0];
    if (!r) throw httpError(404, "Release nicht gefunden");
    await this.d.access.requireProject(p, r.project_id, "write");
    await this.d.sql.query("update project_releases set description = case when $2 then $3 else description end, git_tag = case when $4 then $5 else git_tag end where id = $1",
      [id, b.description !== undefined, b.description?.trim() || null, b.gitTag !== undefined, b.gitTag?.trim() || null]);
    return this.toRelease((await this.rows("r.id = $1", [id]))[0]!);
  }

  /** Tag des Releases im Repository anlegen (nachträglich oder erneut) */
  async createTag(p: Principal, id: string) {
    const r = (await this.rows("r.id = $1", [id]))[0];
    if (!r) throw httpError(404, "Release nicht gefunden");
    if (!r.git_tag) throw httpError(400, "Das Release hat keinen Git-Tag.");
    const message = `${r.name}${r.description ? `\n\n${r.description}` : ""}\n\n${r.files.map((f) => `${f.name} v${f.version}${f.library ? ` (Bibliothek v${f.library})` : ""}`).join("\n")}`;
    return this.d.tag(p, r.project_id, r.git_tag, message);
  }

  async remove(p: Principal, id: string) {
    const r = (await this.rows("r.id = $1", [id]))[0];
    if (!r) throw httpError(404, "Release nicht gefunden");
    await this.d.access.requireProject(p, r.project_id, "manage");
    await this.d.sql.query("delete from project_releases where id = $1", [id]);
    await this.d.audit(p, { action: "project.release_deleted", targetType: "project", targetId: r.project_id, data: { release: id, name: r.name } });
  }
}
