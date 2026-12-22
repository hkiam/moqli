/**
 * Verwaltung: Organisation, Mitglieder, Teams, Projekte, Projektfreigaben und Protokoll.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { checkDomain, checkSeats, ipAllowed, loadPolicy, membershipExpiry, policyPatch, savePolicy } from "../policies.ts";
import { httpError, ORG_ROLES, roleAllows, type OrgRole, type Role } from "../access.ts";
import { normalizeEmail } from "../auth.ts";
import { HAS_MFA_SQL } from "../mfa.ts";
import type { Sql } from "../db.ts";
import { idParam, iso, parse, requireUser, type Services } from "../services.ts";

const orgParam = z.object({ orgId: z.uuid() });
const memberParam = z.object({ orgId: z.uuid(), userId: z.uuid() });
const projectRole = z.enum(["viewer", "commenter", "developer", "editor"]);

async function ownerCount(sql: Sql, orgId: string) {
  return (await sql.one<{ n: number }>("select count(*)::int as n from org_members where org_id = $1 and role = 'owner'", [orgId]))!.n;
}

export function orgRoutes(app: FastifyInstance, s: Services) {
  // ---- Organisation ----

  app.get("/api/orgs/:orgId", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    const role = await s.access.requireOrg(req.principal, orgId, "member");
    const o = await s.db.one<{ id: string; name: string; allow_public_links: boolean; created_at: Date }>("select * from orgs where id = $1", [orgId]);
    return { id: o!.id, name: o!.name, allowPublicLinks: o!.allow_public_links, createdAt: iso(o!.created_at), role };
  });

  app.patch("/api/orgs/:orgId", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const b = parse(z.object({ name: z.string().trim().min(1).max(100).optional(), allowPublicLinks: z.boolean().optional() }), req.body);
    await s.db.query("update orgs set name = coalesce($2, name), allow_public_links = coalesce($3, allow_public_links) where id = $1", [orgId, b.name ?? null, b.allowPublicLinks ?? null]);
    await s.audit(req.principal, { orgId, action: "org.updated", targetType: "org", targetId: orgId, data: b });
    return { ok: true };
  });

  // ---- Richtlinien ----

  app.get("/api/orgs/:orgId/policy", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    const role = await s.access.requireOrg(req.principal, orgId, "member");
    const { ipAllowlist, ...policy } = await loadPolicy(s.db, orgId);
    // Netzbereiche und die eigene Adresse nur für die Verwaltung (zum Prüfen, ob man sich aussperren würde)
    return role === "owner" || role === "admin" ? { ...policy, ipAllowlist, currentIp: req.ip } : policy;
  });

  app.patch("/api/orgs/:orgId/policy", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const b = parse(policyPatch, req.body);
    // Nicht selbst aussperren: die Adresse, von der gespeichert wird, muss in der neuen Liste liegen
    if (b.ipAllowlist?.length && !ipAllowed(b.ipAllowlist, req.ip)) {
      throw httpError(400, `Deine aktuelle Adresse ${req.ip} liegt in keinem der Bereiche – damit würdest du dich aussperren. Nimm sie oder ihr Netz mit in die Liste auf.`);
    }
    const next = await savePolicy(s.db, orgId, b);
    if (b.ipAllowlist) s.auth.forgetIpLists();
    await s.audit(req.principal, { orgId, action: "org.policy_updated", targetType: "org", targetId: orgId, data: b });
    return next;
  });

  // ---- Mitglieder ----

  app.get("/api/orgs/:orgId/members", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    const myRole = await s.access.requireOrg(req.principal, orgId, "member");
    const rows = await s.db.query<{ id: string; email: string; name: string; disabled: boolean; role: OrgRole; last_login_at: Date | null; has_password: boolean; identities: string[]; expires_at: Date | null; mfa: boolean }>(
      `select u.id, u.email, u.name, u.disabled, m.role, m.expires_at, u.last_login_at, u.password_hash is not null as has_password, ${HAS_MFA_SQL} as mfa,
              coalesce((select array_agg(provider) from identities i where i.user_id = u.id), '{}') as identities
       from org_members m join users u on u.id = m.user_id where m.org_id = $1 and (m.expires_at is null or m.expires_at > now()) order by u.name`, [orgId]);
    const admin = myRole === "owner" || myRole === "admin";
    // Mitglieder sehen Namen (für Freigaben und Erwähnungen), Administratoren alle Angaben
    return rows.map((r) => admin
      ? { id: r.id, email: r.email, name: r.name, role: r.role, disabled: r.disabled, lastLoginAt: iso(r.last_login_at), hasPassword: r.has_password, identities: r.identities, expiresAt: iso(r.expires_at), mfa: r.mfa }
      : { id: r.id, email: r.email, name: r.name, role: r.role });
  });

  /** Zugriffsübersicht einer Person: Projekte mit wirksamer Rolle und Herkunft, Dateifreigaben, Teams (nur Administration) */
  app.get("/api/orgs/:orgId/members/:userId/access", async (req) => {
    const { orgId, userId } = parse(z.object({ orgId: z.string().uuid(), userId: z.string().uuid() }), req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const r = await s.access.overview(userId, orgId);
    if (!r) throw httpError(404, "Person nicht gefunden");
    return r;
  });

  app.post("/api/orgs/:orgId/members", async (req, reply) => {
    const { orgId } = parse(orgParam, req.params);
    const myRole = await s.access.requireOrg(req.principal, orgId, "admin");
    const b = parse(z.object({
      email: z.string(), name: z.string().trim().max(100).default(""),
      role: z.enum(ORG_ROLES as [OrgRole, ...OrgRole[]]).default("member"),
      password: z.string().optional().describe("Leer lassen, wenn sich die Person nur per SSO anmeldet"),
      expiresDays: z.number().int().min(1).max(3650).optional().describe("Zugang endet nach so vielen Tagen (Gäste: Richtlinie als Höchstwert)"),
    }), req.body);
    if (b.role === "owner" && myRole !== "owner") throw httpError(403, "Nur Owner können weitere Owner ernennen.");
    const policy = await loadPolicy(s.db, orgId);
    checkDomain(policy, normalizeEmail(b.email), b.role);
    const expires = b.role === "owner" ? null : membershipExpiry(policy, b.role, b.expiresDays);
    const user = await s.db.tx(async (sql) => {
      const existing = await sql.one<{ id: string }>("select id from users where email = $1", [normalizeEmail(b.email)]);
      const u = existing ?? await s.auth.createUser(sql, { email: b.email, name: b.name, password: b.password || undefined });
      // abgelaufene Mitgliedschaft wird erneuert
      await sql.query("delete from org_members where org_id = $1 and user_id = $2 and expires_at is not null and expires_at <= now()", [orgId, u.id]);
      await checkSeats(sql, policy, orgId, b.role);
      const r = await sql.query("insert into org_members (org_id, user_id, role, expires_at) values ($1, $2, $3, $4) on conflict do nothing returning user_id", [orgId, u.id, b.role, expires]);
      if (!r.length) throw httpError(409, "Die Person ist bereits Mitglied.");
      return u;
    });
    await s.audit(req.principal, { orgId, action: "member.added", targetType: "user", targetId: user.id, data: { email: normalizeEmail(b.email), role: b.role, expiresAt: expires?.toISOString() } });
    reply.status(201);
    return { id: user.id };
  });

  app.patch("/api/orgs/:orgId/members/:userId", async (req) => {
    const { orgId, userId } = parse(memberParam, req.params);
    const myRole = await s.access.requireOrg(req.principal, orgId, "admin");
    const b = parse(z.object({
      role: z.enum(ORG_ROLES as [OrgRole, ...OrgRole[]]).optional(),
      disabled: z.boolean().optional(),
      name: z.string().trim().min(1).max(100).optional(),
      password: z.string().optional(),
      expiresDays: z.number().int().min(1).max(3650).nullable().optional().describe("Zugang endet nach so vielen Tagen ab jetzt; null = unbefristet (bei Gästen höchstens nach Richtlinie)"),
    }), req.body);
    const policy = await loadPolicy(s.db, orgId);
    await s.db.tx(async (sql) => {
      const m = await sql.one<{ role: OrgRole; email: string; disabled: boolean }>("select m.role, u.email, u.disabled from org_members m join users u on u.id = m.user_id where m.org_id = $1 and m.user_id = $2", [orgId, userId]);
      if (!m) throw httpError(404, "Mitglied nicht gefunden");
      const role = b.role ?? m.role;
      if (b.role && b.role !== m.role) checkDomain(policy, m.email, b.role);
      // Platz wird belegt: Gast wird Mitglied oder deaktiviertes Konto wird wieder aktiv
      if ((m.role === "guest" && role !== "guest" && !m.disabled) || (m.disabled && b.disabled === false && role !== "guest")) await checkSeats(sql, policy, orgId, role);
      if (b.expiresDays !== undefined || (b.role === "guest" && m.role !== "guest")) {
        if (role === "owner" && b.expiresDays) throw httpError(400, "Owner sind nicht befristet.");
        await sql.query("update org_members set expires_at = $3 where org_id = $1 and user_id = $2", [orgId, userId, role === "owner" ? null : membershipExpiry(policy, role, b.expiresDays)]);
      }
      if ((m.role === "owner" || b.role === "owner") && myRole !== "owner") throw httpError(403, "Nur Owner können Owner ändern.");
      if (m.role === "owner" && ((b.role && b.role !== "owner") || b.disabled) && (await ownerCount(sql, orgId)) <= 1) {
        throw httpError(409, "Die Organisation braucht mindestens einen Owner.");
      }
      if (b.disabled && userId === req.principal.user?.id) throw httpError(409, "Du kannst dich nicht selbst deaktivieren.");
      if (b.role) await sql.query("update org_members set role = $3 where org_id = $1 and user_id = $2", [orgId, userId, b.role]);
      if (b.disabled !== undefined || b.name) {
        await sql.query("update users set disabled = coalesce($2, disabled), name = coalesce($3, name) where id = $1", [userId, b.disabled ?? null, b.name ?? null]);
      }
      if (b.disabled) {
        await sql.query("delete from sessions where user_id = $1", [userId]);
      }
    });
    if (b.password) await s.auth.setPassword(userId, b.password);
    await s.audit(req.principal, { orgId, action: "member.updated", targetType: "user", targetId: userId, data: { ...b, password: b.password ? "neu gesetzt" : undefined } });
    return { ok: true };
  });

  app.delete("/api/orgs/:orgId/members/:userId", async (req, reply) => {
    const { orgId, userId } = parse(memberParam, req.params);
    const myRole = await s.access.requireOrg(req.principal, orgId, "admin");
    await s.db.tx(async (sql) => {
      const m = await sql.one<{ role: OrgRole }>("select role from org_members where org_id = $1 and user_id = $2", [orgId, userId]);
      if (!m) throw httpError(404, "Mitglied nicht gefunden");
      if (m.role === "owner" && myRole !== "owner") throw httpError(403, "Nur Owner können Owner entfernen.");
      if (m.role === "owner" && (await ownerCount(sql, orgId)) <= 1) throw httpError(409, "Die Organisation braucht mindestens einen Owner.");
      await sql.query("delete from org_members where org_id = $1 and user_id = $2", [orgId, userId]);
      await sql.query("delete from team_members where user_id = $1 and team_id in (select id from teams where org_id = $2)", [userId, orgId]);
      await sql.query("delete from project_grants where subject_type = 'user' and subject_id = $1 and project_id in (select id from projects where org_id = $2)", [userId, orgId]);
      await sql.query("delete from file_grants where subject_type = 'user' and subject_id = $1 and file_id in (select f.id from files f join projects p on p.id = f.project_id where p.org_id = $2)", [userId, orgId]);
    });
    await s.audit(req.principal, { orgId, action: "member.removed", targetType: "user", targetId: userId });
    reply.status(204);
  });

  // ---- Teams ----

  app.get("/api/orgs/:orgId/teams", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    const role = await s.access.requireOrg(req.principal, orgId, "member");
    if (role === "guest") throw httpError(403, "Gäste sehen keine Teams.");
    const teams = await s.db.query<{ id: string; name: string; idp_group: string | null; members: { id: string; name: string }[] }>(
      `select t.id, t.name, t.idp_group,
              coalesce(json_agg(json_build_object('id', u.id, 'name', u.name) order by u.name) filter (where u.id is not null), '[]') as members
       from teams t left join team_members tm on tm.team_id = t.id left join users u on u.id = tm.user_id
       where t.org_id = $1 group by t.id order by t.name`, [orgId]);
    return teams.map((t) => ({ id: t.id, name: t.name, idpGroup: t.idp_group, members: t.members }));
  });

  const teamBody = z.object({ name: z.string().trim().min(1).max(100).optional(), idpGroup: z.string().trim().max(200).nullable().optional(), members: z.array(z.uuid()).optional() });

  async function writeTeam(sql: Sql, orgId: string, teamId: string, b: z.infer<typeof teamBody>) {
    if (b.name !== undefined || b.idpGroup !== undefined) {
      await sql.query("update teams set name = coalesce($2, name), idp_group = case when $3 then $4 else idp_group end where id = $1",
        [teamId, b.name ?? null, b.idpGroup !== undefined, b.idpGroup || null]);
    }
    if (b.members) {
      await sql.query("delete from team_members where team_id = $1", [teamId]);
      await sql.query(`insert into team_members (team_id, user_id)
        select $1, m.user_id from org_members m where m.org_id = $2 and m.user_id = any($3::uuid[])`, [teamId, orgId, b.members]);
    }
  }

  app.post("/api/orgs/:orgId/teams", async (req, reply) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const b = parse(teamBody.extend({ name: z.string().trim().min(1).max(100) }), req.body);
    const id = randomUUID();
    await s.db.tx(async (sql) => {
      if (await sql.one("select 1 from teams where org_id = $1 and name = $2", [orgId, b.name])) throw httpError(409, "Ein Team mit diesem Namen gibt es schon.");
      await sql.query("insert into teams (id, org_id, name) values ($1, $2, $3)", [id, orgId, b.name]);
      await writeTeam(sql, orgId, id, b);
    });
    await s.audit(req.principal, { orgId, action: "team.created", targetType: "team", targetId: id, data: { name: b.name } });
    reply.status(201);
    return { id };
  });

  async function teamOrg(id: string) {
    const t = await s.db.one<{ org_id: string }>("select org_id from teams where id = $1", [id]);
    if (!t) throw httpError(404, "Team nicht gefunden");
    return t.org_id;
  }

  app.patch("/api/teams/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const orgId = await teamOrg(id);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const b = parse(teamBody, req.body);
    await s.db.tx((sql) => writeTeam(sql, orgId, id, b));
    await s.audit(req.principal, { orgId, action: "team.updated", targetType: "team", targetId: id, data: b });
    return { ok: true };
  });

  app.delete("/api/teams/:id", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const orgId = await teamOrg(id);
    await s.access.requireOrg(req.principal, orgId, "admin");
    await s.db.tx(async (sql) => {
      await sql.query("delete from project_grants where subject_type = 'team' and subject_id = $1", [id]);
      await sql.query("delete from file_grants where subject_type = 'team' and subject_id = $1", [id]);
      await sql.query("delete from teams where id = $1", [id]);
    });
    await s.audit(req.principal, { orgId, action: "team.deleted", targetType: "team", targetId: id });
    reply.status(204);
  });

  // ---- Projekte ----

  app.get("/api/orgs/:orgId/projects", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "member");
    // Entwürfe anderer Personen (Welle 11.2) erscheinen nicht in der Liste; die eigenen mit `draft: true`
    const rows = await s.db.query<{ id: string; name: string; description: string; default_role: Role | null; created_at: Date; file_count: number; protected: boolean; library_publish: string; protect_main: boolean; parent_id: string | null; draft_of: string | null }>(
      `select p.*, (select count(*)::int from files f where f.project_id = p.id and f.deleted_at is null) as file_count from projects p
       where p.org_id = $1 and p.deleted_at is null and (p.draft_of is null or p.draft_of = $2) order by p.name`, [orgId, req.principal.user?.id ?? null]);
    const roles = await s.access.projectRoles(req.principal.user, rows.map((r) => r.id));
    return rows.filter((r) => roles.has(r.id)).map((r) => ({
      id: r.id, name: r.name, description: r.description, defaultRole: r.default_role, createdAt: iso(r.created_at), fileCount: r.file_count, role: roles.get(r.id), protected: r.protected, libraryPublish: r.library_publish, protectMain: r.protect_main, parentId: r.parent_id,
      ...(r.draft_of ? { draft: true } : {}),
    }));
  });

  app.post("/api/orgs/:orgId/projects", async (req, reply) => {
    const { orgId } = parse(orgParam, req.params);
    const role = await s.access.requireOrg(req.principal, orgId, "member");
    if (role === "guest") throw httpError(403, "Gäste können keine Projekte anlegen.");
    if (req.principal.scopes && !req.principal.scopes.includes("write")) throw httpError(403, "Token ist nur zum Lesen berechtigt");
    const b = parse(z.object({ name: z.string().trim().min(1).max(100), description: z.string().max(2000).default(""), defaultRole: projectRole.nullable().default("viewer") }), req.body);
    const id = randomUUID();
    const user = requireUser(req);
    await s.db.tx(async (sql) => {
      await sql.query("insert into projects (id, org_id, name, description, default_role, created_by) values ($1, $2, $3, $4, $5, $6)", [id, orgId, b.name, b.description, b.defaultRole, user.id]);
      await sql.query("insert into project_grants (project_id, subject_type, subject_id, role, created_by) values ($1, 'user', $2, 'admin', $2)", [id, user.id]);
    });
    await s.audit(req.principal, { orgId, action: "project.created", targetType: "project", targetId: id, data: { name: b.name } });
    reply.status(201);
    return { id };
  });

  async function projectOrg(id: string) {
    const p = await s.db.one<{ org_id: string; name: string; description: string; default_role: Role | null; created_at: Date; protected: boolean; library_publish: string; protect_main: boolean; parent_id: string | null; draft_of: string | null }>("select * from projects where id = $1", [id]);
    if (!p) throw httpError(404, "Projekt nicht gefunden");
    return p;
  }

  app.get("/api/projects/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const role = await s.access.requireProject(req.principal, id, "read");
    const p = await projectOrg(id);
    return { id, orgId: p.org_id, name: p.name, description: p.description, defaultRole: p.default_role, createdAt: iso(p.created_at), role, protected: p.protected, libraryPublish: p.library_publish, protectMain: p.protect_main, parentId: p.parent_id, ...(p.draft_of ? { draft: true, draftOf: p.draft_of } : {}),
      parentName: p.parent_id ? (await s.db.one<{ name: string }>("select name from projects where id = $1 and deleted_at is null", [p.parent_id]))?.name ?? null : null };
  });

  /** „Warum hat X Zugriff?“ – ?user=<ID oder E-Mail>; Projekt-Admins für alle, sonst nur für sich selbst */
  async function explainFor(req: FastifyRequest, target: { projectId: string } | { fileId: string }, orgId: string, manage: boolean) {
    const q = parse(z.object({ user: z.string().min(1).max(300).optional() }), req.query);
    const me = requireUser(req);
    const u = !q.user ? { id: me.id } : await s.db.one<{ id: string }>(
      `select u.id from users u join org_members om on om.user_id = u.id and om.org_id = $2 where u.id::text = $1 or lower(u.email) = lower($1)`, [q.user, orgId]);
    if (!u) throw httpError(404, "Person nicht gefunden");
    if (u.id !== me.id && !manage) throw httpError(403, "Nur Projekt-Admins sehen, woher die Rechte anderer kommen.");
    const r = await s.access.explain(u.id, target);
    if (!r) throw httpError(404, "Nicht gefunden");
    return r;
  }

  app.get("/api/projects/:id/access/explain", async (req) => {
    const { id } = parse(idParam, req.params);
    const role = await s.access.requireProject(req.principal, id, "read");
    return explainFor(req, { projectId: id }, (await projectOrg(id)).org_id, roleAllows(role, "manage"));
  });

  app.get("/api/files/:id/access/explain", async (req) => {
    const { id } = parse(idParam, req.params);
    const f = await s.access.requireFile(req.principal, id, "read");
    return explainFor(req, { fileId: id }, f.orgId, roleAllows(f.role, "manage"));
  });

  app.patch("/api/projects/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireProject(req.principal, id, "manage");
    const { protected: prot, ...b } = parse(z.object({ name: z.string().trim().min(1).max(100).optional(), description: z.string().max(2000).optional(), defaultRole: projectRole.nullable().optional(), protected: z.boolean().optional(), libraryPublish: z.enum(["editors", "admins", "review"]).optional(), protectMain: z.boolean().optional() }), req.body);
    if (prot !== undefined) await s.trash.protectProject(req.principal, id, prot);
    await s.db.query(`update projects set name = coalesce($2, name), description = coalesce($3, description),
      default_role = case when $4 then $5 else default_role end, library_publish = coalesce($6, library_publish), protect_main = coalesce($7, protect_main) where id = $1`,
      [id, b.name ?? null, b.description ?? null, b.defaultRole !== undefined, b.defaultRole ?? null, b.libraryPublish ?? null, b.protectMain ?? null]);
    const p = await projectOrg(id);
    await s.audit(req.principal, { orgId: p.org_id, action: "project.updated", targetType: "project", targetId: id, data: b });
    return { ok: true };
  });

  // Löschen = Projekt samt Dateien in den Papierkorb; ?confirmName=<Name> prüft den Namen, ?inUse=1 bestätigt verwendete Bibliotheken
  app.delete("/api/projects/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const q = req.query as { confirmName?: string; inUse?: string };
    return s.trash.trashProject(req.principal, id, { confirmName: q.confirmName, inUse: q.inUse === "1" });
  });

  app.post("/api/projects/:id/restore", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.trash.restoreProject(req.principal, id);
  });

  app.delete("/api/projects/:id/purge", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.trash.purgeProject(req.principal, id);
    reply.status(204);
  });

  app.get("/api/orgs/:orgId/trash", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    return s.trash.list(req.principal, orgId);
  });

  app.get("/api/projects/:id/grants", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireProject(req.principal, id, "read");
    return s.db.query(`
      select g.subject_type as "subjectType", g.subject_id as "subjectId", g.role,
             coalesce(u.name, t.name) as name, u.email
      from project_grants g
      left join users u on g.subject_type = 'user' and u.id = g.subject_id
      left join teams t on g.subject_type = 'team' and t.id = g.subject_id
      where g.project_id = $1 order by g.subject_type, name`, [id]);
  });

  app.put("/api/projects/:id/grants", async (req) => {
    const { id } = parse(idParam, req.params);
    const myRole = await s.access.requireProject(req.principal, id, "manage");
    const b = parse(z.object({ grants: z.array(z.object({ subjectType: z.enum(["user", "team"]), subjectId: z.uuid(), role: z.enum(["viewer", "commenter", "developer", "editor", "admin"]) })) }), req.body);
    const p = await projectOrg(id);
    await s.db.tx(async (sql) => {
      // Nur Personen und Teams derselben Organisation
      for (const g of b.grants) {
        const ok = g.subjectType === "user"
          ? await sql.one("select 1 from org_members where org_id = $1 and user_id = $2", [p.org_id, g.subjectId])
          : await sql.one("select 1 from teams where org_id = $1 and id = $2", [p.org_id, g.subjectId]);
        if (!ok) throw httpError(400, `Unbekannte ${g.subjectType === "user" ? "Person" : "Team"}: ${g.subjectId}`);
      }
      // Entfernte löschen, bestehende behalten (wer wann geteilt hat, Welle 17.2), neue mit Herkunft anlegen
      const keep = b.grants.map((g) => `${g.subjectType}:${g.subjectId}`);
      await sql.query("delete from project_grants where project_id = $1 and not (subject_type || ':' || subject_id::text = any($2::text[]))", [id, keep]);
      for (const g of b.grants) {
        await sql.query("insert into project_grants (project_id, subject_type, subject_id, role, created_by, created_at) values ($1, $2, $3, $4, $5, now()) on conflict (project_id, subject_type, subject_id) do update set role = excluded.role",
          [id, g.subjectType, g.subjectId, g.role, req.principal.user?.id ?? null]);
      }
    });
    // Sich selbst aussperren verhindern (außer Org-Admins, die ohnehin Zugriff behalten)
    if (myRole !== "owner" && myRole !== "admin" && !(await s.access.projectRole(req.principal.user, id) === "admin")) {
      await s.db.query("insert into project_grants (project_id, subject_type, subject_id, role) values ($1, 'user', $2, 'admin') on conflict (project_id, subject_type, subject_id) do update set role = 'admin'", [id, req.principal.user!.id]);
    }
    await s.audit(req.principal, { orgId: p.org_id, action: "project.grants_updated", targetType: "project", targetId: id, data: b.grants });
    return { ok: true };
  });

  // ---- Protokoll ----

  /**
   * Protokoll der Organisation mit Filtern: action (genau oder Präfix mit „.“ am Ende bzw. „*“), actor (Personen-ID),
   * target (Ziel-ID), from/to (ISO-Datum), q (Freitext in Aktion, Ziel und Daten). format=csv|jsonl liefert den
   * Export (bis 100 000 Einträge, ältester zuerst nicht – neueste zuerst), sonst Seiten mit before.
   */
  app.get<{ Querystring: Record<string, string | undefined> }>("/api/orgs/:orgId/audit", async (req, reply) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const q = parse(z.object({
      limit: z.coerce.number().int().min(1).max(500).default(100), before: z.coerce.number().int().optional(),
      action: z.string().max(100).optional(), actor: z.uuid().optional(), target: z.string().max(200).optional(),
      from: z.iso.datetime({ offset: true }).or(z.iso.date()).optional(), to: z.iso.datetime({ offset: true }).or(z.iso.date()).optional(),
      q: z.string().max(200).optional(), format: z.enum(["json", "csv", "jsonl"]).default("json"),
    }), req.query);
    const action = q.action?.replace(/\*$/, "");
    const prefix = !!q.action && (q.action.endsWith(".") || q.action.endsWith("*"));
    const exporting = q.format !== "json";
    const rows = await s.db.query<{ id: number; actor_id: string | null; actor_name: string | null; actor_email: string | null; actor_via: string; action: string; target_type: string | null; target_id: string | null; data: unknown; at: Date }>(
      `select a.*, u.name as actor_name, u.email as actor_email from audit_log a left join users u on u.id = a.actor_id
       where (a.org_id = $1 or (a.org_id is null and a.actor_id in (select user_id from org_members where org_id = $1)))
         and ($3::bigint is null or a.id < $3::bigint)
         and ($4::text is null or (case when $5 then a.action like $4 || '%' else a.action = $4 end))
         and ($6::uuid is null or a.actor_id = $6::uuid)
         and ($7::text is null or a.target_id = $7)
         and ($8::timestamptz is null or a.at >= $8::timestamptz)
         and ($9::timestamptz is null or a.at < $9::timestamptz)
         and ($10::text is null or a.action ilike '%' || $10 || '%' or coalesce(a.target_id, '') ilike '%' || $10 || '%' or coalesce(a.data::text, '') ilike '%' || $10 || '%')
       order by a.id desc limit $2`,
      [orgId, exporting ? 100_000 : q.limit, q.before ?? null, action ?? null, prefix, q.actor ?? null, q.target ?? null, q.from ?? null, endOf(q.to), q.q ?? null]);
    const out = rows.map((r) => ({ id: r.id, at: iso(r.at)!, actor: r.actor_id ? { id: r.actor_id, name: r.actor_name, email: r.actor_email } : null, via: r.actor_via, action: r.action, targetType: r.target_type, targetId: r.target_id, data: r.data }));
    if (!exporting) return out;
    await s.audit(req.principal, { orgId, action: "audit.exported", targetType: "org", targetId: orgId, data: { format: q.format, rows: out.length, filter: { action: q.action, actor: q.actor, target: q.target, from: q.from, to: q.to, q: q.q } } });
    const stamp = new Date().toISOString().slice(0, 10);
    if (q.format === "jsonl") {
      return reply.type("application/x-ndjson; charset=utf-8").header("content-disposition", `attachment; filename="moqli-protokoll-${stamp}.jsonl"`).send(out.map((r) => JSON.stringify(r)).join("\n") + (out.length ? "\n" : ""));
    }
    const cell = (v: unknown) => { const t = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v); return /[",\n\r;]/.test(t) || /^[=+\-@]/.test(t) ? `"${(/^[=+\-@]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"` : t; };
    const csv = [["id", "zeit", "person", "e-mail", "über", "aktion", "zieltyp", "ziel", "daten"].join(","),
      ...out.map((r) => [r.id, r.at, r.actor?.name, r.actor?.email, r.via, r.action, r.targetType, r.targetId, r.data].map(cell).join(","))].join("\r\n");
    return reply.type("text/csv; charset=utf-8").header("content-disposition", `attachment; filename="moqli-protokoll-${stamp}.csv"`).send(`\ufeff${csv}\r\n`);
  });
}

/** Bis-Datum ohne Uhrzeit gilt bis Tagesende */
function endOf(to: string | undefined): string | null {
  if (!to) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(to) ? new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString() : to;
}
