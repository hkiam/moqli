/**
 * Anmeldung, Ersteinrichtung, eigenes Konto und Zugriffstokens.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { ANONYMOUS, httpError } from "../access.ts";
import { OIDC_COOKIE, SESSION_COOKIE, verifyPassword, type OidcSession } from "../auth.ts";
import { baseUrl, idParam, iso, parse, requireUser, type Services } from "../services.ts";

export function authRoutes(app: FastifyInstance, s: Services) {
  const secure = () => s.config.publicUrl?.startsWith("https://") ?? false;

  async function startSession(reply: FastifyReply, userId: string, ua: string | undefined, from?: OidcSession) {
    const { token, maxAge } = await s.auth.createSession(userId, ua, from, reply.request.ip);
    reply.setCookie(SESSION_COOKIE, token, { path: "/", httpOnly: true, sameSite: "lax", secure: secure(), maxAge });
  }

  app.get("/api/auth/config", async () => ({
    setupRequired: (await s.auth.userCount()) === 0,
    localLogin: s.config.localLogin,
    providers: s.auth.providers(),
  }));

  // Ersteinrichtung: erste Person wird Owner der Organisation und Instanz-Admin.
  app.post("/api/auth/setup", async (req, reply) => {
    const b = parse(z.object({ orgName: z.string().trim().min(1).max(100), name: z.string().trim().min(1).max(100), email: z.string(), password: z.string() }), req.body);
    const result = await s.db.tx(async (sql) => {
      // Sperre gegen gleichzeitige Einrichtung
      if ((await sql.one<{ n: number }>("select count(*)::int as n from users"))!.n > 0) throw httpError(409, "Moqli ist bereits eingerichtet.");
      const user = await s.auth.createUser(sql, { email: b.email, name: b.name, password: b.password, isAdmin: true });
      const orgId = randomUUID(), projectId = randomUUID();
      await sql.query("insert into orgs (id, name) values ($1, $2)", [orgId, b.orgName]);
      await sql.query("insert into org_members (org_id, user_id, role) values ($1, $2, 'owner')", [orgId, user.id]);
      await sql.query("insert into projects (id, org_id, name, default_role, created_by) values ($1, $2, 'Allgemein', 'editor', $3)", [projectId, orgId, user.id]);
      return { user, orgId, projectId };
    });
    const adopted = await s.files.adoptLegacy(s.config.dataDir, result.projectId);
    await s.audit({ user: result.user, via: "session" }, { orgId: result.orgId, action: "instance.setup", data: { adoptedFiles: adopted } });
    await startSession(reply, result.user.id, req.headers["user-agent"]);
    return { ok: true, adoptedFiles: adopted };
  });

  app.post("/api/auth/login", async (req, reply) => {
    const b = parse(z.object({ email: z.string(), password: z.string() }), req.body);
    const user = await s.auth.login(b.email, b.password, req.ip);
    // Zwei-Faktor-Anmeldung (Welle 15.1): erst nach dem zweiten Schritt gibt es eine Sitzung
    if (await s.mfa.enabled(user.id)) return { ok: false, mfa: await s.mfa.startLogin(user.id) };
    await startSession(reply, user.id, req.headers["user-agent"]);
    await s.audit({ user, via: "session" }, { action: "auth.login", data: { method: "password" } });
    return { ok: true };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const sid = req.cookies[SESSION_COOKIE];
    // Aus SSO angemeldet: Adresse zum Abmelden beim Anbieter, der danach zur Anmeldeseite zurückleitet
    const redirect = sid ? await s.auth.deleteSession(sid, `${baseUrl(s, req)}/login`) : undefined;
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return redirect ? { ok: true, redirect } : { ok: true };
  });

  /**
   * Leerlauf-Timeout: der Browser meldet Eingaben (active=true, etwa minütlich) oder fragt nur nach (active=false).
   * Antwort: kürzestes Timeout der Organisationen in Minuten (null = keins) und Sekunden seit der letzten Eingabe.
   * Ist die Sitzung wegen Leerlauf abgelaufen, ist die Person hier schon abgemeldet (401).
   */
  app.post("/api/auth/activity", async (req) => {
    const sid = req.cookies[SESSION_COOKIE];
    if (req.principal.via !== "session" || !sid) throw httpError(401, "Anmeldung erforderlich");
    const { active } = parse(z.object({ active: z.boolean().default(true) }), req.body ?? {});
    return s.auth.touchSession(sid, active, req.ip);
  });

  // Back-Channel Logout: der Anbieter (Keycloak u. a.) beendet Sitzungen serverseitig
  // (Formular-Parser: global in oauth.ts)
  app.post<{ Params: { id: string } }>("/api/auth/oidc/:id/backchannel-logout", async (req, reply) => {
    const token = (req.body as Record<string, string> | undefined)?.["logout_token"];
    reply.header("cache-control", "no-store");
    if (!token) { reply.status(400); return { error: "invalid_request", error_description: "logout_token fehlt" }; }
    try {
      const ended = await s.auth.backchannelLogout(req.params.id, token);
      // je Person im Protokoll ihrer Organisationen
      for (const userId of new Set(ended.map((e) => e.userId))) {
        const sessions = ended.filter((e) => e.userId === userId).length;
        const orgs = await s.db.query<{ org_id: string }>("select org_id from org_members where user_id = $1", [userId]);
        for (const o of orgs) await s.audit({ ...ANONYMOUS, via: "system" }, { orgId: o.org_id, action: "auth.backchannel_logout", targetType: "user", targetId: userId, data: { provider: req.params.id, sessions } });
      }
      return { ok: true };
    } catch (e) {
      req.log.warn({ err: e }, "Back-Channel Logout abgelehnt");
      reply.status(400);
      return { error: "invalid_request", error_description: (e as Error).message };
    }
  });

  app.get<{ Params: { id: string }; Querystring: { returnTo?: string } }>("/api/auth/oidc/:id/start", async (req, reply) => {
    const { url, state } = await s.auth.oidcStart(req.params.id, baseUrl(s, req), req.query.returnTo ?? "/");
    reply.setCookie(OIDC_COOKIE, state, { path: "/api/auth/oidc", httpOnly: true, sameSite: "lax", secure: secure(), maxAge: 600 });
    return reply.redirect(url);
  });

  app.get<{ Params: { id: string } }>("/api/auth/oidc/:id/callback", async (req, reply) => {
    const query = req.url.split("?")[1] ?? "";
    reply.clearCookie(OIDC_COOKIE, { path: "/api/auth/oidc" });
    try {
      const { user, returnTo, session } = await s.auth.oidcCallback(req.params.id, query, req.cookies[OIDC_COOKIE]);
      await startSession(reply, user.id, req.headers["user-agent"], session);
      await s.audit({ user, via: "session" }, { action: "auth.login", data: { method: "oidc", provider: req.params.id } });
      return reply.redirect(returnTo);
    } catch (e) {
      req.log.warn({ err: e }, "OIDC-Anmeldung fehlgeschlagen");
      return reply.redirect(`/login?error=${encodeURIComponent((e as Error).message)}`);
    }
  });

  // ---- eigenes Konto ----

  app.get("/api/me", async (req) => {
    const p = req.principal;
    if (!p.user) return { user: null, share: p.share ?? null };
    const orgs = await s.db.query<{ id: string; name: string; role: string; allow_public_links: boolean }>(
      "select o.id, o.name, m.role, o.allow_public_links from org_members m join orgs o on o.id = m.org_id where m.user_id = $1 and (m.expires_at is null or m.expires_at > now()) order by o.created_at", [p.user.id]);
    const extra = await s.db.one<{ has_password: boolean; identities: string[]; notify_email: boolean; shortcuts: Record<string, string[]> }>(
      `select password_hash is not null as has_password, notify_email, shortcuts, coalesce((select array_agg(provider) from identities where user_id = $1), '{}') as identities
       from users where id = $1`, [p.user.id]);
    return {
      user: p.user, via: p.via,
      orgs: orgs.map((o) => ({ id: o.id, name: o.name, role: o.role, allowPublicLinks: o.allow_public_links })),
      hasPassword: extra?.has_password ?? false, identities: extra?.identities ?? [], notifyEmail: extra?.notify_email ?? true, mailEnabled: s.mailer.enabled,
      shortcuts: extra?.shortcuts ?? {},
      // Richtlinie „2FA erzwingen“: erst einrichten, vorher sperrt der Server alles andere
      ...(p.mfaSetup ? { mfaSetupRequired: true } : {}),
      // Richtlinie „Zugriff nur aus diesen Netzen“: außerhalb sperrt der Server alles außer Konto und Abmelden
      ...(p.ipBlocked ? { ipBlocked: { org: p.ipBlocked, ip: req.ip } } : {}),
    };
  });

  app.patch("/api/me", async (req) => {
    const u = requireUser(req);
    const b = parse(z.object({
      name: z.string().trim().min(1).max(100).optional(), notifyEmail: z.boolean().optional(),
      /** eigene Tastaturkürzel: Befehls-ID → Belegungen (leere Liste = Befehl ohne Kürzel) */
      shortcuts: z.record(z.string().regex(/^[a-z]+\.[A-Za-z]+$/).max(60), z.array(z.string().min(1).max(40)).max(6)).refine((r) => Object.keys(r).length <= 300).optional(),
    }), req.body);
    if (b.name !== undefined) await s.db.query("update users set name = $2 where id = $1", [u.id, b.name]);
    if (b.notifyEmail !== undefined) await s.db.query("update users set notify_email = $2 where id = $1", [u.id, b.notifyEmail]);
    if (b.shortcuts !== undefined) await s.db.query("update users set shortcuts = $2 where id = $1", [u.id, JSON.stringify(b.shortcuts)]);
    return { ok: true };
  });

  app.post("/api/me/password", async (req, reply) => {
    const u = requireUser(req);
    const b = parse(z.object({ current: z.string().optional(), next: z.string() }), req.body);
    const row = await s.db.one<{ password_hash: string | null }>("select password_hash from users where id = $1", [u.id]);
    if (row?.password_hash && !(await verifyPassword(b.current ?? "", row.password_hash))) throw httpError(400, "Das aktuelle Passwort stimmt nicht.");
    await s.auth.setPassword(u.id, b.next);
    await startSession(reply, u.id, req.headers["user-agent"]); // alle anderen Sitzungen sind beendet
    await s.audit(req.principal, { action: "user.password_changed", targetType: "user", targetId: u.id });
    return { ok: true };
  });

  app.get("/api/me/mentions", async (req) => {
    const u = requireUser(req);
    const rows = await s.db.query<{ id: string; file_id: string; file_name: string; project_id: string; body: string; author_name: string | null; created_at: Date; thread_id: string | null; resolved_at: Date | null }>(
      `select c.id, c.file_id, f.name as file_name, f.project_id, c.body, a.name as author_name, c.created_at, c.thread_id, coalesce(c.resolved_at, r.resolved_at) as resolved_at
       from comment_mentions m join comments c on c.id = m.comment_id join files f on f.id = c.file_id and f.deleted_at is null
       left join users a on a.id = c.author_id left join comments r on r.id = c.thread_id
       where m.user_id = $1 order by c.created_at desc limit 50`, [u.id]);
    const roles = await s.access.projectRoles(u, [...new Set(rows.map((r) => r.project_id))]);
    return rows.filter((r) => roles.has(r.project_id)).map((r) => ({
      id: r.id, fileId: r.file_id, fileName: r.file_name, body: r.body, author: r.author_name, createdAt: iso(r.created_at),
      threadId: r.thread_id ?? r.id, resolved: !!r.resolved_at,
    }));
  });

  // ---- Eigene Sitzungen und Geräte (Welle 15.3) ----

  app.get("/api/me/sessions", async (req) => {
    const u = requireUser(req);
    const sid = req.principal.via === "session" ? req.cookies[SESSION_COOKIE] : undefined;
    return s.auth.listSessions(u.id, sid ? { token: sid, ip: req.ip } : undefined);
  });

  app.delete<{ Params: { id: string } }>("/api/me/sessions/:id", async (req, reply) => {
    const u = requireUser(req);
    const { id } = parse(z.object({ id: z.string().regex(/^[0-9a-f]{24}$/) }), req.params);
    if (!(await s.auth.endOwnSession(u.id, id))) throw httpError(404, "Sitzung nicht gefunden");
    await s.audit(req.principal, { action: "session.ended", targetType: "user", targetId: u.id });
    reply.status(204);
  });

  app.post("/api/me/sessions/end-others", async (req) => {
    const u = requireUser(req);
    const sid = req.principal.via === "session" ? req.cookies[SESSION_COOKIE] : undefined;
    const ended = await s.auth.endOtherSessions(u.id, sid);
    await s.audit(req.principal, { action: "session.ended_others", targetType: "user", targetId: u.id, data: { sessions: ended } });
    return { ended };
  });

  // ---- Zugriffstokens (MCP, REST, CLI) ----

  app.get("/api/me/tokens", async (req) => {
    const u = requireUser(req);
    return (await s.auth.listTokens(u.id)).map((t) => ({
      id: t.id, name: t.name, prefix: t.prefix, scopes: t.scopes, createdAt: iso(t.created_at), lastUsedAt: iso(t.last_used_at), expiresAt: iso(t.expires_at), oauth: t.oauth,
    }));
  });

  app.post("/api/me/tokens", async (req, reply) => {
    const u = requireUser(req);
    if (req.principal.via !== "session") throw httpError(403, "Tokens können nur in der Web-App angelegt werden.");
    const b = parse(z.object({ name: z.string().trim().min(1).max(80), scopes: z.array(z.enum(["read", "write", "admin"])).min(1).default(["read"]), expiresDays: z.number().int().min(1).max(3650).optional() }), req.body);
    const t = await s.auth.createToken(u.id, b.name, b.scopes, b.expiresDays);
    await s.audit(req.principal, { action: "token.created", targetType: "token", targetId: t.id, data: { name: b.name, scopes: b.scopes } });
    reply.status(201);
    return t;
  });

  app.delete("/api/me/tokens/:id", async (req, reply) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    await s.auth.revokeToken(u.id, id);
    await s.audit(req.principal, { action: "token.revoked", targetType: "token", targetId: id });
    reply.status(204);
  });
}
