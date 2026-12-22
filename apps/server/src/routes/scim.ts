/**
 * Bereitstellung über SCIM 2.0 (RFC 7643/7644), z. B. aus Microsoft Entra ID, Okta oder Keycloak.
 *
 * - Endpunkt `/scim/v2`, Anmeldung mit einem Token der Organisation (Verwaltung → Bereitstellung)
 * - Users ↔ Mitglieder der Organisation: Anlegen (Rolle „member“, Domains und Plätze nach Richtlinie),
 *   Ändern (Name, E-Mail, aktiv), Löschen entfernt die Mitgliedschaft samt Team- und Freigaben
 * - Groups ↔ Teams: `externalId` ist die Gruppen-ID des Verzeichnisses und landet in `idp_group`, damit der
 *   Gruppenabgleich bei der OIDC-Anmeldung dieselben Teams trifft; Mitglieder per PATCH hinzufügen/entfernen
 * - Filter `attr eq "wert"` (userName, externalId, emails.value, displayName, id), Seiten über startIndex/count
 *
 * Vorhandene Mitglieder und Teams mit gleicher E-Mail bzw. gleichem Namen werden übernommen statt doppelt angelegt.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ANONYMOUS, httpError, type OrgRole } from "../access.ts";
import { normalizeEmail, sha256 } from "../auth.ts";
import type { Sql } from "../db.ts";
import { checkDomain, checkSeats, loadPolicy } from "../policies.ts";
import { baseUrl, iso, parse, type Services } from "../services.ts";

const USER = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP = "urn:ietf:params:scim:schemas:core:2.0:Group";
const LIST = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
const MAX_RESULTS = 200;

class ScimError extends Error {
  constructor(readonly status: number, message: string, readonly scimType?: string) { super(message); }
}

type Json = Record<string, unknown>;
interface UserRow { id: string; email: string; name: string; disabled: boolean; role: OrgRole; scim_external_id: string | null; created_at: Date }
interface GroupRow { id: string; name: string; idp_group: string | null; created_at: Date }

/** SCIM-Wahrheitswerte kommen auch als Text („False“ bei Entra ID) */
const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : typeof v === "string" && /^(true|false)$/i.test(v) ? v.toLowerCase() === "true" : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Einfacher Filter `attribut eq "wert"` – mehr braucht die Bereitstellung der gängigen Verzeichnisse nicht */
export function parseFilter(f: string | undefined): { attr: string; value: string } | undefined {
  if (!f?.trim()) return undefined;
  const m = /^\s*([\w.:[\]" ]+?)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(f);
  if (!m) throw new ScimError(400, `Filter wird nicht unterstützt: ${f}`, "invalidFilter");
  return { attr: m[1]!.toLowerCase().replace(/\[type eq "\w+"\]/, "").replace(/\s+/g, ""), value: m[2]!.replace(/\\(.)/g, "$1") };
}

export function scimRoutes(app: FastifyInstance, s: Services) {
  // ---------- Verwaltung der Tokens (angemeldete Admins der Organisation) ----------
  const orgParam = z.object({ orgId: z.uuid() });

  app.get("/api/orgs/:orgId/scim", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const tokens = await s.db.query<{ id: string; name: string; prefix: string; created_at: Date; last_used_at: Date | null; created_by: string | null }>(
      `select t.id, t.name, t.prefix, t.created_at, t.last_used_at, u.name as created_by from scim_tokens t left join users u on u.id = t.created_by
        where t.org_id = $1 order by t.created_at desc`, [orgId]);
    const users = await s.db.one<{ n: number }>("select count(*)::int as n from org_members where org_id = $1 and scim_managed", [orgId]);
    const groups = await s.db.one<{ n: number }>("select count(*)::int as n from teams where org_id = $1 and scim_managed", [orgId]);
    return {
      endpoint: `${baseUrl(s, req)}/scim/v2`,
      tokens: tokens.map((t) => ({ id: t.id, name: t.name, prefix: t.prefix, createdAt: iso(t.created_at), lastUsedAt: iso(t.last_used_at), createdBy: t.created_by })),
      users: users?.n ?? 0, groups: groups?.n ?? 0,
    };
  });

  app.post("/api/orgs/:orgId/scim/tokens", async (req, reply) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(100) }), req.body);
    const id = randomUUID();
    const token = `mqs_${randomBytes(30).toString("base64url")}`;
    await s.db.query("insert into scim_tokens (id, org_id, name, token_hash, prefix, created_by) values ($1, $2, $3, $4, $5, $6)",
      [id, orgId, name, sha256(token), token.slice(0, 10), req.principal.user?.id ?? null]);
    await s.audit(req.principal, { orgId, action: "scim.token_created", targetType: "scim_token", targetId: id, data: { name } });
    reply.status(201);
    return { id, name, token, prefix: token.slice(0, 10) };
  });

  app.delete("/api/orgs/:orgId/scim/tokens/:id", async (req, reply) => {
    const { orgId, id } = parse(z.object({ orgId: z.uuid(), id: z.uuid() }), req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const r = await s.db.one<{ name: string }>("delete from scim_tokens where id = $1 and org_id = $2 returning name", [id, orgId]);
    if (!r) throw httpError(404, "Token nicht gefunden");
    await s.audit(req.principal, { orgId, action: "scim.token_revoked", targetType: "scim_token", targetId: id, data: { name: r.name } });
    reply.status(204);
  });

  // ---------- SCIM-Endpunkt ----------
  void app.register(async (scim) => {
    scim.addContentTypeParser(["application/scim+json"], { parseAs: "string" }, (_req, body, done) => {
      try { done(null, body ? JSON.parse(String(body)) : {}); } catch { done(new ScimError(400, "Ungültiges JSON", "invalidSyntax")); }
    });
    scim.setErrorHandler((err: Error & { statusCode?: number; status?: number; scimType?: string }, req, reply) => {
      const status = err instanceof ScimError ? err.status : err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
      if (status >= 500) req.log.error(err);
      void reply.status(status).header("content-type", "application/scim+json").send({
        schemas: [ERROR], status: String(status), detail: status >= 500 ? "Interner Fehler" : err.message,
        ...(err.scimType ? { scimType: err.scimType } : status === 409 ? { scimType: "uniqueness" } : {}),
      });
    });
    scim.addHook("onSend", async (_req, reply, payload) => {
      if (reply.getHeader("content-type")?.toString().startsWith("application/json")) reply.header("content-type", "application/scim+json; charset=utf-8");
      return payload;
    });

    /** Organisation aus dem Token */
    const orgOf = async (req: FastifyRequest): Promise<string> => {
      const bearer = req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
      if (!bearer) throw new ScimError(401, "Token fehlt (Authorization: Bearer mqs_…)");
      const t = await s.db.one<{ id: string; org_id: string; last_used_at: Date | null }>("select id, org_id, last_used_at from scim_tokens where token_hash = $1", [sha256(bearer)]);
      if (!t) throw new ScimError(401, "Ungültiges Token");
      if (!t.last_used_at || Date.now() - new Date(t.last_used_at).getTime() > 60_000) await s.db.query("update scim_tokens set last_used_at = now() where id = $1", [t.id]);
      return t.org_id;
    };
    const base = (req: FastifyRequest) => `${baseUrl(s, req)}/scim/v2`;
    const audit = (orgId: string, action: string, targetType: string, targetId: string, data?: unknown) =>
      s.audit({ ...ANONYMOUS, via: "system" }, { orgId, action, targetType, targetId, data: { via: "scim", ...(data as object | undefined) } });

    // --- Darstellung ---
    const userRes = (u: UserRow, b: string): Json => ({
      schemas: [USER], id: u.id, ...(u.scim_external_id ? { externalId: u.scim_external_id } : {}),
      userName: u.email, displayName: u.name, name: { formatted: u.name },
      emails: [{ value: u.email, type: "work", primary: true }], active: !u.disabled,
      meta: { resourceType: "User", created: iso(u.created_at), lastModified: iso(u.created_at), location: `${b}/Users/${u.id}` },
    });
    const groupRes = async (sql: Sql, g: GroupRow, b: string, withMembers = true): Promise<Json> => {
      const members = withMembers ? await sql.query<{ id: string; name: string }>(
        "select u.id, u.name from team_members tm join users u on u.id = tm.user_id where tm.team_id = $1 order by u.name", [g.id]) : [];
      return {
        schemas: [GROUP], id: g.id, displayName: g.name, ...(g.idp_group ? { externalId: g.idp_group } : {}),
        ...(withMembers ? { members: members.map((m) => ({ value: m.id, display: m.name, $ref: `${b}/Users/${m.id}` })) } : {}),
        meta: { resourceType: "Group", created: iso(g.created_at), lastModified: iso(g.created_at), location: `${b}/Groups/${g.id}` },
      };
    };
    const USER_SELECT = `select u.id, u.email, u.name, u.disabled, m.role, m.scim_external_id, u.created_at
      from org_members m join users u on u.id = m.user_id where m.org_id = $1`;
    const getUser = async (sql: Sql, orgId: string, id: string) => {
      if (!z.uuid().safeParse(id).success) throw new ScimError(404, "Benutzer nicht gefunden");
      const u = await sql.one<UserRow>(`${USER_SELECT} and u.id = $2`, [orgId, id]);
      if (!u) throw new ScimError(404, "Benutzer nicht gefunden");
      return u;
    };
    const getGroup = async (sql: Sql, orgId: string, id: string) => {
      if (!z.uuid().safeParse(id).success) throw new ScimError(404, "Gruppe nicht gefunden");
      const g = await sql.one<GroupRow>("select id, name, idp_group, created_at from teams where org_id = $1 and id = $2", [orgId, id]);
      if (!g) throw new ScimError(404, "Gruppe nicht gefunden");
      return g;
    };
    const page = (q: { startIndex?: string; count?: string }) => {
      const start = Math.max(1, Number(q.startIndex) || 1);
      const count = q.count !== undefined ? Math.min(MAX_RESULTS, Math.max(0, Number(q.count) || 0)) : 100;
      return { start, count };
    };
    const list = (total: number, start: number, items: Json[]) => ({ schemas: [LIST], totalResults: total, startIndex: start, itemsPerPage: items.length, Resources: items });

    // --- Erkennung ---
    scim.get("/ServiceProviderConfig", async () => ({
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
      documentationUri: "https://datatracker.ietf.org/doc/html/rfc7644",
      patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: MAX_RESULTS }, changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false },
      authenticationSchemes: [{ type: "oauthbearertoken", name: "Bearer-Token", description: "Token der Organisation aus der Moqli-Verwaltung", primary: true }],
    }));
    scim.get("/ResourceTypes", async (req) => list(2, 1, [
      { schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], id: "User", name: "User", endpoint: "/Users", schema: USER, meta: { resourceType: "ResourceType", location: `${base(req)}/ResourceTypes/User` } },
      { schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], id: "Group", name: "Group", endpoint: "/Groups", schema: GROUP, meta: { resourceType: "ResourceType", location: `${base(req)}/ResourceTypes/Group` } },
    ]));
    scim.get("/Schemas", async () => {
      const attr = (name: string, type = "string", extra: Json = {}) => ({ name, type, multiValued: false, required: false, caseExact: false, mutability: "readWrite", returned: "default", uniqueness: "none", ...extra });
      return list(2, 1, [
        { id: USER, name: "User", attributes: [attr("userName", "string", { required: true, uniqueness: "server" }), attr("displayName"), attr("externalId"), attr("active", "boolean"), attr("emails", "complex", { multiValued: true }), attr("name", "complex")] },
        { id: GROUP, name: "Group", attributes: [attr("displayName", "string", { required: true }), attr("externalId"), attr("members", "complex", { multiValued: true })] },
      ]);
    });

    // --- Users ---
    scim.get("/Users", async (req) => {
      const orgId = await orgOf(req);
      const q = req.query as { filter?: string; startIndex?: string; count?: string };
      const f = parseFilter(q.filter);
      const where: Record<string, string> = { username: "lower(u.email) = lower($2)", "emails.value": "lower(u.email) = lower($2)", emails: "lower(u.email) = lower($2)", externalid: "m.scim_external_id = $2", id: "u.id::text = $2" };
      if (f && !where[f.attr]) throw new ScimError(400, `Nach „${f.attr}“ kann nicht gefiltert werden`, "invalidFilter");
      const rows = await s.db.query<UserRow>(`${USER_SELECT}${f ? ` and ${where[f.attr]}` : ""} order by u.created_at, u.id`, f ? [orgId, f.value] : [orgId]);
      const { start, count } = page(q);
      return list(rows.length, start, rows.slice(start - 1, start - 1 + count).map((u) => userRes(u, base(req))));
    });

    scim.get("/Users/:id", async (req) => {
      const orgId = await orgOf(req);
      return userRes(await getUser(s.db, orgId, (req.params as { id: string }).id), base(req));
    });

    /** Felder aus einer SCIM-Darstellung (auch aus PATCH-Werten mit Pfaden wie „name.givenName“) */
    interface UserFields { email?: string; name?: string; given?: string; family?: string; active?: boolean; externalId?: string | null }
    const userFields = (v: Json, out: UserFields = {}): UserFields => {
      for (const [k0, val] of Object.entries(v)) {
        const k = k0.toLowerCase();
        if (k === "username" && str(val)) out.email = str(val);
        else if (k === "displayname" && str(val)) out.name = str(val);
        else if (k === "active") { const b = bool(val); if (b !== undefined) out.active = b; }
        else if (k === "externalid") out.externalId = str(val) ?? null;
        else if (k === "name" && val && typeof val === "object") {
          const n = val as Json;
          if (str(n["formatted"])) out.name ??= str(n["formatted"]);
          if (str(n["givenName"])) out.given = str(n["givenName"]);
          if (str(n["familyName"])) out.family = str(n["familyName"]);
        } else if (k === "name.givenname" && str(val)) out.given = str(val);
        else if (k === "name.familyname" && str(val)) out.family = str(val);
        else if (k === "name.formatted" && str(val)) out.name = str(val);
        else if (/^emails(\[type eq "\w+"\])?\.value$/.test(k)) { if (str(val) && !out.email) out.email = str(val); }
        else if ((k === "emails" || k.startsWith("emails[")) && !out.email) {
          const list = (Array.isArray(val) ? val : [val]) as Json[];
          const e = list.find((x) => x?.["primary"] === true) ?? list[0];
          if (str(e?.["value"])) out.email = str(e!["value"]);
        }
      }
      return out;
    };
    const fullName = (f: UserFields, current?: string) => f.name ?? ([f.given, f.family].filter(Boolean).join(" ") || current);

    const ownerCount = async (sql: Sql, orgId: string) => (await sql.one<{ n: number }>("select count(*)::int as n from org_members m join users u on u.id = m.user_id where m.org_id = $1 and m.role = 'owner' and not u.disabled", [orgId]))?.n ?? 0;

    /** Änderungen an einem Mitglied anwenden (gemeinsam für PUT und PATCH) */
    const applyUser = async (sql: Sql, orgId: string, u: UserRow, f: UserFields) => {
      const policy = await loadPolicy(sql, orgId);
      if (f.email !== undefined) {
        const email = normalizeEmail(f.email);
        if (email !== u.email) {
          if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new ScimError(400, "userName muss eine E-Mail-Adresse sein", "invalidValue");
          if (await sql.one("select 1 from users where email = $1", [email])) throw new ScimError(409, "Diese E-Mail-Adresse ist bereits vergeben");
          checkDomain(policy, email, u.role);
          await sql.query("update users set email = $2 where id = $1", [u.id, email]);
        }
      }
      const name = fullName(f);
      if (name && name !== u.name) await sql.query("update users set name = $2 where id = $1", [u.id, name.trim().slice(0, 200)]);
      if (f.externalId !== undefined) await sql.query("update org_members set scim_external_id = $3 where org_id = $1 and user_id = $2", [orgId, u.id, f.externalId]);
      if (f.active !== undefined && f.active === u.disabled) {
        if (!f.active) {
          if (u.role === "owner" && (await ownerCount(sql, orgId)) <= 1) throw new ScimError(409, "Der letzte Owner der Organisation kann nicht deaktiviert werden", "mutability");
          await sql.query("update users set disabled = true where id = $1", [u.id]);
          await sql.query("delete from sessions where user_id = $1", [u.id]);
        } else {
          await checkSeats(sql, policy, orgId, u.role);
          await sql.query("update users set disabled = false where id = $1", [u.id]);
        }
      }
      await sql.query("update org_members set scim_managed = true where org_id = $1 and user_id = $2", [orgId, u.id]);
    };

    scim.post("/Users", async (req, reply) => {
      const orgId = await orgOf(req);
      const f = userFields((req.body ?? {}) as Json);
      const raw = f.email ?? "";
      if (!raw.includes("@")) throw new ScimError(400, "userName bzw. E-Mail fehlt oder ist keine E-Mail-Adresse", "invalidValue");
      const email = normalizeEmail(raw);
      const { user, adopted } = await s.db.tx(async (sql) => {
        const existing = await sql.one<{ id: string }>("select id from users where email = $1", [email]);
        if (existing) {
          const m = await sql.one<{ scim_managed: boolean }>("select scim_managed from org_members where org_id = $1 and user_id = $2", [orgId, existing.id]);
          if (m?.scim_managed) throw new ScimError(409, "Benutzer ist bereits bereitgestellt");
          if (!m) {
            const policy = await loadPolicy(sql, orgId);
            checkDomain(policy, email, "member");
            if (f.active !== false) await checkSeats(sql, policy, orgId, "member");
            await sql.query("insert into org_members (org_id, user_id, role) values ($1, $2, 'member')", [orgId, existing.id]);
          }
          const u = await getUser(sql, orgId, existing.id);
          const { email: _same, ...rest } = f;
          await applyUser(sql, orgId, u, rest);
          return { user: await getUser(sql, orgId, existing.id), adopted: true };
        }
        const policy = await loadPolicy(sql, orgId);
        checkDomain(policy, email, "member");
        if (f.active !== false) await checkSeats(sql, policy, orgId, "member");
        const created = await s.auth.createUser(sql, { email, name: fullName(f) ?? email });
        await sql.query("insert into org_members (org_id, user_id, role, scim_managed, scim_external_id) values ($1, $2, 'member', true, $3)", [orgId, created.id, f.externalId ?? null]);
        if (f.active === false) await sql.query("update users set disabled = true where id = $1", [created.id]);
        return { user: await getUser(sql, orgId, created.id), adopted: false };
      });
      await audit(orgId, adopted ? "scim.user_linked" : "scim.user_created", "user", user.id, { email: user.email, active: !user.disabled });
      reply.status(201).header("location", `${base(req)}/Users/${user.id}`);
      return userRes(user, base(req));
    });

    scim.put("/Users/:id", async (req) => {
      const orgId = await orgOf(req);
      const id = (req.params as { id: string }).id;
      const f = userFields((req.body ?? {}) as Json);
      const user = await s.db.tx(async (sql) => {
        const u = await getUser(sql, orgId, id);
        // Ersetzen: ohne „active“ gilt aktiv, ohne externalId wird sie entfernt
        await applyUser(sql, orgId, u, { active: true, externalId: null, ...f });
        return getUser(sql, orgId, id);
      });
      await audit(orgId, "scim.user_updated", "user", id, { active: !user.disabled });
      return userRes(user, base(req));
    });

    scim.patch("/Users/:id", async (req) => {
      const orgId = await orgOf(req);
      const id = (req.params as { id: string }).id;
      const ops = patchOps(req.body);
      const user = await s.db.tx(async (sql) => {
        const u = await getUser(sql, orgId, id);
        const f: UserFields = {};
        for (const op of ops) {
          if (op.op === "remove") { if (op.path?.toLowerCase() === "externalid") f.externalId = null; continue; }
          if (op.path) userFields({ [op.path]: op.value }, f);
          else if (op.value && typeof op.value === "object") userFields(op.value as Json, f);
        }
        if (f.given !== undefined || f.family !== undefined) {
          // nur ein Namensteil geändert: den anderen aus dem bisherigen Namen nehmen
          const [first, ...rest] = u.name.split(" ");
          f.name ??= [f.given ?? first, f.family ?? rest.join(" ")].filter(Boolean).join(" ");
        }
        await applyUser(sql, orgId, u, f);
        return getUser(sql, orgId, id);
      });
      await audit(orgId, "scim.user_updated", "user", id, { active: !user.disabled });
      return userRes(user, base(req));
    });

    scim.delete("/Users/:id", async (req, reply) => {
      const orgId = await orgOf(req);
      const id = (req.params as { id: string }).id;
      await s.db.tx(async (sql) => {
        const u = await getUser(sql, orgId, id);
        if (u.role === "owner" && (await ownerCount(sql, orgId)) <= 1) throw new ScimError(409, "Der letzte Owner der Organisation kann nicht entfernt werden", "mutability");
        await sql.query("delete from org_members where org_id = $1 and user_id = $2", [orgId, id]);
        await sql.query("delete from team_members where user_id = $1 and team_id in (select id from teams where org_id = $2)", [id, orgId]);
        await sql.query("delete from project_grants where subject_type = 'user' and subject_id = $1 and project_id in (select id from projects where org_id = $2)", [id, orgId]);
        await sql.query("delete from file_grants where subject_type = 'user' and subject_id = $1 and file_id in (select f.id from files f join projects p on p.id = f.project_id where p.org_id = $2)", [id, orgId]);
        await sql.query("delete from sessions where user_id = $1", [id]);
      });
      await audit(orgId, "scim.user_removed", "user", id);
      reply.status(204);
    });

    // --- Groups ---
    scim.get("/Groups", async (req) => {
      const orgId = await orgOf(req);
      const q = req.query as { filter?: string; startIndex?: string; count?: string; excludedAttributes?: string; attributes?: string };
      const f = parseFilter(q.filter);
      const where: Record<string, string> = { displayname: "lower(name) = lower($2)", externalid: "idp_group = $2", id: "id::text = $2" };
      if (f && !where[f.attr]) throw new ScimError(400, `Nach „${f.attr}“ kann nicht gefiltert werden`, "invalidFilter");
      const rows = await s.db.query<GroupRow>(`select id, name, idp_group, created_at from teams where org_id = $1${f ? ` and ${where[f.attr]}` : ""} order by created_at, id`, f ? [orgId, f.value] : [orgId]);
      const { start, count } = page(q);
      const withMembers = !/\bmembers\b/i.test(q.excludedAttributes ?? "") && (!q.attributes || /\bmembers\b/i.test(q.attributes));
      const items = await Promise.all(rows.slice(start - 1, start - 1 + count).map((g) => groupRes(s.db, g, base(req), withMembers)));
      return list(rows.length, start, items);
    });

    scim.get("/Groups/:id", async (req) => {
      const orgId = await orgOf(req);
      const q = req.query as { excludedAttributes?: string };
      return groupRes(s.db, await getGroup(s.db, orgId, (req.params as { id: string }).id), base(req), !/\bmembers\b/i.test(q.excludedAttributes ?? ""));
    });

    /** Nur Mitglieder der Organisation dürfen in Teams */
    const memberIds = async (sql: Sql, orgId: string, values: unknown): Promise<string[]> => {
      const ids = ((Array.isArray(values) ? values : values ? [values] : []) as Json[]).map((m) => str(m?.["value"]) ?? "").filter(Boolean);
      if (!ids.length) return [];
      const valid = ids.filter((id) => z.uuid().safeParse(id).success);
      const found = valid.length ? await sql.query<{ user_id: string }>("select user_id from org_members where org_id = $1 and user_id = any($2::uuid[])", [orgId, valid]) : [];
      const ok = new Set(found.map((r) => r.user_id));
      const bad = ids.filter((id) => !ok.has(id));
      if (bad.length) throw new ScimError(400, `Unbekannte Mitglieder: ${bad.slice(0, 5).join(", ")}`, "invalidValue");
      return [...ok];
    };
    const addMembers = async (sql: Sql, teamId: string, ids: string[]) => {
      if (ids.length) await sql.query("insert into team_members (team_id, user_id) select $1, unnest($2::uuid[]) on conflict do nothing", [teamId, ids]);
    };
    const rename = async (sql: Sql, orgId: string, teamId: string, name: string) => {
      const n = name.trim().slice(0, 100);
      if (!n) throw new ScimError(400, "displayName fehlt", "invalidValue");
      if (await sql.one("select 1 from teams where org_id = $1 and lower(name) = lower($2) and id <> $3", [orgId, n, teamId])) throw new ScimError(409, `Ein Team „${n}“ gibt es schon`);
      await sql.query("update teams set name = $2 where id = $1", [teamId, n]);
    };

    scim.post("/Groups", async (req, reply) => {
      const orgId = await orgOf(req);
      const b = (req.body ?? {}) as Json;
      const name = str(b["displayName"])?.trim();
      if (!name) throw new ScimError(400, "displayName fehlt", "invalidValue");
      const externalId = str(b["externalId"]) ?? null;
      const { group, adopted } = await s.db.tx(async (sql) => {
        // vorhandenes Team übernehmen: gleiche Verzeichnis-Gruppe (aus der OIDC-Zuordnung) oder gleicher Name
        let t = externalId ? await sql.one<GroupRow & { scim_managed: boolean }>("select id, name, idp_group, created_at, scim_managed from teams where org_id = $1 and idp_group = $2", [orgId, externalId]) : undefined;
        t ??= await sql.one<GroupRow & { scim_managed: boolean }>("select id, name, idp_group, created_at, scim_managed from teams where org_id = $1 and lower(name) = lower($2)", [orgId, name]);
        if (t?.scim_managed) throw new ScimError(409, `Die Gruppe „${name}“ ist bereits bereitgestellt`);
        const ids = await memberIds(sql, orgId, b["members"]);
        let id = t?.id;
        if (t) {
          await sql.query("update teams set scim_managed = true, idp_group = coalesce($2, idp_group) where id = $1", [t.id, externalId]);
          if (t.name !== name) await rename(sql, orgId, t.id, name);
        } else {
          id = randomUUID();
          await sql.query("insert into teams (id, org_id, name, idp_group, scim_managed) values ($1, $2, $3, $4, true)", [id, orgId, name.slice(0, 100), externalId]);
        }
        await addMembers(sql, id!, ids);
        return { group: await getGroup(sql, orgId, id!), adopted: !!t };
      });
      await audit(orgId, adopted ? "scim.group_linked" : "scim.group_created", "team", group.id, { name: group.name });
      reply.status(201).header("location", `${base(req)}/Groups/${group.id}`);
      return groupRes(s.db, group, base(req));
    });

    scim.put("/Groups/:id", async (req) => {
      const orgId = await orgOf(req);
      const id = (req.params as { id: string }).id;
      const b = (req.body ?? {}) as Json;
      const group = await s.db.tx(async (sql) => {
        const g = await getGroup(sql, orgId, id);
        if (str(b["displayName"])) await rename(sql, orgId, id, str(b["displayName"])!);
        await sql.query("update teams set idp_group = $2, scim_managed = true where id = $1", [id, str(b["externalId"]) ?? g.idp_group]);
        const ids = await memberIds(sql, orgId, b["members"]);
        await sql.query("delete from team_members where team_id = $1", [id]);
        await addMembers(sql, id, ids);
        return getGroup(sql, orgId, id);
      });
      await audit(orgId, "scim.group_updated", "team", id, { name: group.name });
      return groupRes(s.db, group, base(req));
    });

    scim.patch("/Groups/:id", async (req, reply) => {
      const orgId = await orgOf(req);
      const id = (req.params as { id: string }).id;
      const ops = patchOps(req.body);
      const changes = { added: 0, removed: 0 };
      const group = await s.db.tx(async (sql) => {
        await getGroup(sql, orgId, id);
        for (const op of ops) {
          const path = op.path?.trim();
          const value = op.value as Json | Json[] | string | undefined;
          // members[value eq "…"]
          const one = path && /^members\[value eq "([^"]+)"\]$/i.exec(path);
          if (op.op === "remove" && one) {
            await sql.query("delete from team_members where team_id = $1 and user_id::text = $2", [id, one[1]]);
            changes.removed++;
          } else if (path?.toLowerCase() === "members") {
            if (op.op === "remove") {
              const ids = ((Array.isArray(value) ? value : value ? [value] : []) as Json[]).map((m) => str(m?.["value"])).filter((x): x is string => !!x);
              if (ids.length) await sql.query("delete from team_members where team_id = $1 and user_id::text = any($2::text[])", [id, ids]);
              else await sql.query("delete from team_members where team_id = $1", [id]);
              changes.removed += ids.length || 1;
            } else {
              const ids = await memberIds(sql, orgId, value);
              if (op.op === "replace") await sql.query("delete from team_members where team_id = $1", [id]);
              await addMembers(sql, id, ids);
              changes.added += ids.length;
            }
          } else if (path?.toLowerCase() === "displayname" && op.op !== "remove") {
            await rename(sql, orgId, id, String(value ?? ""));
          } else if (path?.toLowerCase() === "externalid") {
            await sql.query("update teams set idp_group = $2 where id = $1", [id, op.op === "remove" ? null : str(value) ?? null]);
          } else if (!path && value && typeof value === "object" && !Array.isArray(value)) {
            const v = value as Json;
            if (str(v["displayName"])) await rename(sql, orgId, id, str(v["displayName"])!);
            if ("externalId" in v) await sql.query("update teams set idp_group = $2 where id = $1", [id, str(v["externalId"]) ?? null]);
            if ("members" in v) {
              const ids = await memberIds(sql, orgId, v["members"]);
              if (op.op === "replace") await sql.query("delete from team_members where team_id = $1", [id]);
              await addMembers(sql, id, ids);
              changes.added += ids.length;
            }
          } else throw new ScimError(400, `Änderung wird nicht unterstützt: ${op.op} ${path ?? ""}`, "invalidPath");
        }
        await sql.query("update teams set scim_managed = true where id = $1", [id]);
        return getGroup(sql, orgId, id);
      });
      await audit(orgId, "scim.group_updated", "team", id, { name: group.name, ...changes });
      // Entra ID erwartet 204 oder die Gruppe; ohne Mitglieder-Ausgabe bleibt die Antwort klein
      reply.status(204);
    });

    scim.delete("/Groups/:id", async (req, reply) => {
      const orgId = await orgOf(req);
      const id = (req.params as { id: string }).id;
      const g = await s.db.tx(async (sql) => {
        const g = await getGroup(sql, orgId, id);
        await sql.query("delete from project_grants where subject_type = 'team' and subject_id = $1", [id]);
        await sql.query("delete from file_grants where subject_type = 'team' and subject_id = $1", [id]);
        await sql.query("delete from teams where id = $1", [id]);
        return g;
      });
      await audit(orgId, "scim.group_removed", "team", id, { name: g.name });
      reply.status(204);
    });

    scim.all("/*", async (req: FastifyRequest, _reply: FastifyReply) => { await orgOf(req); throw new ScimError(404, `Unbekannter Endpunkt: ${req.method} ${req.url}`); });
  }, { prefix: "/scim/v2" });
}

/** PATCH-Operationen (RFC 7644 3.5.2), Operationen in Kleinschreibung */
function patchOps(body: unknown): { op: "add" | "replace" | "remove"; path?: string; value?: unknown }[] {
  const ops = (body as { Operations?: unknown } | undefined)?.Operations;
  if (!Array.isArray(ops)) throw new ScimError(400, "Operations fehlt", "invalidSyntax");
  return ops.map((o: Json) => {
    const op = String(o?.["op"] ?? "").toLowerCase();
    if (op !== "add" && op !== "replace" && op !== "remove") throw new ScimError(400, `Unbekannte Operation „${String(o?.["op"])}“`, "invalidSyntax");
    return { op, ...(typeof o["path"] === "string" ? { path: o["path"] } : {}), ...("value" in o ? { value: o["value"] } : {}) };
  });
}
