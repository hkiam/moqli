/**
 * Papierkorb und Löschschutz für Projekte und Dateien.
 *
 * - Löschen ist weich (`deleted_at`): Gelöschtes gilt für alle Zugriffe als nicht vorhanden (Access filtert),
 *   bleibt aber wiederherstellbar, bis die Frist der Organisation (`trashDays`, Standard 30) abläuft. Danach
 *   löscht die stündliche Wartung endgültig.
 * - Ein gelöschtes Projekt nimmt seine Dateien mit, ohne sie einzeln zu markieren: Wiederherstellen des Projekts
 *   bringt alle zurück, die nicht schon vorher einzeln im Papierkorb lagen.
 * - Geschützte Projekte und Dateien lassen sich nicht löschen und (Dateien) nicht aus dem Projekt verschieben.
 *   Veröffentlichte Bibliotheken, die andere Dateien verwenden, nur mit ausdrücklicher Bestätigung.
 * - Endgültig löschen: Wer die Datei angelegt hat oder das Projekt verwaltet; Projekte nur mit Verwaltungsrecht.
 */
import { httpError, roleAllows, type Access, type Principal, type Role } from "./access.ts";
import type { Sql } from "./db.ts";
import type { DocumentService } from "./documents.ts";
import type { EventHub } from "./events.ts";
import type { AuditEntry } from "./services.ts";
import type { FileStore } from "./storage.ts";

export const DEFAULT_TRASH_DAYS = 30;

export interface TrashedFile {
  id: string; name: string; projectId: string; projectName: string;
  deletedAt: string; deletedBy: { id: string; name: string } | null; createdBy: string | null;
  purgeAt: string; canPurge: boolean;
}
export interface TrashedProject {
  id: string; name: string; files: number; deletedAt: string; deletedBy: { id: string; name: string } | null; purgeAt: string;
}

interface Deps { sql: Sql; files: FileStore; docs: DocumentService; hub: EventHub; access: Access; audit(p: Principal, e: AuditEntry): Promise<void> }

const iso = (d: Date) => new Date(d).toISOString();

export class Trash {
  constructor(private readonly d: Deps) {}

  /** Frist der Organisation in Tagen */
  async days(orgId: string): Promise<number> {
    const r = await this.d.sql.one<{ days: number | null }>("select (policy->>'trashDays')::int as days from orgs where id = $1", [orgId]);
    return r?.days ?? DEFAULT_TRASH_DAYS;
  }

  private close(fileId: string) { this.d.hub.disconnect(fileId); this.d.docs.evict(fileId); }

  /** Nutzer einer veröffentlichten Bibliothek (andere, nicht gelöschte Dateien) */
  private async libraryUsers(fileId: string): Promise<{ files: number; projects: number }> {
    const r = await this.d.sql.one<{ files: number; projects: number }>(
      `select count(*)::int as files, count(distinct f.project_id)::int as projects from file_libraries fl
       join files f on f.id = fl.file_id and f.deleted_at is null join projects p on p.id = f.project_id and p.deleted_at is null
       where fl.library_id = $1 and fl.file_id <> $1 and exists (select 1 from libraries l where l.file_id = $1)`, [fileId]);
    return r ?? { files: 0, projects: 0 };
  }

  // ---------- Dateien ----------

  async trashFile(p: Principal, fileId: string, opts: { inUse?: boolean } = {}) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "write");
    const f = await this.d.sql.one<{ name: string; protected: boolean }>("select name, protected from files where id = $1", [fileId]);
    if (!f) throw httpError(404, "Datei nicht gefunden");
    if (f.protected) throw httpError(409, `„${f.name}“ ist geschützt und lässt sich nicht löschen. Den Schutz kann aufheben, wer das Projekt verwaltet.`);
    const use = await this.libraryUsers(fileId);
    if (use.files && !opts.inUse) {
      throw Object.assign(httpError(409, `„${f.name}“ ist eine veröffentlichte Bibliothek und wird von ${use.files} Datei(en) in ${use.projects} Projekt(en) verwendet. Diese behalten ihre Kopien, bekommen aber keine Updates mehr.`), { code: "library-in-use", usage: use });
    }
    await this.d.sql.query("update files set deleted_at = now(), deleted_by = $2 where id = $1", [fileId, p.user?.id ?? null]);
    this.close(fileId);
    const days = await this.days(orgId);
    await this.d.audit(p, { orgId, action: "file.trashed", targetType: "file", targetId: fileId, data: { name: f.name, ...(use.files ? { libraryUsers: use.files } : {}) } });
    return { id: fileId, name: f.name, trashed: true, purgeAt: new Date(Date.now() + days * 86_400_000).toISOString() };
  }

  /** Rolle an einer Datei im Papierkorb (das Projekt darf nicht gelöscht sein) */
  private async trashedFile(p: Principal, fileId: string) {
    const f = await this.d.sql.one<{ name: string; project_id: string; created_by: string | null; deleted_by: string | null; deleted_at: Date | null; project_deleted: Date | null }>(
      "select f.name, f.project_id, f.created_by, f.deleted_by, f.deleted_at, p.deleted_at as project_deleted from files f join projects p on p.id = f.project_id where f.id = $1", [fileId]);
    const r = f && f.deleted_at ? await this.d.access.fileRole(p, fileId, { includeDeleted: true }) : undefined;
    if (!f || !r || !roleAllows(r.role, "read")) throw httpError(404, "Datei nicht im Papierkorb");
    if (f.project_deleted) throw httpError(409, "Das Projekt liegt im Papierkorb – bitte das Projekt wiederherstellen.");
    return { ...f, role: r.role, orgId: r.orgId };
  }

  async restoreFile(p: Principal, fileId: string) {
    const f = await this.trashedFile(p, fileId);
    this.d.access.check(p, f.role, "write");
    await this.d.sql.query("update files set deleted_at = null, deleted_by = null where id = $1", [fileId]);
    await this.d.audit(p, { orgId: f.orgId, action: "file.restored", targetType: "file", targetId: fileId, data: { name: f.name } });
    return { id: fileId, name: f.name, projectId: f.project_id };
  }

  async purgeFile(p: Principal, fileId: string) {
    const f = await this.trashedFile(p, fileId);
    const own = !!p.user && f.created_by === p.user.id;
    if (!own) this.d.access.check(p, f.role, "manage");
    else this.d.access.check(p, f.role, "write");
    await this.removeFile(fileId);
    await this.d.audit(p, { orgId: f.orgId, action: "file.purged", targetType: "file", targetId: fileId, data: { name: f.name } });
  }

  private async removeFile(fileId: string) { this.close(fileId); await this.d.files.remove(fileId); }

  // ---------- Projekte ----------

  private async project(id: string) {
    const r = await this.d.sql.one<{ org_id: string; name: string; protected: boolean; deleted_at: Date | null }>("select org_id, name, protected, deleted_at from projects where id = $1", [id]);
    if (!r) throw httpError(404, "Projekt nicht gefunden");
    return r;
  }

  async trashProject(p: Principal, projectId: string, opts: { confirmName?: string | undefined; inUse?: boolean } = {}) {
    await this.d.access.requireProject(p, projectId, "manage");
    const pr = await this.project(projectId);
    if (pr.protected) throw httpError(409, `Das Projekt „${pr.name}“ ist geschützt und lässt sich nicht löschen.`);
    if (opts.confirmName !== undefined && opts.confirmName !== pr.name) throw httpError(400, `Der Name passt nicht zum Projekt „${pr.name}“.`);
    const files = await this.d.sql.query<{ id: string; name: string; protected: boolean }>("select id, name, protected from files where project_id = $1 and deleted_at is null", [projectId]);
    const prot = files.filter((f) => f.protected);
    if (prot.length) throw httpError(409, `Das Projekt enthält geschützte Dateien: ${prot.map((f) => `„${f.name}“`).join(", ")}.`);
    // Bibliotheken, die von Dateien außerhalb des Projekts verwendet werden
    const used = await this.d.sql.query<{ name: string; users: number }>(
      `select f.name, count(*)::int as users from files f join libraries l on l.file_id = f.id join file_libraries fl on fl.library_id = f.id
       join files u on u.id = fl.file_id and u.deleted_at is null and u.project_id <> $1 join projects up on up.id = u.project_id and up.deleted_at is null
       where f.project_id = $1 and f.deleted_at is null group by f.name`, [projectId]);
    if (used.length && !opts.inUse) {
      throw Object.assign(httpError(409, `Das Projekt enthält Bibliotheken, die anderswo verwendet werden: ${used.map((u) => `„${u.name}“ (${u.users} Datei(en))`).join(", ")}.`), { code: "library-in-use" });
    }
    await this.d.sql.query("update projects set deleted_at = now(), deleted_by = $2 where id = $1", [projectId, p.user?.id ?? null]);
    for (const f of files) this.close(f.id);
    await this.d.audit(p, { orgId: pr.org_id, action: "project.trashed", targetType: "project", targetId: projectId, data: { name: pr.name, files: files.length } });
    const days = await this.days(pr.org_id);
    return { id: projectId, name: pr.name, trashed: true, files: files.length, purgeAt: new Date(Date.now() + days * 86_400_000).toISOString() };
  }

  private async requireTrashedProject(p: Principal, projectId: string) {
    const pr = await this.project(projectId);
    const role = (await this.d.access.projectRoles(p.user, [projectId], { includeDeleted: true })).get(projectId);
    if (!pr.deleted_at || !roleAllows(role, "read")) throw httpError(404, "Projekt nicht im Papierkorb");
    this.d.access.check(p, role, "manage");
    return pr;
  }

  async restoreProject(p: Principal, projectId: string) {
    const pr = await this.requireTrashedProject(p, projectId);
    await this.d.sql.query("update projects set deleted_at = null, deleted_by = null where id = $1", [projectId]);
    await this.d.audit(p, { orgId: pr.org_id, action: "project.restored", targetType: "project", targetId: projectId, data: { name: pr.name } });
    return { id: projectId, name: pr.name };
  }

  async purgeProject(p: Principal, projectId: string) {
    const pr = await this.requireTrashedProject(p, projectId);
    const n = await this.removeProject(projectId);
    await this.d.audit(p, { orgId: pr.org_id, action: "project.purged", targetType: "project", targetId: projectId, data: { name: pr.name, files: n } });
  }

  private async removeProject(projectId: string) {
    const ids = (await this.d.sql.query<{ id: string }>("select id from files where project_id = $1", [projectId])).map((r) => r.id);
    for (const id of ids) await this.removeFile(id);
    await this.d.sql.query("delete from projects where id = $1", [projectId]);
    return ids.length;
  }

  // ---------- Schutz ----------

  async protectFile(p: Principal, fileId: string, on: boolean) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "manage");
    await this.d.sql.query("update files set protected = $2 where id = $1", [fileId, on]);
    await this.d.audit(p, { orgId, action: on ? "file.protected" : "file.unprotected", targetType: "file", targetId: fileId });
  }

  async protectProject(p: Principal, projectId: string, on: boolean) {
    await this.d.access.requireProject(p, projectId, "manage");
    const pr = await this.project(projectId);
    await this.d.sql.query("update projects set protected = $2 where id = $1", [projectId, on]);
    await this.d.audit(p, { orgId: pr.org_id, action: on ? "project.protected" : "project.unprotected", targetType: "project", targetId: projectId });
  }

  // ---------- Übersicht ----------

  /**
   * Papierkorb einer Organisation, soweit sichtbar: Dateien, die man selbst gelöscht oder angelegt hat oder deren
   * Projekt man verwaltet; Projekte, die man verwaltet.
   */
  async list(p: Principal, orgId: string): Promise<{ days: number; files: TrashedFile[]; projects: TrashedProject[] }> {
    await this.d.access.requireOrg(p, orgId, "member");
    const days = await this.days(orgId);
    const purge = (d: Date) => new Date(new Date(d).getTime() + days * 86_400_000).toISOString();
    const projects = await this.d.sql.query<{ id: string; name: string; deleted_at: Date; deleted_by: string | null; by_name: string | null; files: number }>(
      `select p.id, p.name, p.deleted_at, p.deleted_by, u.name as by_name, (select count(*)::int from files f where f.project_id = p.id and f.deleted_at is null) as files
       from projects p left join users u on u.id = p.deleted_by where p.org_id = $1 and p.deleted_at is not null order by p.deleted_at desc`, [orgId]);
    const files = await this.d.sql.query<{ id: string; name: string; project_id: string; project_name: string; deleted_at: Date; deleted_by: string | null; by_name: string | null; created_by: string | null }>(
      `select f.id, f.name, f.project_id, p.name as project_name, f.deleted_at, f.deleted_by, u.name as by_name, f.created_by
       from files f join projects p on p.id = f.project_id and p.deleted_at is null left join users u on u.id = f.deleted_by
       where p.org_id = $1 and f.deleted_at is not null order by f.deleted_at desc`, [orgId]);
    const ids = [...new Set([...projects.map((r) => r.id), ...files.map((f) => f.project_id)])];
    const roles: Map<string, Role> = await this.d.access.projectRoles(p.user, ids, { includeDeleted: true });
    const me = p.user?.id;
    const manages = (pid: string) => roleAllows(roles.get(pid), "manage");
    return {
      days,
      projects: projects.filter((r) => manages(r.id)).map((r) => ({ id: r.id, name: r.name, files: r.files, deletedAt: iso(r.deleted_at), deletedBy: r.deleted_by ? { id: r.deleted_by, name: r.by_name ?? "" } : null, purgeAt: purge(r.deleted_at) })),
      files: files.filter((f) => manages(f.project_id) || (me && (f.deleted_by === me || f.created_by === me))).map((f) => ({
        id: f.id, name: f.name, projectId: f.project_id, projectName: f.project_name, deletedAt: iso(f.deleted_at),
        deletedBy: f.deleted_by ? { id: f.deleted_by, name: f.by_name ?? "" } : null, createdBy: f.created_by,
        purgeAt: purge(f.deleted_at), canPurge: manages(f.project_id) || (!!me && f.created_by === me),
      })),
    };
  }

  /** Wartung: Abgelaufenes endgültig löschen (je Organisation nach ihrer Frist) */
  async purgeExpired(): Promise<{ files: number; projects: number }> {
    const files = await this.d.sql.query<{ id: string; name: string; org_id: string }>(
      `select f.id, f.name, p.org_id from files f join projects p on p.id = f.project_id join orgs o on o.id = p.org_id
       where f.deleted_at is not null and f.deleted_at < now() - make_interval(days => coalesce((o.policy->>'trashDays')::int, $1))`, [DEFAULT_TRASH_DAYS]);
    for (const f of files) {
      await this.removeFile(f.id);
      await this.d.audit({ user: undefined, via: "system" }, { orgId: f.org_id, action: "file.purged", targetType: "file", targetId: f.id, data: { name: f.name, expired: true } });
    }
    const projects = await this.d.sql.query<{ id: string; name: string; org_id: string }>(
      `select p.id, p.name, p.org_id from projects p join orgs o on o.id = p.org_id
       where p.deleted_at is not null and p.deleted_at < now() - make_interval(days => coalesce((o.policy->>'trashDays')::int, $1))`, [DEFAULT_TRASH_DAYS]);
    for (const pr of projects) {
      const n = await this.removeProject(pr.id);
      await this.d.audit({ user: undefined, via: "system" }, { orgId: pr.org_id, action: "project.purged", targetType: "project", targetId: pr.id, data: { name: pr.name, files: n, expired: true } });
    }
    return { files: files.length, projects: projects.length };
  }
}
