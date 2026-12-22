/**
 * Anmeldung: lokale Konten, Sitzungen, Zugriffstokens (MCP/REST), Freigabelinks und OIDC (Entra ID u. a.).
 *
 * Geheimnisse (Sitzungen, Tokens, Links) werden nur als SHA-256-Hash gespeichert.
 * Passwörter mit scrypt.
 */
import { checkDomain, checkSeats, ipAllowed, loadPolicy, membershipExpiry } from "./policies.ts";
import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import * as oidc from "openid-client";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { httpError, type Principal, type User } from "./access.ts";
import type { Config, OidcProviderConfig } from "./config.ts";
import type { Sql } from "./db.ts";
import { HAS_MFA_SQL, MFA_REQUIRED_SQL } from "./mfa.ts";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: { N: number; r: number; p: number }) => Promise<Buffer>;

export const SESSION_COOKIE = "moqli_sid";
export const SHARE_COOKIE = "moqli_share";
export const OIDC_COOKIE = "moqli_oidc";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Eigene Sitzung, wie sie die Kontoeinstellungen zeigen */
export interface OwnSession { id: string; userAgent: string | null; ip: string | null; createdAt: string; lastActiveAt: string; current: boolean; sso: string | null }

/** Öffentliche ID einer Sitzung: nicht der Schlüssel selbst, sondern ein Hash davon */
export const publicSessionId = (key: string) => sha256(`session:${key}`).slice(0, 24);

/** IP nur grob festhalten: IPv4 auf /24 („203.0.113.x“), IPv6 auf /48 („2001:db8:1::/48“) */
export function coarseIp(ip: string): string {
  const v4 = ip.match(/^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.\d+$/i);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.x`;
  if (ip.includes(":")) {
    if (ip === "::1") return "::1";
    // :: auffüllen, damit die ersten drei Gruppen stimmen
    const [head, tail = ""] = ip.split("::");
    const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
    const groups = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
    return `${groups.slice(0, 3).map((g) => g.replace(/^0+(?=.)/, "").toLowerCase()).join(":")}::/48`;
  }
  return ip.slice(0, 40);
}
const secret = (bytes: number) => randomBytes(bytes).toString("base64url");

// ---- Passwörter ----

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const N = 16384, r = 8, p = 1;
  const hash = await scrypt(pw.normalize("NFC"), salt, 32, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  const parts = stored?.split("$");
  if (!parts || parts.length !== 6 || parts[0] !== "scrypt") {
    await hashPassword(pw); // gleiche Laufzeit wie bei vorhandenem Konto
    return false;
  }
  const [, N, r, p, salt, hash] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(hash, "base64url");
  const actual = await scrypt(pw.normalize("NFC"), Buffer.from(salt, "base64url"), expected.length, { N: Number(N), r: Number(r), p: Number(p) });
  return timingSafeEqual(actual, expected);
}

export function checkPasswordPolicy(pw: string) {
  if (pw.length < 10) throw httpError(400, "Das Passwort muss mindestens 10 Zeichen lang sein.");
}

// ---- Nutzer ----

interface UserRow { id: string; email: string; name: string; is_admin: boolean; disabled: boolean; password_hash: string | null }
export const toUser = (r: UserRow): User => ({ id: r.id, email: r.email, name: r.name, isAdmin: r.is_admin, disabled: r.disabled });
export const normalizeEmail = (e: string) => e.trim().toLowerCase();

export interface OidcStart { url: string; state: string }
/** Herkunft einer Sitzung aus einer OIDC-Anmeldung – für das Abmelden beim Anbieter */
export interface OidcSession { provider: string; subject: string; sid: string | undefined; idToken: string | undefined }
const BACKCHANNEL_EVENT = "http://schemas.openid.net/event/backchannel-logout";

interface PendingLogin { provider: string; verifier: string; nonce: string; returnTo: string; redirectUri: string; expires: number }

/** Kürzestes Leerlauf-Timeout (Minuten) über die aktiven Mitgliedschaften der Person der Sitzung `s` (null = keins) */
const IDLE_MINUTES_SQL = `(select min((o.policy->>'idleTimeoutMinutes')::int) from org_members om join orgs o on o.id = om.org_id
  where om.user_id = s.user_id and (om.expires_at is null or om.expires_at > now()) and jsonb_typeof(o.policy->'idleTimeoutMinutes') = 'number')`;

export class Auth {
  private oidcConfigs = new Map<string, Promise<oidc.Configuration>>();
  private jwks = new Map<string, JWTVerifyGetKey>();
  private pending = new Map<string, PendingLogin>();
  private attempts = new Map<string, { n: number; until: number }>();

  constructor(private readonly sql: Sql, readonly config: Config) {}

  async userCount() {
    return (await this.sql.one<{ n: number }>("select count(*)::int as n from users"))!.n;
  }

  async userById(id: string) {
    const r = await this.sql.one<UserRow>("select * from users where id = $1", [id]);
    return r && toUser(r);
  }

  async userByEmail(email: string) {
    const r = await this.sql.one<UserRow>("select * from users where email = $1", [normalizeEmail(email)]);
    return r && toUser(r);
  }

  async createUser(sql: Sql, u: { email: string; name: string; password?: string | undefined; isAdmin?: boolean }): Promise<User> {
    const email = normalizeEmail(u.email);
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw httpError(400, "Ungültige E-Mail-Adresse");
    if (await sql.one("select 1 from users where email = $1", [email])) throw httpError(409, "Diese E-Mail-Adresse ist bereits vergeben");
    if (u.password !== undefined) checkPasswordPolicy(u.password);
    const id = randomUUID();
    await sql.query("insert into users (id, email, name, password_hash, is_admin) values ($1, $2, $3, $4, $5)",
      [id, email, u.name.trim() || email, u.password ? await hashPassword(u.password) : null, u.isAdmin ?? false]);
    return { id, email, name: u.name.trim() || email, isAdmin: u.isAdmin ?? false, disabled: false };
  }

  async setPassword(userId: string, pw: string) {
    checkPasswordPolicy(pw);
    await this.sql.query("update users set password_hash = $2 where id = $1", [userId, await hashPassword(pw)]);
    await this.sql.query("delete from sessions where user_id = $1", [userId]);
  }

  /** Lokale Anmeldung mit einfacher Bremse gegen Durchprobieren. */
  async login(email: string, password: string, ip: string): Promise<User> {
    if (!this.config.localLogin) throw httpError(403, "Die Anmeldung mit Passwort ist abgeschaltet.");
    const key = `${normalizeEmail(email)}|${ip}`;
    const a = this.attempts.get(key);
    if (a && a.n >= 10 && a.until > Date.now()) throw httpError(429, "Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.");
    const row = await this.sql.one<UserRow>("select * from users where email = $1", [normalizeEmail(email)]);
    const ok = await verifyPassword(password, row?.password_hash ?? null);
    if (!ok || !row || row.disabled) {
      this.attempts.set(key, { n: (a && a.until > Date.now() ? a.n : 0) + 1, until: Date.now() + 15 * 60_000 });
      throw httpError(401, "E-Mail-Adresse oder Passwort ist falsch.");
    }
    this.attempts.delete(key);
    return toUser(row);
  }

  // ---- Sitzungen ----

  async createSession(userId: string, userAgent: string | undefined, from?: OidcSession, ip?: string): Promise<{ token: string; maxAge: number }> {
    const token = secret(32);
    const maxAge = this.config.sessionDays * 86400;
    await this.sql.query(`insert into sessions (id, user_id, expires_at, user_agent, oidc_provider, oidc_sid, oidc_subject, id_token, ip)
      values ($1, $2, now() + make_interval(secs => $3), $4, $5, $6, $7, $8, $9)`,
      [sha256(token), userId, maxAge, userAgent?.slice(0, 200) ?? null, from?.provider ?? null, from?.sid ?? null, from?.subject ?? null, from?.idToken ?? null, ip ? coarseIp(ip) : null]);
    await this.sql.query("update users set last_login_at = now() where id = $1", [userId]);
    return { token, maxAge };
  }

  async sessionUser(token: string): Promise<User | undefined> {
    return (await this.session(token))?.user;
  }

  /**
   * Person der Sitzung; `mfaSetup`: eine Organisation verlangt 2FA, die Person hat keinen zweiten Faktor und die
   * Sitzung stammt nicht aus SSO (dort übernimmt der Anmeldedienst die MFA) – dann nur Einrichtung erlaubt.
   */
  async session(token: string): Promise<{ user: User; mfaSetup: boolean } | undefined> {
    const id = sha256(token);
    const r = await this.sql.one<UserRow & { idle_expired: boolean; mfa_setup: boolean }>(
      `select u.*, coalesce(s.last_active_at < now() - make_interval(mins => ${IDLE_MINUTES_SQL}), false) as idle_expired,
         (s.oidc_provider is null and not ${HAS_MFA_SQL} and ${MFA_REQUIRED_SQL}) as mfa_setup
         from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > now() and not u.disabled`, [id]);
    if (r?.idle_expired) {
      // Leerlauf-Timeout einer Organisation überschritten: Sitzung beenden
      await this.sql.query("delete from sessions where id = $1", [id]);
      return undefined;
    }
    return r && { user: toUser(r), mfaSetup: r.mfa_setup };
  }

  /**
   * Eingabe im Browser melden (höchstens etwa minütlich); liefert das kürzeste Leerlauf-Timeout der Organisationen
   * der Person in Minuten (null = keins). Abgelaufene Sitzungen meldet `sessionUser` vorher als abgemeldet.
   */
  async touchSession(token: string, active: boolean, ip?: string): Promise<{ idleTimeoutMinutes: number | null; idleSeconds: number }> {
    const cols = `${IDLE_MINUTES_SQL} as m, extract(epoch from now() - s.last_active_at)::int as idle`;
    const r = await this.sql.one<{ m: number | null; idle: number }>(active
      ? `update sessions s set last_active_at = now(), ip = coalesce($2, ip) where s.id = $1 returning ${cols}`
      : `select ${cols} from sessions s where s.id = $1`, active ? [sha256(token), ip ? coarseIp(ip) : null] : [sha256(token)]);
    return { idleTimeoutMinutes: r?.m ?? null, idleSeconds: r?.idle ?? 0 };
  }

  /**
   * Eigene Sitzungen und Geräte (Welle 15.3): noch gültige Sitzungen der Person, zuletzt aktive zuerst. Die ID nach außen ist
   * ein Hash des Sitzungsschlüssels (der Schlüssel selbst ist schon der Hash des Cookies), die IP nur grob.
   * `current` (Cookie dieser Anfrage) wird dabei mit der aktuellen IP aufgefrischt.
   */
  async listSessions(userId: string, current?: { token: string; ip: string }): Promise<OwnSession[]> {
    const cur = current ? sha256(current.token) : undefined;
    if (cur) await this.sql.query("update sessions set ip = $2 where id = $1 and user_id = $3", [cur, coarseIp(current!.ip), userId]);
    const rows = await this.sql.query<{ id: string; user_agent: string | null; ip: string | null; created_at: Date; last_active_at: Date; oidc_provider: string | null }>(
      `select id, user_agent, ip, created_at, last_active_at, oidc_provider from sessions where user_id = $1 and expires_at > now()
       order by (id = $2) desc, last_active_at desc`, [userId, cur ?? ""]);
    return rows.map((r) => ({
      id: publicSessionId(r.id), userAgent: r.user_agent, ip: r.ip, createdAt: r.created_at.toISOString(), lastActiveAt: r.last_active_at.toISOString(),
      current: r.id === cur, sso: r.oidc_provider,
    }));
  }

  /** Eine eigene Sitzung abmelden (per öffentlicher ID); false, wenn es sie nicht gibt */
  async endOwnSession(userId: string, publicId: string): Promise<boolean> {
    const rows = await this.sql.query<{ id: string }>("select id from sessions where user_id = $1", [userId]);
    const hit = rows.find((r) => publicSessionId(r.id) === publicId);
    if (!hit) return false;
    await this.sql.query("delete from sessions where id = $1", [hit.id]);
    return true;
  }

  /** Alle anderen Sitzungen der Person abmelden; liefert die Anzahl */
  async endOtherSessions(userId: string, currentToken: string | undefined): Promise<number> {
    return (await this.sql.query("delete from sessions where user_id = $1 and id <> $2 returning id", [userId, currentToken ? sha256(currentToken) : ""])).length;
  }

  /** Beendet die Sitzung; stammt sie aus einer OIDC-Anmeldung, die Adresse zum Abmelden beim Anbieter (sonst undefined). */
  async deleteSession(token: string, postLogoutUrl?: string): Promise<string | undefined> {
    const row = await this.sql.one<{ oidc_provider: string | null; id_token: string | null }>("delete from sessions where id = $1 returning oidc_provider, id_token", [sha256(token)]);
    const p = row?.oidc_provider ? this.config.oidc.find((x) => x.id === row.oidc_provider) : undefined;
    if (!p || p.logout === false || !postLogoutUrl) return undefined;
    try {
      const config = await this.discover(p);
      if (!config.serverMetadata().end_session_endpoint) return undefined;
      return oidc.buildEndSessionUrl(config, {
        post_logout_redirect_uri: postLogoutUrl, client_id: p.clientId, ...(row!.id_token ? { id_token_hint: row!.id_token } : {}),
      }).href;
    } catch { return undefined; }
  }

  /**
   * Back-Channel Logout (OpenID Connect Back-Channel Logout 1.0): Der Anbieter meldet das Ende einer Sitzung
   * (Abmelden dort, Sperren, Sitzung vom Admin beendet). Liefert die beendeten Sitzungen je Person.
   */
  async backchannelLogout(providerId: string, logoutToken: string): Promise<{ userId: string }[]> {
    const p = this.provider(providerId);
    const config = await this.discover(p);
    const m = config.serverMetadata();
    if (!m.jwks_uri) throw httpError(400, "Anbieter ohne JWKS");
    let jwks = this.jwks.get(p.id);
    if (!jwks) { jwks = createRemoteJWKSet(new URL(m.jwks_uri)); this.jwks.set(p.id, jwks); }
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(logoutToken, jwks, { issuer: m.issuer, audience: p.clientId, maxTokenAge: "10m", typ: undefined }));
    } catch (e) {
      throw httpError(400, `Logout-Token ungültig: ${(e as Error).message}`);
    }
    const events = claims["events"] as Record<string, unknown> | undefined;
    if (!events || typeof events !== "object" || !(BACKCHANNEL_EVENT in events)) throw httpError(400, "Logout-Token ohne Logout-Ereignis");
    if ("nonce" in claims) throw httpError(400, "Logout-Token darf keine Nonce enthalten");
    const sid = typeof claims["sid"] === "string" ? claims["sid"] : undefined;
    const sub = typeof claims.sub === "string" ? claims.sub : undefined;
    if (!sid && !sub) throw httpError(400, "Logout-Token ohne sid und sub");
    // Mit sid nur diese Sitzung beim Anbieter, sonst alle Sitzungen der Person aus diesem Anbieter
    const rows = sid
      ? await this.sql.query<{ user_id: string }>("delete from sessions where oidc_provider = $1 and oidc_sid = $2 returning user_id", [p.id, sid])
      : await this.sql.query<{ user_id: string }>(`delete from sessions where oidc_provider = $1 and (oidc_subject = $2
          or user_id = (select user_id from identities where provider = $1 and subject = $2)) returning user_id`, [p.id, sub]);
    return rows.map((r) => ({ userId: r.user_id }));
  }

  // ---- Zugriffstokens ----

  async createToken(userId: string, name: string, scopes: string[], expiresDays?: number) {
    const token = `mqk_${secret(30)}`;
    const id = randomUUID();
    await this.sql.query(
      "insert into access_tokens (id, user_id, name, token_hash, prefix, scopes, expires_at) values ($1, $2, $3, $4, $5, $6, case when $7::int is null then null else now() + make_interval(days => $7::int) end)",
      [id, userId, name, sha256(token), token.slice(0, 10), scopes, expiresDays ?? null]);
    return { id, token };
  }

  async listTokens(userId: string) {
    return this.sql.query<{ id: string; name: string; prefix: string; scopes: string[]; created_at: Date; last_used_at: Date | null; expires_at: Date | null; oauth: boolean }>(
      `select id, name, prefix, scopes, created_at, last_used_at, client_id is not null as oauth,
       case when client_id is null then expires_at else refresh_expires_at end as expires_at
       from access_tokens where user_id = $1 order by created_at desc`, [userId]);
  }

  async revokeToken(userId: string, id: string) {
    const r = await this.sql.query("delete from access_tokens where id = $1 and user_id = $2 returning id", [id, userId]);
    if (!r.length) throw httpError(404, "Token nicht gefunden");
  }

  async tokenPrincipal(token: string): Promise<Principal | undefined> {
    const r = await this.sql.one<UserRow & { scopes: string[]; token_id: string }>(
      `select u.*, t.scopes, t.id as token_id from access_tokens t join users u on u.id = t.user_id
       where t.token_hash = $1 and (t.expires_at is null or t.expires_at > now()) and not u.disabled`, [sha256(token)]);
    if (!r) return undefined;
    void this.sql.query("update access_tokens set last_used_at = now() where id = $1", [r.token_id]);
    return { user: toUser(r), via: "token", scopes: r.scopes };
  }

  // ---- Freigabelinks ----

  async createShareLink(fileId: string, role: "viewer" | "commenter", createdBy: string, expiresDays?: number, password?: string) {
    const token = secret(18);
    const id = randomUUID();
    await this.sql.query(
      "insert into share_links (id, token_hash, file_id, role, created_by, expires_at, password_hash) values ($1, $2, $3, $4, $5, case when $6::int is null then null else now() + make_interval(days => $6::int) end, $7)",
      [id, sha256(token), fileId, role, createdBy, expiresDays ?? null, password ? await hashPassword(password) : null]);
    return { id, token };
  }

  private async shareRow(token: string) {
    return this.sql.one<{ file_id: string; role: "viewer" | "commenter"; password_hash: string | null }>(
      `select l.file_id, l.role, l.password_hash from share_links l
       join files f on f.id = l.file_id join projects p on p.id = f.project_id join orgs o on o.id = p.org_id
       where l.token_hash = $1 and l.revoked_at is null and (l.expires_at is null or l.expires_at > now()) and o.allow_public_links`, [sha256(token)]);
  }

  /**
   * Freigabe aus dem Cookie: `token` bzw. bei Links mit Passwort `token.nachweis` (Nachweis = Hash aus Token und
   * Passwort-Hash; ohne das Passwort nicht zu bilden, wird mit dem Passwort ungültig).
   */
  async resolveShare(cookie: string): Promise<{ fileId: string; role: "viewer" | "commenter" } | undefined> {
    const [token = "", proof] = cookie.split(".");
    const r = await this.shareRow(token);
    if (!r) return undefined;
    if (r.password_hash) {
      const want = Buffer.from(sha256(`${token}|${r.password_hash}`));
      if (!proof || proof.length !== want.length || !timingSafeEqual(Buffer.from(proof), want)) return undefined;
    }
    return { fileId: r.file_id, role: r.role };
  }

  /** Freigabelink öffnen: prüft das Passwort und liefert den Cookie-Wert; `password` = nötig bzw. falsch */
  async openShare(token: string, password: string | undefined, ip: string): Promise<{ fileId: string; role: "viewer" | "commenter"; cookie: string } | "missing" | "password" | "wrong"> {
    const r = await this.shareRow(token);
    if (!r) return "missing";
    if (!r.password_hash) return { fileId: r.file_id, role: r.role, cookie: token };
    if (!password) return "password";
    // gleiche Bremse wie bei der Anmeldung: 10 Fehlversuche je Link und Adresse, dann 15 Minuten Pause
    const key = `share|${sha256(token)}|${ip}`;
    const a = this.attempts.get(key);
    if (a && a.n >= 10 && a.until > Date.now()) throw httpError(429, "Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.");
    if (!(await verifyPassword(password, r.password_hash))) {
      this.attempts.set(key, { n: (a && a.until > Date.now() ? a.n : 0) + 1, until: Date.now() + 15 * 60_000 });
      return "wrong";
    }
    this.attempts.delete(key);
    return { fileId: r.file_id, role: r.role, cookie: `${token}.${sha256(`${token}|${r.password_hash}`)}` };
  }

  // ---- IP-Sperren ----

  /** Netzlisten der Organisationen je Person (kurz zwischengespeichert, jede Anfrage prüft) */
  private ipLists = new Map<string, { until: number; orgs: { name: string; list: string[] }[] }>();

  /**
   * Richtlinie „Zugriff nur aus diesen Netzen“: Name der ersten Organisation der Person, deren Liste die Adresse
   * nicht enthält (dann ist nur noch Konto und Abmelden erlaubt), sonst `undefined`.
   */
  async ipBlockedBy(userId: string, ip: string | undefined): Promise<string | undefined> {
    let c = this.ipLists.get(userId);
    if (!c || c.until < Date.now()) {
      const rows = await this.sql.query<{ name: string; list: string[] }>(
        `select o.name, o.policy->'ipAllowlist' as list from org_members m join orgs o on o.id = m.org_id
          where m.user_id = $1 and (m.expires_at is null or m.expires_at > now())
            and jsonb_typeof(o.policy->'ipAllowlist') = 'array' and jsonb_array_length(o.policy->'ipAllowlist') > 0
          order by o.name`, [userId]);
      c = { until: Date.now() + 15_000, orgs: rows };
      this.ipLists.set(userId, c);
      if (this.ipLists.size > 5000) this.ipLists.delete(this.ipLists.keys().next().value!);
    }
    return c.orgs.find((o) => !ipAllowed(o.list, ip))?.name;
  }

  /** Nach dem Speichern einer Richtlinie sofort neu lesen */
  forgetIpLists() { this.ipLists.clear(); }

  // ---- Anfrage → Principal ----

  async principal(headers: { authorization?: string | undefined }, cookies: Record<string, string | undefined>): Promise<Principal> {
    const bearer = headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (bearer) {
      const p = await this.tokenPrincipal(bearer);
      if (!p) throw Object.assign(httpError(401, "Ungültiges oder abgelaufenes Token"), { bearer: true });
      return p;
    }
    const sid = cookies[SESSION_COOKIE];
    const sess = sid ? await this.session(sid) : undefined;
    const user = sess?.user;
    const shareToken = cookies[SHARE_COOKIE];
    const share = shareToken ? await this.resolveShare(shareToken) : undefined;
    return { user, via: user ? "session" : "anonymous", share, ...(sess?.mfaSetup ? { mfaSetup: true } : {}) };
  }

  // ---- OIDC ----

  providers(): { id: string; name: string }[] {
    return this.config.oidc.map((p) => ({ id: p.id, name: p.name }));
  }

  private provider(id: string): OidcProviderConfig {
    const p = this.config.oidc.find((x) => x.id === id);
    if (!p) throw httpError(404, "Unbekannter Anmeldedienst");
    return p;
  }

  private discover(p: OidcProviderConfig): Promise<oidc.Configuration> {
    let c = this.oidcConfigs.get(p.id);
    if (!c) {
      const auth = p.clientSecret ? undefined : oidc.None();
      c = p.discoveryUrl ? this.discoverInternal(p, auth) : oidc.discovery(new URL(p.issuer), p.clientId, p.clientSecret, auth,
        this.config.oidcAllowInsecure ? { execute: [oidc.allowInsecureRequests] } : undefined);
      c.catch(() => this.oidcConfigs.delete(p.id));
      this.oidcConfigs.set(p.id, c);
    }
    return c;
  }

  /**
   * Discovery über eine interne Adresse (Container-Netz): Keycloak meldet dort mit
   * KC_HOSTNAME_BACKCHANNEL_DYNAMIC die öffentliche Anmeldeseite und interne Token-/JWKS-Adressen.
   * Der gemeldete Issuer muss der konfigurierte (öffentliche) sein.
   */
  private async discoverInternal(p: OidcProviderConfig, auth: oidc.ClientAuth | undefined): Promise<oidc.Configuration> {
    const url = new URL(p.discoveryUrl!);
    if (!url.pathname.includes("/.well-known/")) url.pathname = `${url.pathname.replace(/\/$/, "")}/.well-known/openid-configuration`;
    if (url.protocol !== "https:" && !this.config.oidcAllowInsecure) throw new Error(`OIDC-Anbieter „${p.id}“: Discovery nur über https (oder MOQLI_OIDC_ALLOW_INSECURE)`);
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`OIDC-Anbieter „${p.id}“: Discovery ${url.href} → ${res.status}`);
    const metadata = await res.json() as oidc.ServerMetadata;
    if (metadata.issuer !== p.issuer) throw new Error(`OIDC-Anbieter „${p.id}“: Issuer ${metadata.issuer} passt nicht zu ${p.issuer}`);
    const config = new oidc.Configuration(metadata, p.clientId, p.clientSecret, auth);
    if (this.config.oidcAllowInsecure) oidc.allowInsecureRequests(config);
    return config;
  }

  async oidcStart(providerId: string, baseUrl: string, returnTo: string): Promise<OidcStart> {
    const p = this.provider(providerId);
    const config = await this.discover(p);
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const redirectUri = `${baseUrl}/api/auth/oidc/${p.id}/callback`;
    const now = Date.now();
    for (const [k, v] of this.pending) if (v.expires < now) this.pending.delete(k);
    this.pending.set(state, { provider: p.id, verifier, nonce, returnTo: safeReturn(returnTo), redirectUri, expires: now + 10 * 60_000 });
    const url = oidc.buildAuthorizationUrl(config, {
      ...p.authParams, redirect_uri: redirectUri, scope: p.scopes, state, nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: "S256",
    });
    return { url: url.href, state };
  }

  /** Verarbeitet den Rücksprung und legt bei Bedarf Person, Mitgliedschaft und Team-Zuordnung an. */
  async oidcCallback(providerId: string, query: string, stateCookie: string | undefined): Promise<{ user: User; returnTo: string; session: OidcSession }> {
    const params = new URLSearchParams(query);
    const state = params.get("state") ?? "";
    const pending = this.pending.get(state);
    if (!pending || pending.provider !== providerId || pending.expires < Date.now() || stateCookie !== state) {
      throw httpError(400, "Die Anmeldung ist abgelaufen oder ungültig. Bitte erneut versuchen.");
    }
    this.pending.delete(state);
    if (params.get("error")) throw httpError(401, `Anmeldung abgelehnt: ${params.get("error_description") ?? params.get("error")}`);
    const p = this.provider(providerId);
    const config = await this.discover(p);
    const tokens = await oidc.authorizationCodeGrant(config, new URL(`${pending.redirectUri}?${query}`), {
      pkceCodeVerifier: pending.verifier, expectedState: state, expectedNonce: pending.nonce, idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims) throw httpError(401, "Kein ID-Token erhalten");
    const subject = String(claims.sub);
    const email = normalizeEmail(String(claims["email"] ?? claims["preferred_username"] ?? claims["upn"] ?? ""));
    const name = String(claims["name"] ?? email);
    const groupsRaw = claims[p.groupsClaim];
    const groups = Array.isArray(groupsRaw) ? groupsRaw.map(String) : undefined;
    // Keycloak meldet unbestätigte Adressen (z. B. aus einem SAML-Anbieter ohne „E-Mail vertrauen“) mit email_verified=false
    const unverified = claims["email_verified"] === false || claims["email_verified"] === "false";

    const user = await this.sql.tx(async (sql) => {
      const linked = await sql.one<UserRow>("select u.* from identities i join users u on u.id = i.user_id where i.provider = $1 and i.subject = $2", [p.id, subject]);
      let u = linked && toUser(linked);
      if (!u && email) {
        const byEmail = await sql.one<UserRow>("select * from users where email = $1", [email]);
        if (byEmail && unverified) throw httpError(403, "Die E-Mail-Adresse ist beim Anmeldedienst nicht bestätigt; ein vorhandenes Konto wird damit nicht verknüpft.");
        if (byEmail) u = toUser(byEmail);
      }
      if (!u) {
        if (!p.autoCreate || !email) throw httpError(403, "Für dieses Konto ist kein Zugang zu Moqli eingerichtet. Bitte an die Administration wenden.");
        const org = await sql.one<{ id: string }>("select id from orgs order by created_at limit 1");
        // Richtlinie der Organisation: erlaubte Domains, Ablauf von Gastzugängen
        const policy = org ? await loadPolicy(sql, org.id) : undefined;
        if (policy) checkDomain(policy, email, p.defaultOrgRole);
        if (policy && org) await checkSeats(sql, policy, org.id, p.defaultOrgRole);
        u = await this.createUser(sql, { email, name });
        if (org) await sql.query("insert into org_members (org_id, user_id, role, expires_at) values ($1, $2, $3, $4) on conflict do nothing", [org.id, u.id, p.defaultOrgRole, policy ? membershipExpiry(policy, p.defaultOrgRole) : null]);
      }
      if (u.disabled) throw httpError(403, "Dieses Konto ist deaktiviert.");
      if (!linked) await sql.query("insert into identities (provider, subject, user_id, email) values ($1, $2, $3, $4) on conflict do nothing", [p.id, subject, u.id, email || null]);
      if (groups) await syncTeams(sql, u.id, groups);
      return u;
    });
    const sid = typeof claims["sid"] === "string" ? claims["sid"] : undefined;
    return { user, returnTo: pending.returnTo, session: { provider: p.id, subject, sid, idToken: tokens.id_token } };
  }
}

/** Gleicht Teams mit hinterlegter IdP-Gruppe an die Gruppen aus dem Token an. */
async function syncTeams(sql: Sql, userId: string, groups: string[]) {
  await sql.query(`delete from team_members tm using teams t
    where tm.team_id = t.id and tm.user_id = $1 and t.idp_group is not null and not (t.idp_group = any($2::text[]))`, [userId, groups]);
  await sql.query(`insert into team_members (team_id, user_id)
    select t.id, $1 from teams t
    join org_members om on om.org_id = t.org_id and om.user_id = $1
    where t.idp_group = any($2::text[]) on conflict do nothing`, [userId, groups]);
}

/** Nur relative Pfade innerhalb von Moqli als Rücksprungziel. */
export function safeReturn(r: string | undefined): string {
  return r && r.startsWith("/") && !r.startsWith("//") && !r.startsWith("/\\") ? r : "/";
}
