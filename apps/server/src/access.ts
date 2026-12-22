/**
 * Rechte: Rollen, wirksame Rolle je Projekt/Datei und die zentrale Prüfung.
 *
 * Modell (docs/04, 3.9):
 * - Organisation: owner | admin | member | guest. Owner/Admin dürfen alles in der Organisation.
 * - Projekt: Standardrolle für alle Mitglieder (nicht Gäste) plus Freigaben an Personen und Teams.
 * - Datei: erbt vom Projekt; Freigaben einzelner Dateien an Personen und Teams (auch Gäste) und Freigabelinks
 *   (viewer/commenter) geben zusätzlich Rechte an genau dieser Datei.
 * - Befristete Mitgliedschaften (meist Gäste) gelten nach `expires_at` nicht mehr.
 * - Zugriffstokens (MCP, REST) handeln im Namen der Person, eingeschränkt auf ihre Scopes.
 */
import type { Sql } from "./db.ts";

export type OrgRole = "owner" | "admin" | "member" | "guest";
export type Role = "viewer" | "commenter" | "developer" | "editor" | "admin" | "owner";
/** develop = Dev-Status und Code-Links setzen (Rolle Entwickeln, schreibend). */
export type Action = "read" | "comment" | "inspect" | "develop" | "write" | "manage";

export const ROLES: Role[] = ["viewer", "commenter", "developer", "editor", "admin", "owner"];
export const ORG_ROLES: OrgRole[] = ["owner", "admin", "member", "guest"];
const RANK: Record<Role, number> = { viewer: 1, commenter: 2, developer: 3, editor: 4, admin: 5, owner: 6 };
const NEEDS: Record<Action, Role> = { read: "viewer", comment: "commenter", inspect: "developer", develop: "developer", write: "editor", manage: "admin" };
/** Aktionen, die ein Token mit Scope "read" ausführen darf. */
const READ_ACTIONS = new Set<Action>(["read", "inspect"]);

export interface User { id: string; email: string; name: string; isAdmin: boolean; disabled: boolean }

export interface Principal {
  user: User | undefined;
  via: "session" | "token" | "anonymous" | "system";
  /** Nur bei Tokens: erlaubte Scopes ("read", "write"). */
  scopes?: string[];
  /** Freigabelink, über den diese Anfrage zusätzlich berechtigt ist. */
  share?: { fileId: string; role: "viewer" | "commenter" } | undefined;
  /** Sitzung muss erst 2FA einrichten (Richtlinie „2FA erzwingen“); nur Konto- und Anmelde-Endpunkte erlaubt */
  mfaSetup?: boolean;
  /** Organisation, deren IP-Sperre diese Anfrage nicht zulässt (nur Konto- und Anmelde-Endpunkte erlaubt) */
  ipBlocked?: string;
}

/** SQL-Bedingung für noch gültige Mitgliedschaften (Tabelle org_members ohne Alias) */
export const ACTIVE_MEMBER = "(expires_at is null or expires_at > now())";

export const ANONYMOUS: Principal = { user: undefined, via: "anonymous" };

export function httpError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

/** Rolle aus dem Projekt für eine Datei: bei „nur eingeladene Personen“ zählen nur Admins und Owner */
export const viaProject = (role: Role | undefined, restricted: boolean): Role | undefined =>
  !restricted || role === "admin" || role === "owner" ? role : undefined;

export const maxRole = (...roles: (Role | null | undefined)[]): Role | undefined =>
  roles.reduce<Role | undefined>((a, r) => (r && (!a || RANK[r] > RANK[a]) ? r : a), undefined);

export const roleAllows = (role: Role | undefined, action: Action) => !!role && RANK[role] >= RANK[NEEDS[action]];

/** Exportsperre: Betrachter und Kommentierende dürfen nur exportieren, wenn die Datei es erlaubt (ab Entwickeln immer) */
export const exportAllowed = (role: Role | undefined, viewerExport: boolean) => roleAllows(role, "inspect") || (viewerExport && roleAllows(role, "read"));

/** Eine Quelle der wirksamen Rolle (für „Warum hat X Zugriff?“) */
export interface AccessSource {
  via: "org" | "default" | "user" | "team" | "file-user" | "file-team" | "file-org";
  role: Role;
  label: string;
  /** zählt nicht, z. B. Projektrolle unter Admin bei eingeschränkter Datei */
  counted: boolean;
}
export interface AccessExplanation {
  user: { id: string; name: string; email: string };
  orgRole: OrgRole | null;
  role: Role | null;
  sources: AccessSource[];
  notes: string[];
}

/** Zugriffsübersicht einer Person in der Organisation */
export interface AccessOverview {
  user: { id: string; name: string; email: string };
  orgRole: OrgRole | null;
  notes: string[];
  teams: string[];
  projects: { id: string; name: string; role: Role | null; sources: AccessSource[] }[];
  files: { id: string; name: string; projectId: string; project: string; role: Role; restricted: boolean; label: string }[];
}

const ORG_ROLE_LABEL: Record<OrgRole, string> = { owner: "Owner", admin: "Admin", member: "Mitglied", guest: "Gast" };

export class Access {
  constructor(private readonly sql: Sql) {}

  async orgRole(user: User | undefined, orgId: string): Promise<OrgRole | undefined> {
    if (!user || user.disabled) return undefined;
    const r = await this.sql.one<{ role: OrgRole }>(`select role from org_members where org_id = $1 and user_id = $2 and ${ACTIVE_MEMBER}`, [orgId, user.id]);
    return r?.role;
  }

  async requireOrg(p: Principal, orgId: string, min: "member" | "admin"): Promise<OrgRole> {
    const role = await this.orgRole(p.user, orgId);
    if (!role) throw httpError(p.user ? 404 : 401, p.user ? "Organisation nicht gefunden" : "Anmeldung erforderlich");
    if (min === "admin" && role !== "owner" && role !== "admin") throw httpError(403, "Nur für Administratoren der Organisation");
    if (min === "admin" && p.scopes && !p.scopes.includes("admin")) throw httpError(403, "Token hat keinen Admin-Scope");
    return role;
  }

  /** Wirksame Rollen für mehrere Projekte auf einmal. */
  async projectRoles(user: User | undefined, projectIds: string[], opts: { includeDeleted?: boolean } = {}): Promise<Map<string, Role>> {
    const out = new Map<string, Role>();
    if (!user || user.disabled || projectIds.length === 0) return out;
    const rows = await this.sql.query<{ id: string; default_role: Role | null; org_role: OrgRole | null; grants: Role[] }>(`
      select p.id, p.default_role, om.role as org_role,
             coalesce(array_agg(g.role) filter (where g.role is not null), '{}') as grants
      from projects p
      left join org_members om on om.org_id = p.org_id and om.user_id = $2 and (om.expires_at is null or om.expires_at > now())
      left join project_grants g on g.project_id = p.id and (
        (g.subject_type = 'user' and g.subject_id = $2) or
        (g.subject_type = 'team' and g.subject_id in (select team_id from team_members where user_id = $2)))
      where p.id = any($1::uuid[]) and ($3 or p.deleted_at is null)
      group by p.id, om.role`, [projectIds, user.id, !!opts.includeDeleted]);
    for (const r of rows) {
      if (!r.org_role) continue; // nur Mitglieder (auch Gäste) der Organisation
      const role = r.org_role === "owner" ? "owner"
        : r.org_role === "admin" ? "admin"
        : maxRole(r.org_role === "member" ? r.default_role : null, ...r.grants);
      if (role) out.set(r.id, role);
    }
    return out;
  }

  async projectRole(user: User | undefined, projectId: string): Promise<Role | undefined> {
    return (await this.projectRoles(user, [projectId])).get(projectId);
  }

  /** Gelöschte Dateien (Papierkorb) und Dateien gelöschter Projekte gelten als nicht vorhanden, außer mit `includeDeleted` */
  /**
   * Rolle an einer Datei. Geschützter Hauptstand (Projektoption): an Hauptdateien (keine Branches) schreiben nur
   * Projekt-Admins; Bearbeitende wirken dort als „Entwickeln“ und arbeiten in Branches (`protectedMain`,
   * `baseRole` nennt die Rolle ohne Schutz).
   */
  async fileRole(p: Principal, fileId: string, opts: { includeDeleted?: boolean } = {}): Promise<{ role: Role | undefined; projectId: string; orgId: string; protectedMain?: boolean; baseRole?: Role | undefined } | undefined> {
    const f = await this.sql.one<{ project_id: string; org_id: string; restricted: boolean; org_role: Role | null; protect_main: boolean; is_branch: boolean }>(
      `select f.project_id, p.org_id, f.restricted, f.org_role, p.protect_main, exists(select 1 from branches b where b.file_id = f.id) as is_branch
       from files f join projects p on p.id = f.project_id where f.id = $1 and ($2 or (f.deleted_at is null and p.deleted_at is null))`, [fileId, !!opts.includeDeleted]);
    if (!f) return undefined;
    const fromProject = viaProject((await this.projectRoles(p.user, [f.project_id], opts)).get(f.project_id), f.restricted);
    const fromGrant = p.user && fromProject !== "owner" && fromProject !== "admin" ? (await this.fileGrantRoles(p.user, [fileId])).get(fileId) : undefined;
    const fromLink = p.share?.fileId === fileId ? (p.share.role === "commenter" && !p.user ? "viewer" : p.share.role) : undefined;
    const fromOrg = f.org_role && !f.restricted ? await this.orgAccess(p.user, f.org_id, f.org_role) : undefined;
    const role = maxRole(fromProject, fromGrant, fromLink, fromOrg);
    if (f.protect_main && !f.is_branch) {
      const capped = role === "editor" ? "developer" : role;
      return { role: capped, projectId: f.project_id, orgId: f.org_id, protectedMain: true, baseRole: role };
    }
    return { role, projectId: f.project_id, orgId: f.org_id };
  }

  /** Allgemeiner Zugriff „Organisation“ (Welle 13.4): gilt für aktive Mitglieder, Admins und Owner – nicht für Gäste */
  private async orgAccess(user: User | undefined, orgId: string, role: Role): Promise<Role | undefined> {
    const om = await this.orgRole(user, orgId);
    return om && om !== "guest" ? role : undefined;
  }

  /**
   * Rollen aus Freigaben einzelner Dateien (an die Person oder ihre Teams), nur solange sie aktives Mitglied
   * der Organisation ist. Ohne `fileIds`: alle so freigegebenen Dateien.
   */
  async fileGrantRoles(user: User, fileIds?: string[]): Promise<Map<string, Role>> {
    const out = new Map<string, Role>();
    if (user.disabled) return out;
    const rows = await this.sql.query<{ file_id: string; role: Role }>(`
      select g.file_id, g.role from file_grants g
      join files f on f.id = g.file_id and f.deleted_at is null join projects p on p.id = f.project_id and p.deleted_at is null
      join org_members om on om.org_id = p.org_id and om.user_id = $1 and (om.expires_at is null or om.expires_at > now())
      where ((g.subject_type = 'user' and g.subject_id = $1) or (g.subject_type = 'team' and g.subject_id in (select team_id from team_members where user_id = $1)))
        and ($2::uuid[] is null or g.file_id = any($2::uuid[]))`, [user.id, fileIds ?? null]);
    for (const r of rows) out.set(r.file_id, maxRole(out.get(r.file_id), r.role)!);
    return out;
  }

  /** Prüft eine Aktion; Datei ohne Leserecht gilt als nicht vorhanden. */
  async requireFile(p: Principal, fileId: string, action: Action) {
    const r = await this.fileRole(p, fileId);
    if (!r || !roleAllows(r.role, "read")) throw httpError(p.user || p.share ? 404 : 401, p.user || p.share ? "Datei nicht gefunden" : "Anmeldung erforderlich");
    if (r.protectedMain && action === "write" && !roleAllows(r.role, "write") && roleAllows(r.baseRole, "write")) {
      throw Object.assign(httpError(403, "Hauptstand geschützt – Änderungen bitte in einem Branch, Zusammenführen nach Freigabe"), { code: "protected-main" });
    }
    this.check(p, r.role, action);
    return r as { role: Role; projectId: string; orgId: string; protectedMain?: boolean; baseRole?: Role };
  }

  async requireProject(p: Principal, projectId: string, action: Action) {
    const role = await this.projectRole(p.user, projectId);
    if (!roleAllows(role, "read")) throw httpError(p.user ? 404 : 401, p.user ? "Projekt nicht gefunden" : "Anmeldung erforderlich");
    this.check(p, role, action);
    return role!;
  }

  check(p: Principal, role: Role | undefined, action: Action) {
    if (!roleAllows(role, action)) throw httpError(403, `Keine Berechtigung (benötigt: ${NEEDS[action]})`);
    if (p.scopes && !READ_ACTIONS.has(action) && !p.scopes.includes("write")) throw httpError(403, "Token ist nur zum Lesen berechtigt");
  }

  /**
   * Wirksame Rolle einer Person an einem Projekt oder einer Datei mit allen Quellen: Rolle in der Organisation,
   * Standardrolle des Projekts, Freigaben an die Person und an ihre Teams, Dateifreigaben; dazu Hinweise
   * (Gast, abgelaufen, gesperrt, eingeschränkte Datei). Ergibt dieselbe Rolle wie `fileRole`/`projectRole`.
   */
  async explain(userId: string, target: { projectId: string } | { fileId: string }): Promise<AccessExplanation | undefined> {
    const u = await this.sql.one<{ id: string; name: string; email: string; disabled: boolean }>("select id, name, email, disabled from users where id = $1", [userId]);
    if (!u) return undefined;
    let projectId: string, fileId: string | undefined, restricted = false, fileOrgRole: Role | null = null;
    if ("fileId" in target) {
      const f = await this.sql.one<{ project_id: string; restricted: boolean; org_role: Role | null }>("select project_id, restricted, org_role from files where id = $1 and deleted_at is null", [target.fileId]);
      if (!f) return undefined;
      projectId = f.project_id; fileId = target.fileId; restricted = f.restricted; fileOrgRole = f.org_role;
    } else projectId = target.projectId;
    const pr = await this.sql.one<{ org_id: string; default_role: Role | null; name: string }>("select org_id, default_role, name from projects where id = $1 and deleted_at is null", [projectId]);
    if (!pr) return undefined;
    const notes: string[] = [];
    const sources: AccessSource[] = [];
    const out: AccessExplanation = { user: { id: u.id, name: u.name, email: u.email }, orgRole: null, role: null, sources, notes };
    if (u.disabled) { notes.push("Das Konto ist gesperrt – kein Zugriff."); return out; }
    const om = await this.sql.one<{ role: OrgRole; expires_at: Date | null }>("select role, expires_at from org_members where org_id = $1 and user_id = $2", [pr.org_id, u.id]);
    if (!om) { notes.push("Kein Mitglied der Organisation – kein Zugriff."); return out; }
    if (om.expires_at && om.expires_at.getTime() <= Date.now()) { notes.push(`Der Zugang ist am ${om.expires_at.toLocaleDateString("de-DE")} abgelaufen – kein Zugriff.`); return out; }
    out.orgRole = om.role;
    if (om.expires_at) notes.push(`Befristet bis ${om.expires_at.toLocaleDateString("de-DE")}.`);
    const projectCounts = (r: Role) => !restricted || r === "admin" || r === "owner";
    if (om.role === "owner" || om.role === "admin") {
      sources.push({ via: "org", role: om.role, label: `${ORG_ROLE_LABEL[om.role]} der Organisation`, counted: true });
    } else {
      if (om.role === "member" && pr.default_role) sources.push({ via: "default", role: pr.default_role, label: `Standardrolle des Projekts „${pr.name}“ für alle Mitglieder`, counted: projectCounts(pr.default_role) });
      if (om.role === "guest" && pr.default_role) notes.push("Gäste erhalten die Standardrolle des Projekts nicht.");
      const grants = await this.sql.query<{ subject_type: "user" | "team"; role: Role; team: string | null }>(
        `select g.subject_type, g.role, t.name as team from project_grants g left join teams t on g.subject_type = 'team' and t.id = g.subject_id
         where g.project_id = $1 and ((g.subject_type = 'user' and g.subject_id = $2) or (g.subject_type = 'team' and g.subject_id in (select team_id from team_members where user_id = $2)))`, [projectId, u.id]);
      for (const g of grants) sources.push({ via: g.subject_type, role: g.role, label: g.subject_type === "user" ? `Freigabe im Projekt „${pr.name}“` : `Team „${g.team}“ im Projekt „${pr.name}“`, counted: projectCounts(g.role) });
      if (restricted && sources.some((x) => !x.counted)) notes.push("Die Datei ist eingeschränkt: Rollen aus dem Projekt zählen nur ab Admin.");
      if (fileId && fileOrgRole && !restricted && om.role === "member") sources.push({ via: "file-org", role: fileOrgRole, label: "Allgemeiner Zugriff dieser Datei: alle in der Organisation", counted: true });
      if (om.role === "guest" && fileOrgRole && !restricted) notes.push("Gäste erhalten den allgemeinen Zugriff „Organisation“ nicht.");
      if (fileId) {
        const fg = await this.sql.query<{ subject_type: "user" | "team"; role: Role; team: string | null }>(
          `select g.subject_type, g.role, t.name as team from file_grants g left join teams t on g.subject_type = 'team' and t.id = g.subject_id
           where g.file_id = $1 and ((g.subject_type = 'user' and g.subject_id = $2) or (g.subject_type = 'team' and g.subject_id in (select team_id from team_members where user_id = $2)))`, [fileId, u.id]);
        for (const g of fg) sources.push({ via: g.subject_type === "user" ? "file-user" : "file-team", role: g.role, label: g.subject_type === "user" ? "Freigabe dieser Datei" : `Team „${g.team}“ (Freigabe dieser Datei)`, counted: true });
      }
    }
    out.role = maxRole(...sources.filter((x) => x.counted).map((x) => x.role)) ?? null;
    if (!out.role) notes.push("Keine Quelle gibt Zugriff.");
    return out;
  }

  /**
   * Übersicht je Person (Verwaltung): wirksame Rolle in jedem Projekt der Organisation mit Herkunft und alle
   * Dateifreigaben (an die Person oder ihre Teams). Projekte ohne jede Quelle fehlen.
   */
  async overview(userId: string, orgId: string): Promise<AccessOverview | undefined> {
    const u = await this.sql.one<{ id: string; name: string; email: string }>("select u.id, u.name, u.email from users u join org_members om on om.user_id = u.id and om.org_id = $2 where u.id = $1", [userId, orgId]);
    if (!u) return undefined;
    const projects = await this.sql.query<{ id: string; name: string }>("select id, name from projects where org_id = $1 and deleted_at is null order by lower(name)", [orgId]);
    const out: AccessOverview = { user: u, orgRole: null, notes: [], teams: [], projects: [], files: [] };
    for (const p of projects) {
      const e = await this.explain(userId, { projectId: p.id });
      if (!e) continue;
      out.orgRole = e.orgRole;
      // Hinweise zur Person (gesperrt, abgelaufen, befristet) gelten überall: einmal übernehmen
      if (!out.notes.length) out.notes = e.notes.filter((n) => !/Standardrolle|eingeschränkt|Keine Quelle/.test(n));
      if (e.sources.length) out.projects.push({ id: p.id, name: p.name, role: e.role, sources: e.sources });
    }
    if (!projects.length) {
      const om = await this.sql.one<{ role: OrgRole }>("select role from org_members where org_id = $1 and user_id = $2", [orgId, userId]);
      out.orgRole = om?.role ?? null;
    }
    out.teams = (await this.sql.query<{ name: string }>("select t.name from teams t join team_members tm on tm.team_id = t.id where t.org_id = $1 and tm.user_id = $2 order by lower(t.name)", [orgId, userId])).map((r) => r.name);
    const files = await this.sql.query<{ file_id: string; file: string; project_id: string; project: string; role: Role; subject_type: "user" | "team"; team: string | null; restricted: boolean }>(`
      select f.id as file_id, f.name as file, p.id as project_id, p.name as project, g.role, g.subject_type, t.name as team, f.restricted
      from file_grants g join files f on f.id = g.file_id and f.deleted_at is null join projects p on p.id = f.project_id and p.deleted_at is null and p.org_id = $2
      left join teams t on g.subject_type = 'team' and t.id = g.subject_id
      where (g.subject_type = 'user' and g.subject_id = $1) or (g.subject_type = 'team' and g.subject_id in (select team_id from team_members where user_id = $1))
      order by lower(p.name), lower(f.name)`, [userId, orgId]);
    out.files = files.map((f) => ({ id: f.file_id, name: f.file, projectId: f.project_id, project: f.project, role: f.role, restricted: f.restricted, label: f.subject_type === "user" ? "Freigabe an die Person" : `Team „${f.team}“` }));
    return out;
  }
}
