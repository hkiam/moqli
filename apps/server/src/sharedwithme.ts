/**
 * „Mit mir geteilt“ (Welle 17.2, wie Figma „Shared with me“): Dateien und Projekte, zu denen eine Person ausdrücklich
 * eingeladen wurde – Dateifreigaben an sie oder ihre Teams und Projektmitgliedschaften (auch als Gast). Zugriff über
 * die Organisation (Standardrolle des Projekts, allgemeiner Zugriff „Organisation“) zählt nicht, ebenso wenig, was
 * sie selbst angelegt oder sich selbst freigegeben hat. Nur aktive Mitgliedschaften, nichts aus dem Papierkorb.
 */
import type { Role } from "./access.ts";
import { maxRole } from "./access.ts";
import type { Sql } from "./db.ts";

export interface SharedRow {
  kind: "file" | "project";
  id: string;
  name: string;
  orgId: string;
  orgName: string;
  projectId: string;
  project: string;
  role: Role;
  subjectType: "user" | "team";
  team: string | null;
  sharedById: string | null;
  sharedByName: string | null;
  sharedAt: Date | string | null;
  guest: boolean;
  fileCount?: number;
}

export interface SharedItem {
  kind: "file" | "project";
  id: string;
  name: string;
  orgId: string;
  orgName: string;
  /** Projekt der Datei bzw. das Projekt selbst */
  projectId: string;
  project: string;
  /** höchste eingeräumte Rolle (Person und Teams zusammen) */
  role: Role;
  /** über ein Team eingeladen (Name), sonst direkt */
  team: string | null;
  sharedBy: { id: string; name: string } | null;
  /** ISO-Zeitpunkt; null bei Projektfreigaben aus der Zeit vor Welle 17.2 */
  sharedAt: string | null;
  /** als Gast der Organisation */
  guest: boolean;
  fileCount?: number;
}

const RANK: Record<Role, number> = { viewer: 0, commenter: 1, developer: 2, editor: 3, admin: 4, owner: 5 };
const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());

/**
 * Mehrere Freigaben desselben Ziels (an die Person und an Teams) zu einem Eintrag: höchste Rolle; bei gleicher Rolle
 * zählt die direkte Freigabe vor der über ein Team, dann die jüngere.
 */
export function mergeShared(rows: SharedRow[]): SharedItem[] {
  const best = new Map<string, SharedRow>();
  const roles = new Map<string, Role>();
  for (const r of rows) {
    const k = `${r.kind}:${r.id}`;
    roles.set(k, maxRole(roles.get(k), r.role)!);
    const cur = best.get(k);
    const better = !cur
      || RANK[r.role] > RANK[cur.role]
      || (RANK[r.role] === RANK[cur.role] && (r.subjectType === "user" && cur.subjectType === "team"
        || (r.subjectType === cur.subjectType && (Date.parse(String(r.sharedAt ?? 0)) || 0) > (Date.parse(String(cur.sharedAt ?? 0)) || 0))));
    if (better) best.set(k, r);
  }
  return [...best.entries()].map(([k, r]) => ({
    kind: r.kind, id: r.id, name: r.name, orgId: r.orgId, orgName: r.orgName, projectId: r.projectId, project: r.project,
    role: roles.get(k)!, team: r.subjectType === "team" ? r.team : null,
    sharedBy: r.sharedById ? { id: r.sharedById, name: r.sharedByName ?? "" } : null,
    sharedAt: iso(r.sharedAt), guest: r.guest,
    ...(r.fileCount !== undefined ? { fileCount: r.fileCount } : {}),
  }));
}

const SUBJECT = `((g.subject_type = 'user' and g.subject_id = $1) or (g.subject_type = 'team' and g.subject_id in (select team_id from team_members where user_id = $1)))`;

/** Freigaben einer Person aus der Datenbank (ungefiltert nach Ziel zusammengefasst über `mergeShared`) */
export async function sharedWithMe(sql: Sql, userId: string): Promise<SharedItem[]> {
  type R = { kind: "file" | "project"; id: string; name: string; org_id: string; org_name: string; project_id: string; project: string; role: Role; subject_type: "user" | "team"; team: string | null; by_id: string | null; by_name: string | null; shared_at: Date | null; org_role: string; file_count?: number };
  const files = await sql.query<R>(`
    select 'file' as kind, f.id, f.name, p.org_id, o.name as org_name, p.id as project_id, p.name as project, g.role, g.subject_type, t.name as team,
           g.created_by as by_id, u.name as by_name, g.created_at as shared_at, om.role as org_role
    from file_grants g
    join files f on f.id = g.file_id and f.deleted_at is null
    join projects p on p.id = f.project_id and p.deleted_at is null
    join orgs o on o.id = p.org_id
    join org_members om on om.org_id = p.org_id and om.user_id = $1 and (om.expires_at is null or om.expires_at > now())
    left join users u on u.id = g.created_by
    left join teams t on g.subject_type = 'team' and t.id = g.subject_id
    where ${SUBJECT} and (g.created_by is null or g.created_by <> $1) and (f.created_by is null or f.created_by <> $1)`, [userId]);
  const projects = await sql.query<R>(`
    select 'project' as kind, p.id, p.name, p.org_id, o.name as org_name, p.id as project_id, p.name as project, g.role, g.subject_type, t.name as team,
           g.created_by as by_id, u.name as by_name, g.created_at as shared_at, om.role as org_role,
           (select count(*)::int from files f where f.project_id = p.id and f.deleted_at is null) as file_count
    from project_grants g
    join projects p on p.id = g.project_id and p.deleted_at is null and p.draft_of is null
    join orgs o on o.id = p.org_id
    join org_members om on om.org_id = p.org_id and om.user_id = $1 and (om.expires_at is null or om.expires_at > now())
    left join users u on u.id = g.created_by
    left join teams t on g.subject_type = 'team' and t.id = g.subject_id
    where ${SUBJECT} and (g.created_by is null or g.created_by <> $1) and (p.created_by is null or p.created_by <> $1)`, [userId]);
  return mergeShared([...files, ...projects].map((r) => ({
    kind: r.kind, id: r.id, name: r.name, orgId: r.org_id, orgName: r.org_name, projectId: r.project_id, project: r.project, role: r.role,
    subjectType: r.subject_type, team: r.team, sharedById: r.by_id, sharedByName: r.by_name, sharedAt: r.shared_at, guest: r.org_role === "guest",
    ...(r.file_count !== undefined && r.kind === "project" ? { fileCount: Number(r.file_count) } : {}),
  })));
}
