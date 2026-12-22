/**
 * Richtlinien einer Organisation (Spalte `orgs.policy`, dazu `allow_public_links`): wer Dateien einzeln freigeben
 * darf, Gäste, erlaubte E-Mail-Domains, Höchstdauer von Freigabelinks und Aufbewahrung des Protokolls.
 * Dazu die Wartung: abgelaufene Gastzugänge entfernen, altes Protokoll löschen.
 */
import { BlockList, isIP } from "node:net";
import { z } from "zod";
import { httpError, type OrgRole, type Principal } from "./access.ts";
import type { Sql } from "./db.ts";
import type { AuditEntry } from "./services.ts";

export interface OrgPolicy {
  /** Freigabelinks erlaubt (Spalte allow_public_links) */
  allowPublicLinks: boolean;
  /** Freigabelinks laufen spätestens nach so vielen Tagen ab (null = keine Grenze) */
  linkMaxDays: number | null;
  /** Neue Mitglieder (nicht Gäste) nur mit diesen E-Mail-Domains; leer = alle */
  memberDomains: string[];
  /** Gäste nur mit diesen E-Mail-Domains; leer = alle */
  guestDomains: string[];
  /** Gastzugänge laufen nach so vielen Tagen ab (null = unbefristet) */
  guestExpiryDays: number | null;
  /** Wer einzelne Dateien an Personen und Teams freigeben darf */
  fileSharing: "editors" | "admins" | "off";
  /** Einzelne Dateien dürfen auch an Gäste freigegeben werden */
  guestFileSharing: boolean;
  /** Wer Dateien teilen darf, darf neue Personen per E-Mail als Gast einladen (sonst nur Admins) */
  guestInvites: boolean;
  /** Protokolleinträge nach so vielen Tagen löschen (null = behalten) */
  auditRetentionDays: number | null;
  /** Höchstzahl der Plätze (Mitglieder ohne Gäste und ohne deaktivierte Konten; null = unbegrenzt) */
  seatLimit: number | null;
  /** Abmelden nach so vielen Minuten ohne Eingabe (null = nie); gilt für Mitglieder und Gäste */
  idleTimeoutMinutes: number | null;
  /** Gelöschtes bleibt so viele Tage im Papierkorb, danach endgültig gelöscht */
  trashDays: number;
  /** Zwei-Faktor-Anmeldung für lokale Konten verlangen (SSO-Anmeldungen ausgenommen: dort übernimmt der IdP die MFA) */
  require2fa: boolean;
  /** Zugriff nur aus diesen Netzen (IP-Adressen oder CIDR-Bereiche); leer = von überall. Gilt für Sitzungen und Tokens. */
  ipAllowlist: string[];
}

export const DEFAULT_POLICY: Omit<OrgPolicy, "allowPublicLinks"> = {
  linkMaxDays: null, memberDomains: [], guestDomains: [], guestExpiryDays: null, fileSharing: "editors", guestFileSharing: true, guestInvites: false, auditRetentionDays: null, seatLimit: null, idleTimeoutMinutes: null, trashDays: 30, require2fa: false, ipAllowlist: [],
};

/** IPv4/IPv6-Adresse oder CIDR-Bereich (z. B. 10.0.0.0/8, 2001:db8::/32) */
export function parseNet(v: string): { addr: string; prefix: number; type: "ipv4" | "ipv6" } | undefined {
  const [addr, bits, ...rest] = v.trim().split("/");
  if (!addr || rest.length) return undefined;
  const fam = isIP(addr);
  if (!fam) return undefined;
  const max = fam === 4 ? 32 : 128;
  const prefix = bits === undefined ? max : /^\d{1,3}$/.test(bits) ? Number(bits) : NaN;
  if (!(prefix >= 0 && prefix <= max)) return undefined;
  return { addr, prefix, type: fam === 4 ? "ipv4" : "ipv6" };
}

/** Liegt `ip` in einem der Bereiche? IPv4 in IPv6-Schreibweise (::ffff:1.2.3.4) zählt als IPv4. */
export function ipAllowed(list: string[], ip: string | undefined): boolean {
  if (!list.length) return true;
  if (!ip) return false;
  const bl = new BlockList();
  for (const e of list) { const n = parseNet(e); if (n) bl.addSubnet(n.addr, n.prefix, n.type); }
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  const a = v4 ?? ip, fam = isIP(a);
  return !!fam && bl.check(a, fam === 4 ? "ipv4" : "ipv6");
}

const domain = z.string().trim().toLowerCase().regex(/^(?=.{1,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/, "Ungültige Domain");
export const policyPatch = z.object({
  allowPublicLinks: z.boolean(),
  linkMaxDays: z.number().int().min(1).max(365).nullable(),
  memberDomains: z.array(domain).max(50),
  guestDomains: z.array(domain).max(50),
  guestExpiryDays: z.number().int().min(1).max(3650).nullable(),
  fileSharing: z.enum(["editors", "admins", "off"]),
  guestFileSharing: z.boolean(),
  guestInvites: z.boolean(),
  auditRetentionDays: z.number().int().min(30).max(3650).nullable(),
  seatLimit: z.number().int().min(1).max(1_000_000).nullable(),
  idleTimeoutMinutes: z.number().int().min(5).max(43_200).nullable(),
  trashDays: z.number().int().min(1).max(365),
  require2fa: z.boolean(),
  ipAllowlist: z.array(z.string().trim().refine((v) => !!parseNet(v), { message: "Ungültige IP-Adresse oder ungültiger Bereich (z. B. 10.0.0.0/8)" })).max(100),
}).partial();

export async function loadPolicy(sql: Sql, orgId: string): Promise<OrgPolicy> {
  const r = await sql.one<{ allow_public_links: boolean; policy: Partial<OrgPolicy> | null }>("select allow_public_links, policy from orgs where id = $1", [orgId]);
  if (!r) throw httpError(404, "Organisation nicht gefunden");
  return { ...DEFAULT_POLICY, ...(r.policy ?? {}), allowPublicLinks: r.allow_public_links };
}

export async function savePolicy(sql: Sql, orgId: string, patch: z.infer<typeof policyPatch>): Promise<OrgPolicy> {
  const cur = await loadPolicy(sql, orgId);
  const { allowPublicLinks, ...rest } = { ...cur, ...patch };
  await sql.query("update orgs set allow_public_links = $2, policy = $3 where id = $1", [orgId, allowPublicLinks, JSON.stringify(rest)]);
  return { ...rest, allowPublicLinks };
}

/** E-Mail-Domain gegen die Richtlinie prüfen (Gäste gegen guestDomains, sonst memberDomains) */
export function checkDomain(policy: OrgPolicy, email: string, role: OrgRole) {
  const list = role === "guest" ? policy.guestDomains : policy.memberDomains;
  if (!list.length) return;
  const d = email.split("@").pop()!.toLowerCase();
  if (!list.some((x) => d === x || d.endsWith(`.${x}`))) {
    throw httpError(403, `${role === "guest" ? "Gäste" : "Mitglieder"} sind nur mit diesen E-Mail-Domains erlaubt: ${list.join(", ")}`);
  }
}

/** Belegte Plätze: aktive Mitgliedschaften ohne Gäste, deaktivierte Konten zählen nicht */
export async function seatsUsed(sql: Sql, orgId: string): Promise<number> {
  const r = await sql.one<{ n: number }>(
    `select count(*)::int as n from org_members m join users u on u.id = m.user_id
      where m.org_id = $1 and m.role <> 'guest' and not u.disabled and (m.expires_at is null or m.expires_at > now())`, [orgId]);
  return r?.n ?? 0;
}

/** Vor dem Hinzufügen bzw. Hochstufen auf eine Rolle mit Platz: ist noch einer frei? */
export async function checkSeats(sql: Sql, policy: OrgPolicy, orgId: string, role: OrgRole) {
  if (role === "guest" || policy.seatLimit == null) return;
  const used = await seatsUsed(sql, orgId);
  if (used >= policy.seatLimit) throw httpError(403, `Alle ${policy.seatLimit} Plätze der Organisation sind belegt – Gäste zählen nicht mit, oder ein Owner bzw. Admin erhöht die Grenze.`);
}

/** Ablauf einer neuen bzw. geänderten Mitgliedschaft: ausdrücklich, sonst bei Gästen nach Richtlinie */
export function membershipExpiry(policy: OrgPolicy, role: OrgRole, explicitDays?: number | null): Date | null {
  if (explicitDays === null) return role === "guest" && policy.guestExpiryDays ? days(policy.guestExpiryDays) : null;
  if (explicitDays !== undefined) {
    if (role === "guest" && policy.guestExpiryDays && explicitDays > policy.guestExpiryDays) throw httpError(400, `Gastzugänge gelten höchstens ${policy.guestExpiryDays} Tage`);
    return days(explicitDays);
  }
  return role === "guest" && policy.guestExpiryDays ? days(policy.guestExpiryDays) : null;
}

/** Gültigkeit eines Freigabelinks nach Richtlinie */
export function linkExpiryDays(policy: OrgPolicy, wanted: number | undefined): number | undefined {
  if (!policy.linkMaxDays) return wanted;
  if (wanted && wanted > policy.linkMaxDays) throw httpError(400, `Freigabelinks gelten in dieser Organisation höchstens ${policy.linkMaxDays} Tage`);
  return wanted ?? policy.linkMaxDays;
}

const days = (n: number) => new Date(Date.now() + n * 86_400_000);

export const SYSTEM: Principal = { user: undefined, via: "system" };

/**
 * Wartung (stündlich): abgelaufene Mitgliedschaften entfernen (samt Team-, Projekt- und Dateifreigaben) und
 * Protokolleinträge über der Aufbewahrungsfrist löschen. Liefert die Zahlen für Tests und Logs.
 */
export async function runMaintenance(sql: Sql, audit: (p: Principal, e: AuditEntry) => Promise<void>): Promise<{ expired: number; auditDeleted: number }> {
  const expired = await sql.tx(async (tx) => {
    const rows = await tx.query<{ org_id: string; user_id: string; role: OrgRole }>(
      "delete from org_members where expires_at is not null and expires_at <= now() and role <> 'owner' returning org_id, user_id, role");
    for (const r of rows) {
      await tx.query("delete from team_members where user_id = $1 and team_id in (select id from teams where org_id = $2)", [r.user_id, r.org_id]);
      await tx.query("delete from project_grants where subject_type = 'user' and subject_id = $1 and project_id in (select id from projects where org_id = $2)", [r.user_id, r.org_id]);
      await tx.query("delete from file_grants where subject_type = 'user' and subject_id = $1 and file_id in (select f.id from files f join projects p on p.id = f.project_id where p.org_id = $2)", [r.user_id, r.org_id]);
    }
    return rows;
  });
  for (const r of expired) await audit(SYSTEM, { orgId: r.org_id, action: "member.expired", targetType: "user", targetId: r.user_id, data: { role: r.role } });
  let auditDeleted = 0;
  const orgs = await sql.query<{ id: string; days: number }>("select id, (policy->>'auditRetentionDays')::int as days from orgs where policy ? 'auditRetentionDays' and policy->>'auditRetentionDays' is not null");
  for (const o of orgs) {
    if (!o.days) continue;
    const r = await sql.query("delete from audit_log where org_id = $1 and at < now() - make_interval(days => $2) returning id", [o.id, o.days]);
    auditDeleted += r.length;
  }
  return { expired: expired.length, auditDeleted };
}
