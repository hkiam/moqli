/**
 * Verwaltung der Organisation über MCP und REST (/api/q/…): Personen, Teams, Richtlinien, Projektrechte,
 * Plätze, Speicher, KI-Verbrauch, Bereitstellung und Protokoll.
 *
 * Die Werkzeuge rufen die REST-Routen der Verwaltung im selben Prozess mit dem Principal des Aufrufers auf
 * (ctx.api). Damit gelten dieselben Regeln wie in der Oberfläche: Rolle Admin/Owner, bei Tokens Scope „admin“,
 * erlaubte Domains, Platzgrenze, Schutz des letzten Owners – und jede Änderung steht im Protokoll.
 * Passwörter und SCIM-Tokens lassen sich hier bewusst nicht setzen bzw. erzeugen (Geheimnisse gehören nicht in den Agenten).
 */
import { z } from "zod";
import { httpError } from "./access.ts";
import { policyPatch } from "./policies.ts";
import type { Query, QueryContext } from "./queries.ts";

interface MeOrg { id: string; name: string; role: string }
interface Member { id: string; email: string; name: string; role: string; disabled?: boolean; lastLoginAt?: string | null; hasPassword?: boolean; identities?: string[]; expiresAt?: string | null }
interface Team { id: string; name: string; idpGroup: string | null; members: { id: string; name: string }[] }

const orgId = z.string().optional().describe("Organisations-ID; leer = die einzige Organisation, die du verwaltest (sonst Liste in get_org_overview)");
const personRef = z.string().describe("Personen-ID oder E-Mail-Adresse");
const ORG_ROLES = ["owner", "admin", "member", "guest"] as const;

/** Organisation bestimmen: angegeben, sonst die einzige mit Rolle Admin/Owner */
async function resolveOrg(ctx: QueryContext, id: string | undefined): Promise<string> {
  if (id) return id;
  const me = await ctx.api<{ orgs: MeOrg[] }>("GET", "/api/me");
  const managed = me.orgs.filter((o) => o.role === "owner" || o.role === "admin");
  if (managed.length === 1) return managed[0]!.id;
  if (!managed.length) throw httpError(403, "Du verwaltest keine Organisation (Rolle Admin oder Owner nötig).");
  throw httpError(400, `Mehrere Organisationen – orgId angeben: ${managed.map((o) => `${o.name} (${o.id})`).join(", ")}`);
}

const members = (ctx: QueryContext, org: string) => ctx.api<Member[]>("GET", `/api/orgs/${org}/members`);

/** Person über ID oder E-Mail-Adresse unter den Mitgliedern finden */
async function resolvePerson(ctx: QueryContext, org: string, ref: string, list?: Member[]): Promise<Member> {
  const all = list ?? await members(ctx, org);
  const key = ref.trim().toLowerCase();
  const m = all.find((x) => x.id === ref || x.email.toLowerCase() === key);
  if (!m) throw httpError(404, `Kein Mitglied „${ref}“ in dieser Organisation`);
  return m;
}

async function resolveTeam(ctx: QueryContext, org: string, ref: string): Promise<Team> {
  const teams = await ctx.api<Team[]>("GET", `/api/orgs/${org}/teams`);
  const t = teams.find((x) => x.id === ref) ?? teams.find((x) => x.name.toLowerCase() === ref.trim().toLowerCase());
  if (!t) throw httpError(404, `Kein Team „${ref}“`);
  return t;
}

const q = (params: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString();
  return s ? `?${s}` : "";
};

export const adminQueries: Query[] = [
  {
    name: "get_org_overview",
    title: "Organisation im Überblick",
    description: "Deine Organisationen (mit Rolle) und für die gewählte: Name, Richtlinien, Plätze (belegt, Grenze, Gäste, lange inaktiv), Zahl der Teams und Projekte, Bereitstellung über SCIM. Einstieg für alle Verwaltungsaufgaben. Nur Admin/Owner; Tokens brauchen Scope „admin“.",
    input: { orgId },
    async run(ctx, i) {
      const me = await ctx.api<{ orgs: MeOrg[] }>("GET", "/api/me");
      const org = await resolveOrg(ctx, (i as { orgId?: string }).orgId);
      const [info, policy, seats, teams, projects, scim] = await Promise.all([
        ctx.api("GET", `/api/orgs/${org}`),
        ctx.api("GET", `/api/orgs/${org}/policy`),
        ctx.api("GET", `/api/orgs/${org}/seats`),
        ctx.api<Team[]>("GET", `/api/orgs/${org}/teams`),
        ctx.api<unknown[]>("GET", `/api/orgs/${org}/projects`),
        ctx.api<{ endpoint: string; tokens: unknown[]; users: number; groups: number }>("GET", `/api/orgs/${org}/scim`),
      ]);
      // Platzbericht ohne die (lange) Liste inaktiver Personen
      const { inactive, ...seatSummary } = seats as { inactive: unknown[] } & Record<string, unknown>;
      return { json: {
        orgs: me.orgs.map((o) => ({ id: o.id, name: o.name, role: o.role })),
        org: info, policy, seats: { ...seatSummary, inactiveCount: inactive.length }, teams: teams.length, projects: projects.length,
        provisioning: { scimEndpoint: scim.endpoint, tokens: scim.tokens.length, provisionedUsers: scim.users, provisionedGroups: scim.groups },
      } };
    },
  },
  {
    name: "list_members",
    title: "Mitglieder auflisten",
    description: "Mitglieder der Organisation mit Rolle, Sperre, letzter Anmeldung, Anmeldewegen (Passwort, SSO) und Ablauf. Filter: Suchtext in Name/E-Mail, Rolle, gesperrt, seit N Tagen nicht angemeldet.",
    input: {
      orgId,
      search: z.string().optional().describe("Teil von Name oder E-Mail"),
      role: z.enum(ORG_ROLES).optional(),
      disabled: z.boolean().optional(),
      inactiveDays: z.number().int().min(1).max(3650).optional().describe("Nur aktive Konten ohne Anmeldung oder Token-Nutzung seit so vielen Tagen"),
      limit: z.number().int().min(1).max(1000).default(200),
    },
    async run(ctx, i) {
      const a = i as { orgId?: string; search?: string; role?: string; disabled?: boolean; inactiveDays?: number; limit: number };
      const org = await resolveOrg(ctx, a.orgId);
      const s = a.search?.toLowerCase();
      const inactive = a.inactiveDays
        ? new Set((await ctx.api<{ inactive: { id: string }[] }>("GET", `/api/orgs/${org}/seats${q({ inactiveDays: a.inactiveDays })}`)).inactive.map((x) => x.id))
        : undefined;
      const all = (await members(ctx, org)).filter((m) => (!s || m.name.toLowerCase().includes(s) || m.email.toLowerCase().includes(s))
        && (!a.role || m.role === a.role) && (a.disabled === undefined || !!m.disabled === a.disabled)
        && (!inactive || inactive.has(m.id)));
      return { json: { total: all.length, members: all.slice(0, a.limit) } };
    },
  },
  {
    name: "add_member",
    title: "Person hinzufügen",
    description: "Nimmt eine Person in die Organisation auf (vorhandenes Konto oder neu, Anmeldung dann per SSO bzw. Passwort-Zurücksetzen durch die Administration). Erlaubte Domains, Platzgrenze und Gast-Befristung der Richtlinien gelten. Owner kann nur ein Owner ernennen.",
    input: {
      orgId,
      email: z.string(),
      name: z.string().optional(),
      role: z.enum(ORG_ROLES).default("member"),
      expiresDays: z.number().int().min(1).max(3650).optional().describe("Zugang endet nach so vielen Tagen (Gäste: höchstens nach Richtlinie)"),
      teams: z.array(z.string()).optional().describe("Teams (ID oder Name), in die die Person zusätzlich kommt"),
    },
    action: "manage",
    async run(ctx, i) {
      const a = i as { orgId?: string; email: string; name?: string; role: string; expiresDays?: number; teams?: string[] };
      const org = await resolveOrg(ctx, a.orgId);
      const { id } = await ctx.api<{ id: string }>("POST", `/api/orgs/${org}/members`, { email: a.email, name: a.name ?? "", role: a.role, ...(a.expiresDays ? { expiresDays: a.expiresDays } : {}) });
      for (const ref of a.teams ?? []) {
        const t = await resolveTeam(ctx, org, ref);
        await ctx.api("PATCH", `/api/teams/${t.id}`, { members: [...new Set([...t.members.map((m) => m.id), id])] });
      }
      return { json: await resolvePerson(ctx, org, id) };
    },
  },
  {
    name: "update_member",
    title: "Mitglied ändern",
    description: "Rolle, Name, Sperre oder Befristung eines Mitglieds ändern. Sperren beendet alle Sitzungen der Person. Die Organisation behält immer mindestens einen Owner; dich selbst kannst du nicht sperren.",
    input: {
      orgId,
      person: personRef,
      role: z.enum(ORG_ROLES).optional(),
      name: z.string().optional(),
      disabled: z.boolean().optional().describe("true = sperren, false = entsperren"),
      expiresDays: z.number().int().min(1).max(3650).nullable().optional().describe("Zugang endet nach so vielen Tagen ab jetzt; null = unbefristet"),
    },
    action: "manage",
    async run(ctx, i) {
      const { orgId: oid, person, ...patch } = i as { orgId?: string; person: string; role?: string; name?: string; disabled?: boolean; expiresDays?: number | null };
      const org = await resolveOrg(ctx, oid);
      const m = await resolvePerson(ctx, org, person);
      const body = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      if (!Object.keys(body).length) throw httpError(400, "Nichts zu ändern");
      await ctx.api("PATCH", `/api/orgs/${org}/members/${m.id}`, body);
      // Gesperrte erscheinen weiter in der Liste, nur Abgelaufene nicht
      const after = (await members(ctx, org)).find((x) => x.id === m.id);
      return { json: after ?? { id: m.id, removed: true } };
    },
  },
  {
    name: "remove_member",
    title: "Mitglied entfernen",
    description: "Entfernt eine Person aus der Organisation samt Team-Mitgliedschaften und Freigaben in deren Projekten und Dateien. Das Konto bleibt bestehen. Vorher bestätigen lassen.",
    input: { orgId, person: personRef },
    action: "manage",
    destructive: true,
    async run(ctx, i) {
      const a = i as { orgId?: string; person: string };
      const org = await resolveOrg(ctx, a.orgId);
      const m = await resolvePerson(ctx, org, a.person);
      await ctx.api("DELETE", `/api/orgs/${org}/members/${m.id}`);
      return { json: { removed: { id: m.id, email: m.email, name: m.name } } };
    },
  },
  {
    name: "list_teams",
    title: "Teams auflisten",
    description: "Teams der Organisation mit Mitgliedern und Gruppen-Kennung des Anmeldedienstes (idpGroup: Mitgliedschaft folgt der Gruppe beim Anmelden bzw. per SCIM).",
    input: { orgId },
    async run(ctx, i) {
      const org = await resolveOrg(ctx, (i as { orgId?: string }).orgId);
      return { json: await ctx.api("GET", `/api/orgs/${org}/teams`) };
    },
  },
  {
    name: "create_team",
    title: "Team anlegen",
    description: "Legt ein Team an, optional mit Mitgliedern (ID oder E-Mail) und Gruppen-Kennung des Anmeldedienstes.",
    input: {
      orgId,
      name: z.string(),
      members: z.array(z.string()).optional().describe("Personen-IDs oder E-Mail-Adressen"),
      idpGroup: z.string().optional().describe("Gruppe beim Anmeldedienst (Entra-Objekt-ID, Keycloak-Gruppenname)"),
    },
    action: "manage",
    async run(ctx, i) {
      const a = i as { orgId?: string; name: string; members?: string[]; idpGroup?: string };
      const org = await resolveOrg(ctx, a.orgId);
      const list = a.members?.length ? await members(ctx, org) : [];
      const ids = await Promise.all((a.members ?? []).map(async (r) => (await resolvePerson(ctx, org, r, list)).id));
      const { id } = await ctx.api<{ id: string }>("POST", `/api/orgs/${org}/teams`, { name: a.name, ...(ids.length ? { members: ids } : {}), ...(a.idpGroup ? { idpGroup: a.idpGroup } : {}) });
      return { json: await resolveTeam(ctx, org, id) };
    },
  },
  {
    name: "update_team",
    title: "Team ändern",
    description: "Team umbenennen, Gruppen-Kennung setzen (null = keine) und Mitglieder hinzufügen, entfernen oder ganz ersetzen (Personen als ID oder E-Mail).",
    input: {
      orgId,
      team: z.string().describe("Team-ID oder Name"),
      name: z.string().optional(),
      idpGroup: z.string().nullable().optional(),
      addMembers: z.array(z.string()).optional(),
      removeMembers: z.array(z.string()).optional(),
      setMembers: z.array(z.string()).optional().describe("Ersetzt die Mitglieder vollständig"),
    },
    action: "manage",
    async run(ctx, i) {
      const a = i as { orgId?: string; team: string; name?: string; idpGroup?: string | null; addMembers?: string[]; removeMembers?: string[]; setMembers?: string[] };
      const org = await resolveOrg(ctx, a.orgId);
      const t = await resolveTeam(ctx, org, a.team);
      const body: Record<string, unknown> = {};
      if (a.name !== undefined) body["name"] = a.name;
      if (a.idpGroup !== undefined) body["idpGroup"] = a.idpGroup;
      if (a.setMembers || a.addMembers || a.removeMembers) {
        const list = await members(ctx, org);
        const ids = async (refs: string[] | undefined) => Promise.all((refs ?? []).map(async (r) => (await resolvePerson(ctx, org, r, list)).id));
        const next = new Set(a.setMembers ? await ids(a.setMembers) : t.members.map((m) => m.id));
        for (const id of await ids(a.addMembers)) next.add(id);
        for (const id of await ids(a.removeMembers)) next.delete(id);
        body["members"] = [...next];
      }
      if (!Object.keys(body).length) throw httpError(400, "Nichts zu ändern");
      await ctx.api("PATCH", `/api/teams/${t.id}`, body);
      return { json: await resolveTeam(ctx, org, t.id) };
    },
  },
  {
    name: "delete_team",
    title: "Team löschen",
    description: "Löscht ein Team und seine Projekt- und Dateifreigaben. Die Personen bleiben Mitglieder der Organisation. Vorher bestätigen lassen.",
    input: { orgId, team: z.string().describe("Team-ID oder Name") },
    action: "manage",
    destructive: true,
    async run(ctx, i) {
      const a = i as { orgId?: string; team: string };
      const org = await resolveOrg(ctx, a.orgId);
      const t = await resolveTeam(ctx, org, a.team);
      await ctx.api("DELETE", `/api/teams/${t.id}`);
      return { json: { deleted: { id: t.id, name: t.name } } };
    },
  },
  {
    name: "update_policy",
    title: "Richtlinien ändern",
    description: "Ändert Richtlinien der Organisation; nur angegebene Felder. Öffentliche Links und deren Höchstdauer, erlaubte Domains für Mitglieder und Gäste, Befristung von Gästen, Dateifreigaben, Aufbewahrung des Protokolls, Platzgrenze. Liefert die vollständigen Richtlinien.",
    input: { orgId, ...policyPatch.shape },
    action: "manage",
    async run(ctx, i) {
      const { orgId: oid, ...patch } = i as Record<string, unknown> & { orgId?: string };
      const org = await resolveOrg(ctx, oid);
      const body = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      if (!Object.keys(body).length) throw httpError(400, "Nichts zu ändern");
      return { json: await ctx.api("PATCH", `/api/orgs/${org}/policy`, body) };
    },
  },
  {
    name: "get_project_access",
    title: "Projektrechte lesen",
    description: "Projekte der Organisation mit Standardrolle und einzelnen Freigaben an Personen und Teams. Ohne projectId alle Projekte.",
    input: { orgId, projectId: z.string().optional() },
    async run(ctx, i) {
      const a = i as { orgId?: string; projectId?: string };
      const org = await resolveOrg(ctx, a.orgId);
      const projects = (await ctx.api<{ id: string; name: string; defaultRole?: string | null }[]>("GET", `/api/orgs/${org}/projects`))
        .filter((p) => !a.projectId || p.id === a.projectId);
      if (a.projectId && !projects.length) throw httpError(404, "Projekt nicht gefunden");
      return { json: await Promise.all(projects.map(async (p) => ({ ...p, grants: await ctx.api("GET", `/api/projects/${p.id}/grants`) }))) };
    },
  },
  {
    name: "set_project_access",
    title: "Projektrechte setzen",
    description: "Setzt oder entfernt die Rolle einer Person oder eines Teams in einem Projekt (viewer, commenter, developer, editor, admin; null entfernt). Andere Freigaben bleiben.",
    input: {
      orgId,
      projectId: z.string(),
      person: z.string().optional().describe("Personen-ID oder E-Mail"),
      team: z.string().optional().describe("Oder: Team-ID oder Name"),
      role: z.enum(["viewer", "commenter", "developer", "editor", "admin"]).nullable(),
    },
    action: "manage",
    async run(ctx, i) {
      const a = i as { orgId?: string; projectId: string; person?: string; team?: string; role: string | null };
      if (!!a.person === !!a.team) throw httpError(400, "Entweder person oder team angeben");
      const org = await resolveOrg(ctx, a.orgId);
      const subject = a.person
        ? { subjectType: "user" as const, subjectId: (await resolvePerson(ctx, org, a.person)).id }
        : { subjectType: "team" as const, subjectId: (await resolveTeam(ctx, org, a.team!)).id };
      const grants = await ctx.api<{ subjectType: "user" | "team"; subjectId: string; role: string }[]>("GET", `/api/projects/${a.projectId}/grants`);
      const next = grants.filter((g) => !(g.subjectType === subject.subjectType && g.subjectId === subject.subjectId)).map((g) => ({ subjectType: g.subjectType, subjectId: g.subjectId, role: g.role }));
      if (a.role) next.push({ ...subject, role: a.role });
      await ctx.api("PUT", `/api/projects/${a.projectId}/grants`, { grants: next });
      return { json: await ctx.api("GET", `/api/projects/${a.projectId}/grants`) };
    },
  },
  {
    name: "get_seats",
    title: "Plätze und Inaktivität",
    description: "Belegte Plätze, Grenze, Gäste und Personen ohne Anmeldung seit inactiveDays Tagen – Grundlage zum Aufräumen von Lizenzen.",
    input: { orgId, inactiveDays: z.number().int().min(1).max(3650).default(90) },
    async run(ctx, i) {
      const a = i as { orgId?: string; inactiveDays: number };
      const org = await resolveOrg(ctx, a.orgId);
      return { json: await ctx.api("GET", `/api/orgs/${org}/seats${q({ inactiveDays: a.inactiveDays })}`) };
    },
  },
  {
    name: "get_storage",
    title: "Speicherbelegung",
    description: "Speicher der Organisation: gesamt, je Projekt und die größten Dateien (aktueller Stand, Versionen, Bilder, ungesicherte Änderungen).",
    input: { orgId, fresh: z.boolean().default(false).describe("Neu berechnen statt zwischengespeichertem Stand") },
    async run(ctx, i) {
      const a = i as { orgId?: string; fresh: boolean };
      const org = await resolveOrg(ctx, a.orgId);
      return { json: await ctx.api("GET", `/api/orgs/${org}/storage${q({ fresh: a.fresh ? 1 : undefined })}`) };
    },
  },
  {
    name: "get_ai_usage",
    title: "KI-Verbrauch",
    description: "KI-Verbrauch der Organisation in einem Monat (Anfragen, Tokens, Kosten je Person und Anbieter) samt Budgets.",
    input: { orgId, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().describe("JJJJ-MM, Standard: aktueller Monat") },
    async run(ctx, i) {
      const a = i as { orgId?: string; month?: string };
      const org = await resolveOrg(ctx, a.orgId);
      return { json: await ctx.api("GET", `/api/orgs/${org}/ai/usage${q({ month: a.month })}`) };
    },
  },
  {
    name: "get_provisioning",
    title: "Bereitstellung (SCIM)",
    description: "SCIM-Endpunkt, Tokens (nur Name, Präfix, letzte Nutzung) und Zahl der bereitgestellten Personen und Teams. Tokens erzeugt nur die Oberfläche.",
    input: { orgId },
    async run(ctx, i) {
      const org = await resolveOrg(ctx, (i as { orgId?: string }).orgId);
      return { json: await ctx.api("GET", `/api/orgs/${org}/scim`) };
    },
  },
  {
    name: "query_audit",
    title: "Protokoll durchsuchen",
    description: "Protokoll der Organisation, neueste zuerst. Filter: action (genau, oder Präfix mit „.“/„*“ am Ende, z. B. „member.“), actor (Personen-ID oder E-Mail), target (Ziel-ID), from/to (Datum), text (Freitext). Weiterblättern mit before = kleinste id der vorigen Seite.",
    input: {
      orgId,
      action: z.string().optional(),
      actor: z.string().optional(),
      target: z.string().optional(),
      from: z.string().optional().describe("JJJJ-MM-TT oder ISO-Zeitpunkt"),
      to: z.string().optional(),
      text: z.string().optional(),
      limit: z.number().int().min(1).max(500).default(50),
      before: z.number().int().optional(),
    },
    async run(ctx, i) {
      const a = i as { orgId?: string; action?: string; actor?: string; target?: string; from?: string; to?: string; text?: string; limit: number; before?: number };
      const org = await resolveOrg(ctx, a.orgId);
      // Personen über E-Mail auch, wenn sie nicht mehr Mitglied sind: dann nur IDs
      const actor = a.actor && a.actor.includes("@") ? (await resolvePerson(ctx, org, a.actor)).id : a.actor;
      return { json: await ctx.api("GET", `/api/orgs/${org}/audit${q({ action: a.action, actor, target: a.target, from: a.from, to: a.to, q: a.text, limit: a.limit, before: a.before })}`) };
    },
  },
];
