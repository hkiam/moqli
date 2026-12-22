/**
 * Verwaltung einer Organisation: Plätze (Mitglieder nach Rolle, inaktive Konten, Grenze aus der Richtlinie)
 * und Speicher (Objektspeicher je Projekt und Datei, Änderungsstand in der Datenbank, Schriften).
 */
import type { BlobStore } from "./blobs.ts";
import type { Sql } from "./db.ts";
import { loadPolicy, seatsUsed } from "./policies.ts";
import type { OrgRole } from "./access.ts";

export interface SeatReport {
  byRole: Record<OrgRole, number>;
  /** belegte Plätze (ohne Gäste und deaktivierte Konten) */
  used: number;
  limit: number | null;
  disabled: number;
  inactiveDays: number;
  /** aktive Konten ohne Anmeldung oder Token-Nutzung seit inactiveDays Tagen */
  inactive: { id: string; name: string; email: string; role: OrgRole; lastActiveAt: string | null; createdAt: string }[];
}

export async function seatReport(sql: Sql, orgId: string, inactiveDays = 90): Promise<SeatReport> {
  const policy = await loadPolicy(sql, orgId);
  const roles = await sql.query<{ role: OrgRole; n: number }>(
    `select m.role, count(*)::int as n from org_members m join users u on u.id = m.user_id
      where m.org_id = $1 and not u.disabled and (m.expires_at is null or m.expires_at > now()) group by m.role`, [orgId]);
  const disabled = await sql.one<{ n: number }>("select count(*)::int as n from org_members m join users u on u.id = m.user_id where m.org_id = $1 and u.disabled", [orgId]);
  const inactive = await sql.query<{ id: string; name: string; email: string; role: OrgRole; last_active: Date | null; created_at: Date }>(
    `select u.id, u.name, u.email, m.role, u.created_at,
            greatest(u.last_login_at, (select max(t.last_used_at) from access_tokens t where t.user_id = u.id)) as last_active
       from org_members m join users u on u.id = m.user_id
      where m.org_id = $1 and not u.disabled and (m.expires_at is null or m.expires_at > now())
        and coalesce(greatest(u.last_login_at, (select max(t.last_used_at) from access_tokens t where t.user_id = u.id)), u.created_at) < now() - make_interval(days => $2)
      order by last_active nulls first, u.name`, [orgId, inactiveDays]);
  const byRole: Record<OrgRole, number> = { owner: 0, admin: 0, member: 0, guest: 0 };
  for (const r of roles) byRole[r.role] = r.n;
  return {
    byRole, used: await seatsUsed(sql, orgId), limit: policy.seatLimit, disabled: disabled?.n ?? 0, inactiveDays,
    inactive: inactive.map((r) => ({ id: r.id, name: r.name, email: r.email, role: r.role, lastActiveAt: r.last_active ? new Date(r.last_active).toISOString() : null, createdAt: new Date(r.created_at).toISOString() })),
  };
}

export interface StorageFile {
  id: string; name: string; projectId: string; projectName: string;
  /** aktueller Stand (Quelle, Dokument, Vorschau …) */
  current: number;
  versions: number;
  assets: number;
  /** ungesicherte Änderungen im Live-Dokument (Datenbank) */
  live: number;
  total: number;
}

export interface StorageReport {
  at: string;
  total: number;
  fonts: number;
  files: number;
  projects: { id: string; name: string; files: number; total: number }[];
  /** größte Dateien zuerst */
  largest: StorageFile[];
}

/** Speicherübersicht; die Objektspeicher-Abfrage ist teuer und wird einige Minuten zwischengespeichert. */
export class StorageReports {
  private cache = new Map<string, { at: number; report: Promise<StorageReport> }>();
  constructor(private readonly d: { sql: Sql; blobs: BlobStore; ttlMs?: number }) {}

  get(orgId: string, fresh = false): Promise<StorageReport> {
    const c = this.cache.get(orgId);
    if (c && !fresh && Date.now() - c.at < (this.d.ttlMs ?? 5 * 60_000)) return c.report;
    const report = this.build(orgId);
    report.catch(() => this.cache.delete(orgId));
    this.cache.set(orgId, { at: Date.now(), report });
    return report;
  }

  private async build(orgId: string): Promise<StorageReport> {
    const files = await this.d.sql.query<{ id: string; name: string; project_id: string; project_name: string }>(
      "select f.id, f.name, f.project_id, p.name as project_name from files f join projects p on p.id = f.project_id where p.org_id = $1", [orgId]);
    const live = new Map((await this.d.sql.query<{ file_id: string; bytes: string }>(
      "select l.file_id, sum(octet_length(l.data))::text as bytes from live_updates l join files f on f.id = l.file_id join projects p on p.id = f.project_id where p.org_id = $1 group by l.file_id", [orgId]))
      .map((r) => [r.file_id, Number(r.bytes)]));
    const out: StorageFile[] = [];
    const queue = [...files];
    const worker = async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        const row: StorageFile = { id: f.id, name: f.name, projectId: f.project_id, projectName: f.project_name, current: 0, versions: 0, assets: 0, live: live.get(f.id) ?? 0, total: 0 };
        const prefix = `files/${f.id}/`;
        for await (const o of this.d.blobs.sizes(prefix)) {
          const rest = o.key.slice(prefix.length);
          if (rest.startsWith("versions/") || rest.startsWith("sources/")) row.versions += o.size;
          else if (rest.startsWith("assets/")) row.assets += o.size;
          else row.current += o.size;
        }
        row.total = row.current + row.versions + row.assets + row.live;
        out.push(row);
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, files.length) }, worker));
    let fonts = 0;
    for await (const o of this.d.blobs.sizes(`fonts/${orgId}/`)) fonts += o.size;
    const projects = new Map<string, { id: string; name: string; files: number; total: number }>();
    for (const f of out) {
      const p = projects.get(f.projectId) ?? { id: f.projectId, name: f.projectName, files: 0, total: 0 };
      p.files++; p.total += f.total;
      projects.set(f.projectId, p);
    }
    out.sort((a, b) => b.total - a.total);
    return {
      at: new Date().toISOString(),
      total: out.reduce((a, f) => a + f.total, 0) + fonts,
      fonts, files: out.length,
      projects: [...projects.values()].sort((a, b) => b.total - a.total),
      largest: out.slice(0, 50),
    };
  }
}
