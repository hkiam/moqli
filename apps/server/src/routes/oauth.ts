/**
 * MCP-Anmeldung mit OAuth 2.1 (MCP-Spezifikation „Authorization“, Stand 2025-06-18).
 *
 * Moqli ist zugleich Autorisierungs- und Ressourcenserver:
 *   /.well-known/oauth-protected-resource[/mcp]   RFC 9728 – verweist auf den Autorisierungsserver
 *   /.well-known/oauth-authorization-server        RFC 8414 – Endpunkte und Fähigkeiten
 *   POST /oauth/register                           RFC 7591 – dynamische Registrierung öffentlicher Clients
 *   GET  /oauth/authorize                          Zustimmungsseite in der Web-App (Anmeldung per Sitzung/SSO)
 *   POST /oauth/token                              authorization_code (PKCE S256 Pflicht) und refresh_token
 *   POST /oauth/revoke                             RFC 7009
 *
 * Ein Zugriff erscheint unter Konto → Zugriffstokens und lässt sich dort widerrufen. Access Tokens gelten
 * eine Stunde, Refresh Tokens 30 Tage und werden bei jeder Nutzung erneuert.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { httpError } from "../access.ts";
import { sha256 } from "../auth.ts";
import { baseUrl, requireUser, type Services } from "../services.ts";

const ACCESS_SECONDS = 3600;
const REFRESH_DAYS = 30;
const CODE_SECONDS = 600;
export const OAUTH_SCOPES = ["read", "write"] as const;
const secret = (n: number) => randomBytes(n).toString("base64url");

/** Fehler im OAuth-Format (RFC 6749 §5.2). */
class OAuthError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

const isLoopback = (u: URL) => u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);

/** Erlaubte Rücksprungadressen: https, http nur auf Loopback, eigene App-Schemata (z. B. cursor://). */
function checkRedirectUri(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { throw new OAuthError("invalid_redirect_uri", `Ungültige Rücksprungadresse: ${raw}`); }
  if (u.hash) throw new OAuthError("invalid_redirect_uri", "Rücksprungadresse darf kein Fragment enthalten");
  if (u.protocol === "https:" || isLoopback(u)) return;
  if (/^(javascript|data|file|vbscript|http):$/i.test(u.protocol)) throw new OAuthError("invalid_redirect_uri", `Nicht erlaubt: ${u.protocol}`);
}

/** Loopback-Adressen passen unabhängig vom Port (RFC 8252 §7.3), sonst exakt. */
function redirectMatches(registered: string[], uri: string) {
  return registered.some((r) => {
    if (r === uri) return true;
    try {
      const a = new URL(r), b = new URL(uri);
      return isLoopback(a) && isLoopback(b) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
    } catch { return false; }
  });
}

const parseScopes = (s: string | undefined) => {
  const req = (s ?? "read").split(/\s+/).filter(Boolean);
  const ok = req.filter((x): x is (typeof OAUTH_SCOPES)[number] => (OAUTH_SCOPES as readonly string[]).includes(x));
  if (!ok.length) throw new OAuthError("invalid_scope", `Unbekannte Scopes: ${req.join(" ")} (erlaubt: ${OAUTH_SCOPES.join(", ")})`);
  return ok.includes("write") ? ["read", "write"] : ["read"];
};

const authorizeQuery = z.object({
  response_type: z.literal("code"),
  client_id: z.string().min(1).max(200),
  redirect_uri: z.string().min(1).max(2000),
  code_challenge: z.string().min(43).max(128),
  code_challenge_method: z.literal("S256"),
  state: z.string().max(2000).optional(),
  scope: z.string().max(200).optional(),
  resource: z.string().max(2000).optional(),
});

interface ClientRow { id: string; name: string; redirect_uris: string[]; client_uri: string | null }

export function oauthRoutes(app: FastifyInstance, s: Services) {
  const issuer = (req: FastifyRequest) => baseUrl(s, req);
  const resourceUri = (req: FastifyRequest) => `${issuer(req)}/mcp`;

  // Formular-Anfragen (Token-Endpunkt)
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  // Öffentliche Endpunkte dürfen von Browser-Clients (z. B. MCP Inspector) aufgerufen werden – ohne Cookies.
  const cors = (reply: FastifyReply) => reply.header("access-control-allow-origin", "*").header("access-control-allow-headers", "authorization, content-type, mcp-protocol-version").header("access-control-allow-methods", "GET, POST, OPTIONS");
  for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server", "/oauth/register", "/oauth/token", "/oauth/revoke"]) {
    app.options(path, async (_req, reply) => cors(reply).status(204).send());
  }

  const send = (reply: FastifyReply, fn: () => Promise<unknown>) =>
    fn().catch((e: unknown) => {
      if (e instanceof OAuthError) return reply.status(e.status).header("cache-control", "no-store").send({ error: e.code, error_description: e.message });
      throw e;
    });

  const protectedResource = async (req: FastifyRequest, reply: FastifyReply) => {
    cors(reply);
    return { resource: resourceUri(req), authorization_servers: [issuer(req)], scopes_supported: OAUTH_SCOPES, bearer_methods_supported: ["header"], resource_name: "Moqli" };
  };
  app.get("/.well-known/oauth-protected-resource", protectedResource);
  app.get("/.well-known/oauth-protected-resource/mcp", protectedResource);

  app.get("/.well-known/oauth-authorization-server", async (req, reply) => {
    cors(reply);
    const base = issuer(req);
    return {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      revocation_endpoint: `${base}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      scopes_supported: OAUTH_SCOPES,
    };
  });

  // ---- Dynamische Registrierung ----
  app.post("/oauth/register", async (req, reply) => send(reply, async () => {
    cors(reply);
    const b = z.object({
      client_name: z.string().max(100).optional(),
      redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
      client_uri: z.string().max(500).optional(),
      grant_types: z.array(z.string()).optional(),
      token_endpoint_auth_method: z.string().optional(),
    }).safeParse(req.body);
    if (!b.success) throw new OAuthError("invalid_client_metadata", b.error.issues.map((i) => i.message).join("; "));
    b.data.redirect_uris.forEach(checkRedirectUri);
    const id = `mqc_${secret(16)}`;
    const name = (b.data.client_name ?? "").trim() || new URL(b.data.redirect_uris[0]!).host || "MCP-Client";
    await s.db.query("insert into oauth_clients (id, name, redirect_uris, client_uri) values ($1, $2, $3, $4)", [id, name, b.data.redirect_uris, b.data.client_uri ?? null]);
    reply.status(201).header("cache-control", "no-store");
    return {
      client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: b.data.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none",
    };
  }));

  /** Prüft eine Autorisierungsanfrage. Fehler vor gesicherter Rücksprungadresse dürfen nicht weitergeleitet werden. */
  async function checkAuthorize(req: FastifyRequest, q: unknown) {
    const p = authorizeQuery.safeParse(q);
    const raw = (q ?? {}) as Record<string, string>;
    const client = raw.client_id ? await s.db.one<ClientRow>("select * from oauth_clients where id = $1", [raw.client_id]) : undefined;
    if (!client) throw httpError(400, "Unbekannter Client – bitte im MCP-Client neu verbinden.");
    if (!raw.redirect_uri || !redirectMatches(client.redirect_uris, raw.redirect_uri)) throw httpError(400, "Rücksprungadresse passt nicht zum Client.");
    if (!p.success) throw httpError(400, `Ungültige Anfrage: ${p.error.issues.map((i) => i.path.join(".")).join(", ")} (PKCE mit S256 ist Pflicht)`);
    if (p.data.resource && p.data.resource.replace(/\/$/, "") !== resourceUri(req) && p.data.resource.replace(/\/$/, "") !== issuer(req)) {
      throw httpError(400, `Unbekannte Ressource: ${p.data.resource}`);
    }
    let scopes: string[];
    try { scopes = parseScopes(p.data.scope); } catch (e) { throw httpError(400, (e as Error).message); }
    return { q: p.data, client, scopes };
  }

  /** Daten für die Zustimmungsseite der Web-App. */
  app.get("/api/oauth/authorize", async (req) => {
    const { client, scopes, q } = await checkAuthorize(req, req.query);
    const user = req.principal.user;
    return { client: { name: client.name, uri: client.client_uri, redirectHost: new URL(q.redirect_uri).host }, scopes, user: user ? { name: user.name, email: user.email } : null };
  });

  /** Zustimmen oder ablehnen → Adresse, zu der der Browser zurückspringt. */
  app.post("/api/oauth/authorize", async (req) => {
    const user = requireUser(req);
    if (req.principal.via !== "session") throw httpError(403, "Nur im Browser möglich");
    const { approve, ...params } = (req.body ?? {}) as Record<string, string> & { approve?: boolean };
    const { q, client, scopes } = await checkAuthorize(req, params);
    const target = new URL(q.redirect_uri);
    if (q.state !== undefined) target.searchParams.set("state", q.state);
    target.searchParams.set("iss", issuer(req));
    if (!approve) {
      target.searchParams.set("error", "access_denied");
      return { redirect: target.toString() };
    }
    const code = secret(32);
    await s.db.query(
      "insert into oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, scopes, resource, expires_at) values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8))",
      [sha256(code), client.id, user.id, q.redirect_uri, q.code_challenge, scopes, q.resource ?? null, CODE_SECONDS]);
    await s.audit(req.principal, { action: "oauth.authorized", targetType: "oauth_client", targetId: client.id, data: { name: client.name, scopes } });
    target.searchParams.set("code", code);
    return { redirect: target.toString() };
  });

  // ---- Token ----
  app.post("/oauth/token", async (req, reply) => send(reply, async () => {
    cors(reply).header("cache-control", "no-store").header("pragma", "no-cache");
    const b = (req.body ?? {}) as Record<string, string | undefined>;
    if (b.grant_type === "authorization_code") {
      if (!b.code || !b.code_verifier || !b.client_id || !b.redirect_uri) throw new OAuthError("invalid_request", "code, code_verifier, client_id und redirect_uri sind nötig");
      const row = await s.db.one<{ client_id: string; user_id: string; redirect_uri: string; code_challenge: string; scopes: string[]; expires_at: Date }>(
        "delete from oauth_codes where code_hash = $1 returning *", [sha256(b.code)]);
      if (!row || new Date(row.expires_at) < new Date()) throw new OAuthError("invalid_grant", "Code unbekannt, schon benutzt oder abgelaufen");
      if (row.client_id !== b.client_id || row.redirect_uri !== b.redirect_uri) throw new OAuthError("invalid_grant", "Code gehört zu einem anderen Client");
      const challenge = createHash("sha256").update(b.code_verifier).digest("base64url");
      if (challenge !== row.code_challenge) throw new OAuthError("invalid_grant", "PKCE-Prüfung fehlgeschlagen");
      const client = await s.db.one<ClientRow>("select * from oauth_clients where id = $1", [row.client_id]);
      const user = await s.db.one<{ disabled: boolean }>("select disabled from users where id = $1", [row.user_id]);
      if (!client || !user || user.disabled) throw new OAuthError("invalid_grant", "Zugang nicht mehr gültig");
      return issue(randomUUID(), row.user_id, client, row.scopes, true);
    }
    if (b.grant_type === "refresh_token") {
      if (!b.refresh_token) throw new OAuthError("invalid_request", "refresh_token fehlt");
      const row = await s.db.one<{ id: string; user_id: string; client_id: string; scopes: string[]; refresh_expires_at: Date; disabled: boolean }>(
        `select t.id, t.user_id, t.client_id, t.scopes, t.refresh_expires_at, u.disabled from access_tokens t join users u on u.id = t.user_id where t.refresh_hash = $1`, [sha256(b.refresh_token)]);
      if (!row || row.disabled || new Date(row.refresh_expires_at) < new Date()) throw new OAuthError("invalid_grant", "Refresh Token ungültig oder abgelaufen");
      if (b.client_id && b.client_id !== row.client_id) throw new OAuthError("invalid_grant", "Refresh Token gehört zu einem anderen Client");
      const scopes = b.scope ? parseScopes(b.scope).filter((x) => row.scopes.includes(x)) : row.scopes;
      const client = (await s.db.one<ClientRow>("select * from oauth_clients where id = $1", [row.client_id]))!;
      return issue(row.id, row.user_id, client, scopes.length ? scopes : row.scopes, false);
    }
    throw new OAuthError("unsupported_grant_type", "Nur authorization_code und refresh_token");
  }));

  /** Legt einen Zugriff an oder erneuert ihn (gleiche Zeile, neue Geheimnisse). */
  async function issue(id: string, userId: string, client: ClientRow, scopes: string[], fresh: boolean) {
    const access = `mqo_${secret(30)}`, refresh = `mqr_${secret(32)}`;
    if (fresh) {
      await s.db.query(
        `insert into access_tokens (id, user_id, name, token_hash, prefix, scopes, expires_at, client_id, refresh_hash, refresh_expires_at)
         values ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7), $8, $9, now() + make_interval(days => $10))`,
        [id, userId, client.name, sha256(access), access.slice(0, 10), scopes, ACCESS_SECONDS, client.id, sha256(refresh), REFRESH_DAYS]);
    } else {
      await s.db.query(
        `update access_tokens set token_hash = $2, prefix = $3, scopes = $4, expires_at = now() + make_interval(secs => $5),
         refresh_hash = $6, refresh_expires_at = now() + make_interval(days => $7), last_used_at = now() where id = $1`,
        [id, sha256(access), access.slice(0, 10), scopes, ACCESS_SECONDS, sha256(refresh), REFRESH_DAYS]);
    }
    return { access_token: access, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: scopes.join(" ") };
  }

  app.post("/oauth/revoke", async (req, reply) => {
    cors(reply);
    const t = ((req.body ?? {}) as Record<string, string>).token;
    if (t) await s.db.query("delete from access_tokens where client_id is not null and (token_hash = $1 or refresh_hash = $1)", [sha256(t)]);
    return reply.status(200).send({});
  });
}
