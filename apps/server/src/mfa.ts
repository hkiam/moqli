/**
 * Zwei-Faktor-Anmeldung (Welle 15.1) für lokale Konten: Authenticator-App (TOTP), Passkeys (WebAuthn) und
 * Wiederherstellungscodes. Bei SSO übernimmt der Anmeldedienst die MFA; OIDC-Sitzungen sind ausgenommen.
 *
 * Ablauf beim Anmelden: Passwort stimmt → statt einer Sitzung gibt es ein kurzlebiges Ticket (5 Minuten, im
 * Speicher wie die OIDC-Anmeldungen). Mit Ticket und Code bzw. Passkey entsteht die Sitzung.
 * Bremse: 5 Fehlversuche je Ticket (danach erneut mit Passwort), 10 Fehlversuche je Person in 15 Minuten.
 */
import { createHash, randomBytes } from "node:crypto";
import { httpError } from "./access.ts";
import type { Sql } from "./db.ts";
import type { Secrets } from "./secrets.ts";
import { looksLikeRecoveryCode, newRecoveryCodes, newTotpSecret, normalizeRecoveryCode, otpauthUri, verifyTotp } from "./totp.ts";
import { b64url, clientDataChallenge, COSE_ALGS, fromB64url, verifyAssertion, verifyRegistration, type AssertionResponse, type CoseAlg, type Jwk, type RegistrationResponse } from "./webauthn.ts";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const TICKET_MS = 5 * 60_000;
const CHALLENGE_MS = 5 * 60_000;
const TICKET_FAILS = 5;
const USER_FAILS = 10;
const LOCK_MS = 15 * 60_000;
/** Höchstzahl offener Challenges für die Anmeldung ohne Passwort (Schutz des Speichers) */
const MAX_LOGIN_CHALLENGES = 10_000;

export interface MfaStatus {
  /** mindestens ein zweiter Faktor aktiv */
  enabled: boolean;
  totp: boolean;
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null; backedUp: boolean; discoverable: boolean }[];
  /** verbleibende Wiederherstellungscodes */
  recoveryLeft: number;
}

/** Herkunft für WebAuthn: erlaubte Origins und RP-ID (Hostname) */
export interface Rp { origin: string; rpId: string; name: string }

interface Ticket { userId: string; expires: number; fails: number; challenge?: string | undefined }

/** SQL: Person hat einen aktiven zweiten Faktor (Tabelle users als u) */
export const HAS_MFA_SQL = "(u.totp_enabled_at is not null or exists (select 1 from passkeys pk where pk.user_id = u.id))";
/** SQL: eine Organisation der Person verlangt 2FA (Tabelle users als u) */
export const MFA_REQUIRED_SQL = `exists (select 1 from org_members om join orgs o on o.id = om.org_id
  where om.user_id = u.id and (om.expires_at is null or om.expires_at > now()) and (o.policy->>'require2fa') = 'true')`;

export class Mfa {
  private tickets = new Map<string, Ticket>();
  private challenges = new Map<string, { challenge: string; expires: number }>();
  private fails = new Map<string, { n: number; until: number }>();
  /** Anmeldung ohne Passwort (Welle 17.3): ausgegebene Challenges → Ablauf; jede gilt einmal */
  private loginChallenges = new Map<string, number>();

  constructor(private readonly sql: Sql, private readonly secrets: Secrets, private readonly now: () => number = () => Date.now()) {}

  // ---- Status ----

  async status(userId: string): Promise<MfaStatus> {
    const u = await this.sql.one<{ totp: boolean; left: number }>(
      "select totp_enabled_at is not null as totp, (select count(*)::int from recovery_codes where user_id = $1 and used_at is null) as left from users where id = $1", [userId]);
    const pks = await this.sql.query<{ id: string; name: string; created_at: Date; last_used_at: Date | null; backed_up: boolean; discoverable: boolean }>(
      "select id, name, created_at, last_used_at, backed_up, discoverable from passkeys where user_id = $1 order by created_at", [userId]);
    const passkeys = pks.map((p) => ({ id: p.id, name: p.name, createdAt: new Date(p.created_at).toISOString(), lastUsedAt: p.last_used_at ? new Date(p.last_used_at).toISOString() : null, backedUp: p.backed_up, discoverable: p.discoverable }));
    const totp = !!u?.totp;
    return { enabled: totp || passkeys.length > 0, totp, passkeys, recoveryLeft: u?.left ?? 0 };
  }

  async enabled(userId: string): Promise<boolean> {
    return !!(await this.sql.one(`select 1 from users u where u.id = $1 and ${HAS_MFA_SQL}`, [userId]));
  }

  /** Verlangt eine Organisation der Person 2FA? */
  async required(userId: string): Promise<boolean> {
    return !!(await this.sql.one(`select 1 from users u where u.id = $1 and ${MFA_REQUIRED_SQL}`, [userId]));
  }

  // ---- Bremse ----

  /** 429, wenn die Person (bzw. die IP bei der Anmeldung ohne Passwort, Schlüssel `ip|…`) zu viele Fehlversuche hatte */
  checkLock(userId: string, message = "Zu viele falsche Codes. Bitte in 15 Minuten erneut versuchen.") {
    const f = this.fails.get(userId);
    if (f && f.n >= USER_FAILS && f.until > this.now()) throw httpError(429, message);
  }

  /** Fehlversuch zählen (Codes, Passwort beim Bestätigen) */
  fail(userId: string) {
    const f = this.fails.get(userId);
    this.fails.set(userId, { n: (f && f.until > this.now() ? f.n : 0) + 1, until: this.now() + LOCK_MS });
  }

  // ---- Authenticator-App ----

  /** Einrichtung beginnen: neues (noch nicht aktives) Geheimnis; ersetzt eine angefangene Einrichtung */
  async totpBegin(userId: string, account: string, issuer = "Moqli"): Promise<{ secret: string; uri: string }> {
    const r = await this.sql.one<{ on: boolean }>("select totp_enabled_at is not null as on from users where id = $1", [userId]);
    if (r?.on) throw httpError(409, "Die Authenticator-App ist bereits eingerichtet.");
    const secret = newTotpSecret();
    await this.sql.query("update users set totp_secret = $2, totp_last_step = null where id = $1", [userId, this.secrets.seal(secret)]);
    return { secret, uri: otpauthUri(issuer, account, secret) };
  }

  /** Einrichtung mit dem ersten Code abschließen; liefert neue Wiederherstellungscodes, wenn es der erste Faktor ist */
  async totpConfirm(userId: string, code: string): Promise<{ recoveryCodes: string[] | null }> {
    this.checkLock(userId);
    const r = await this.sql.one<{ secret: string | null; on: boolean }>("select totp_secret as secret, totp_enabled_at is not null as on from users where id = $1", [userId]);
    if (r?.on) throw httpError(409, "Die Authenticator-App ist bereits eingerichtet.");
    if (!r?.secret) throw httpError(400, "Bitte die Einrichtung neu beginnen.");
    const step = verifyTotp(this.secrets.open(r.secret), code, this.now());
    if (step === null) { this.fail(userId); throw httpError(400, "Der Code stimmt nicht. Bitte den aktuellen Code aus der App eingeben."); }
    const first = !(await this.enabled(userId));
    await this.sql.query("update users set totp_enabled_at = now(), totp_last_step = $2 where id = $1", [userId, step]);
    return { recoveryCodes: first ? await this.newRecoveryCodes(userId) : null };
  }

  async totpDisable(userId: string) {
    await this.sql.query("update users set totp_secret = null, totp_enabled_at = null, totp_last_step = null where id = $1", [userId]);
    await this.cleanupIfNone(userId);
  }

  /** Ohne zweiten Faktor sind die Wiederherstellungscodes wertlos – löschen */
  private async cleanupIfNone(userId: string) {
    if (!(await this.enabled(userId))) await this.sql.query("delete from recovery_codes where user_id = $1", [userId]);
  }

  // ---- Wiederherstellungscodes ----

  async newRecoveryCodes(userId: string): Promise<string[]> {
    const codes = newRecoveryCodes();
    await this.sql.tx(async (sql) => {
      await sql.query("delete from recovery_codes where user_id = $1", [userId]);
      for (const c of codes) await sql.query("insert into recovery_codes (user_id, code_hash) values ($1, $2)", [userId, sha256(normalizeRecoveryCode(c))]);
    });
    return codes;
  }

  /**
   * Code prüfen: 6 Ziffern aus der App oder ein Wiederherstellungscode (wird verbraucht).
   * Liefert die Art des Codes; falsch → 400 bzw. 429 bei zu vielen Fehlversuchen.
   */
  async verifyCode(userId: string, code: string): Promise<"totp" | "recovery"> {
    this.checkLock(userId);
    if (looksLikeRecoveryCode(code)) {
      const r = await this.sql.query("update recovery_codes set used_at = now() where user_id = $1 and code_hash = $2 and used_at is null returning code_hash",
        [userId, sha256(normalizeRecoveryCode(code))]);
      if (r.length) { this.fails.delete(userId); return "recovery"; }
    } else {
      const u = await this.sql.one<{ secret: string | null; last: string | null }>(
        "select totp_secret as secret, totp_last_step::text as last from users where id = $1 and totp_enabled_at is not null", [userId]);
      const step = u?.secret ? verifyTotp(this.secrets.open(u.secret), code, this.now(), u.last === null ? null : Number(u.last)) : null;
      if (step !== null) {
        // gleichzeitige Anmeldung mit demselben Code: nur eine gewinnt
        const ok = await this.sql.query("update users set totp_last_step = $2 where id = $1 and (totp_last_step is null or totp_last_step < $2) returning id", [userId, step]);
        if (ok.length) { this.fails.delete(userId); return "totp"; }
      }
    }
    this.fail(userId);
    throw httpError(400, "Der Code stimmt nicht.");
  }

  // ---- Passkeys ----

  async passkeyRegisterOptions(user: { id: string; email: string; name: string }, rp: Rp) {
    const challenge = b64url(randomBytes(32));
    this.challenges.set(`reg|${user.id}`, { challenge, expires: this.now() + CHALLENGE_MS });
    const existing = await this.sql.query<{ id: string; transports: string[] }>("select id, transports from passkeys where user_id = $1", [user.id]);
    return {
      challenge,
      rp: { id: rp.rpId, name: rp.name },
      user: { id: b64url(Buffer.from(user.id)), name: user.email, displayName: user.name },
      pubKeyCredParams: COSE_ALGS.map((alg) => ({ type: "public-key", alg })),
      timeout: CHALLENGE_MS,
      attestation: "none",
      // Welle 17.3: auffindbar anfordern („preferred“, damit ältere Sicherheitsschlüssel ohne Speicherplatz weiter als
      // zweiter Faktor taugen); credProps meldet, ob es geklappt hat
      authenticatorSelection: { residentKey: "preferred", requireResidentKey: false, userVerification: "preferred" },
      excludeCredentials: existing.map((c) => ({ type: "public-key", id: c.id, transports: c.transports })),
      extensions: { credProps: true },
    };
  }

  async passkeyRegister(userId: string, response: RegistrationResponse, name: string, rp: Rp): Promise<{ id: string; recoveryCodes: string[] | null }> {
    const key = `reg|${userId}`;
    const ch = this.challenges.get(key);
    this.challenges.delete(key);
    if (!ch || ch.expires < this.now()) throw httpError(400, "Die Anfrage ist abgelaufen. Bitte erneut versuchen.");
    let cred;
    try { cred = verifyRegistration(response, { challenge: ch.challenge, origins: [rp.origin], rpId: rp.rpId }); }
    catch (e) { throw httpError(400, `Passkey abgelehnt: ${(e as Error).message}`); }
    const first = !(await this.enabled(userId));
    const r = await this.sql.query(`insert into passkeys (id, user_id, name, public_key, alg, sign_count, rp_id, transports, backed_up, discoverable)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict do nothing returning id`,
      [cred.id, userId, name, JSON.stringify(cred.publicKey), cred.alg, cred.signCount, rp.rpId, (response.transports ?? []).filter((t) => /^[a-z-]{1,20}$/.test(t)).slice(0, 6), cred.backedUp, cred.discoverable]);
    if (!r.length) throw httpError(409, "Dieser Passkey ist bereits eingerichtet.");
    return { id: cred.id, recoveryCodes: first ? await this.newRecoveryCodes(userId) : null };
  }

  async passkeyRename(userId: string, id: string, name: string) {
    const r = await this.sql.query("update passkeys set name = $3 where id = $1 and user_id = $2 returning id", [id, userId, name]);
    if (!r.length) throw httpError(404, "Passkey nicht gefunden");
  }

  async passkeyRemove(userId: string, id: string) {
    const r = await this.sql.query("delete from passkeys where id = $1 and user_id = $2 returning id", [id, userId]);
    if (!r.length) throw httpError(404, "Passkey nicht gefunden");
    await this.cleanupIfNone(userId);
  }

  /** Alles zurücksetzen (Verwaltung, wenn das Telefon weg ist) */
  async reset(userId: string) {
    await this.sql.query("update users set totp_secret = null, totp_enabled_at = null, totp_last_step = null where id = $1", [userId]);
    await this.sql.query("delete from passkeys where user_id = $1", [userId]);
    await this.sql.query("delete from recovery_codes where user_id = $1", [userId]);
  }

  // ---- Anmeldung ----

  /** Nach richtigem Passwort: Ticket für den zweiten Schritt und die verfügbaren Wege */
  async startLogin(userId: string): Promise<{ ticket: string; totp: boolean; passkey: boolean; recovery: boolean }> {
    const now = this.now();
    for (const [k, v] of this.tickets) if (v.expires < now) this.tickets.delete(k);
    const ticket = b64url(randomBytes(24));
    this.tickets.set(sha256(ticket), { userId, expires: now + TICKET_MS, fails: 0 });
    const s = await this.status(userId);
    return { ticket, totp: s.totp, passkey: s.passkeys.length > 0, recovery: s.recoveryLeft > 0 };
  }

  private ticket(ticket: string): Ticket {
    const t = this.tickets.get(sha256(ticket));
    if (!t || t.expires < this.now()) throw httpError(401, "Die Anmeldung ist abgelaufen. Bitte erneut mit Passwort anmelden.");
    return t;
  }

  private ticketFail(ticket: string, t: Ticket) {
    t.fails++;
    if (t.fails >= TICKET_FAILS) this.tickets.delete(sha256(ticket));
  }

  /** Zweiter Schritt mit Code; liefert die Person (Ticket verbraucht) */
  async finishWithCode(ticket: string, code: string): Promise<{ userId: string; method: "totp" | "recovery" }> {
    const t = this.ticket(ticket);
    try {
      const method = await this.verifyCode(t.userId, code);
      this.tickets.delete(sha256(ticket));
      return { userId: t.userId, method };
    } catch (e) {
      if ((e as { statusCode?: number }).statusCode === 400) {
        this.ticketFail(ticket, t);
        if (t.fails >= TICKET_FAILS) throw httpError(401, "Zu viele falsche Codes. Bitte erneut mit Passwort anmelden.");
      }
      throw e;
    }
  }

  async passkeyLoginOptions(ticket: string, rp: Rp) {
    const t = this.ticket(ticket);
    t.challenge = b64url(randomBytes(32));
    const creds = await this.sql.query<{ id: string; transports: string[] }>("select id, transports from passkeys where user_id = $1 and rp_id = $2", [t.userId, rp.rpId]);
    if (!creds.length) throw httpError(400, "Für diese Adresse ist kein Passkey eingerichtet. Bitte den Code aus der App oder einen Wiederherstellungscode nutzen.");
    return { challenge: t.challenge, rpId: rp.rpId, timeout: CHALLENGE_MS, userVerification: "preferred", allowCredentials: creds.map((c) => ({ type: "public-key", id: c.id, transports: c.transports })) };
  }

  async finishWithPasskey(ticket: string, response: AssertionResponse, rp: Rp): Promise<{ userId: string; method: "passkey" }> {
    const t = this.ticket(ticket);
    this.checkLock(t.userId);
    const challenge = t.challenge;
    t.challenge = undefined;
    if (!challenge) throw httpError(400, "Bitte den Passkey erneut anfragen.");
    const c = await this.sql.one<{ public_key: Jwk | string; alg: number; sign_count: string }>(
      "select public_key, alg, sign_count::text as sign_count from passkeys where id = $1 and user_id = $2 and rp_id = $3", [response.id, t.userId, rp.rpId]);
    try {
      if (!c) throw new Error("Unbekannter Passkey");
      const publicKey = typeof c.public_key === "string" ? JSON.parse(c.public_key) as Jwk : c.public_key;
      const { signCount } = verifyAssertion(response, { challenge, origins: [rp.origin], rpId: rp.rpId }, { publicKey, alg: c.alg as CoseAlg, signCount: Number(c.sign_count) });
      await this.sql.query("update passkeys set sign_count = $2, last_used_at = now() where id = $1", [response.id, signCount]);
    } catch (e) {
      this.fail(t.userId);
      this.ticketFail(ticket, t);
      throw httpError(400, `Passkey abgelehnt: ${(e as Error).message}`);
    }
    this.tickets.delete(sha256(ticket));
    this.fails.delete(t.userId);
    return { userId: t.userId, method: "passkey" };
  }

  // ---- Anmeldung ohne Passwort (Welle 17.3) ----

  /**
   * Optionen für die Anmeldung mit auffindbarem Passkey: ohne allowCredentials (das Gerät bietet seine Passkeys für
   * diese Adresse an), Benutzerprüfung verlangt. Die Challenge bleibt im Speicher des Servers und gilt einmal.
   */
  passwordlessOptions(rp: Rp) {
    const now = this.now();
    for (const [k, exp] of this.loginChallenges) if (exp < now) this.loginChallenges.delete(k);
    if (this.loginChallenges.size >= MAX_LOGIN_CHALLENGES) throw httpError(429, "Gerade melden sich sehr viele an. Bitte gleich erneut versuchen.");
    const challenge = b64url(randomBytes(32));
    this.loginChallenges.set(challenge, now + CHALLENGE_MS);
    return { challenge, rpId: rp.rpId, timeout: CHALLENGE_MS, userVerification: "required" as const, allowCredentials: [] as { type: "public-key"; id: string }[] };
  }

  /**
   * Anmeldung ohne Passwort abschließen: Challenge nachschlagen und verbrauchen, Passkey über seine Kennung finden,
   * Signatur und Benutzerprüfung prüfen. Ersetzt Passwort und zweiten Faktor. Bremse: 10 Fehlversuche je Person und
   * je IP in 15 Minuten. Ein Passkey, der sich hier meldet, ist auffindbar – das Kennzeichen wird nachgetragen.
   */
  async finishPasswordless(response: AssertionResponse, rp: Rp, ip: string): Promise<{ userId: string }> {
    const ipKey = `ip|${ip}`;
    this.checkLock(ipKey, "Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.");
    const challenge = clientDataChallenge(response.clientDataJSON);
    const expires = challenge ? this.loginChallenges.get(challenge) : undefined;
    if (challenge) this.loginChallenges.delete(challenge);
    if (!challenge || expires === undefined || expires < this.now()) throw httpError(400, "Die Anfrage ist abgelaufen. Bitte erneut versuchen.");
    const c = await this.sql.one<{ user_id: string; public_key: Jwk | string; alg: number; sign_count: string }>(
      "select user_id, public_key, alg, sign_count::text as sign_count from passkeys where id = $1 and rp_id = $2", [response.id, rp.rpId]);
    if (!c) {
      this.fail(ipKey);
      throw httpError(400, "Dieser Passkey ist bei Moqli nicht (mehr) eingerichtet. Melde dich mit Passwort an.");
    }
    this.checkLock(c.user_id, "Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.");
    try {
      // userHandle = Personen-ID aus der Einrichtung; muss zum Passkey passen
      if (response.userHandle !== undefined && fromB64url(response.userHandle).toString("utf8") !== c.user_id) throw new Error("Passkey gehört zu einer anderen Person");
      const publicKey = typeof c.public_key === "string" ? JSON.parse(c.public_key) as Jwk : c.public_key;
      const { signCount } = verifyAssertion(response, { challenge, origins: [rp.origin], rpId: rp.rpId, requireUv: true }, { publicKey, alg: c.alg as CoseAlg, signCount: Number(c.sign_count) });
      await this.sql.query("update passkeys set sign_count = $2, last_used_at = now(), discoverable = true where id = $1", [response.id, signCount]);
    } catch (e) {
      this.fail(c.user_id);
      this.fail(ipKey);
      throw httpError(400, `Passkey abgelehnt: ${(e as Error).message}`);
    }
    this.fails.delete(c.user_id);
    return { userId: c.user_id };
  }

  // ---- Bestätigen mit Passkey (Welle 17.3) ----

  /**
   * Optionen, um eine Aktion im Konto mit einem Passkey zu bestätigen (statt Passwort oder Code).
   * `passwordless`: nur auffindbare Passkeys mit Benutzerprüfung (vor „Passwort entfernen“ – beweist, dass die
   * Anmeldung ohne Passwort mit diesem Gerät klappt).
   */
  async reauthOptions(userId: string, rp: Rp, passwordless = false) {
    const challenge = b64url(randomBytes(32));
    this.challenges.set(`reauth|${userId}`, { challenge, expires: this.now() + CHALLENGE_MS });
    const creds = await this.sql.query<{ id: string; transports: string[] }>(
      `select id, transports from passkeys where user_id = $1 and rp_id = $2${passwordless ? " and discoverable" : ""}`, [userId, rp.rpId]);
    if (!creds.length) throw httpError(400, passwordless ? "Kein Passkey für die Anmeldung ohne Passwort eingerichtet." : "Für diese Adresse ist kein Passkey eingerichtet.");
    return { challenge, rpId: rp.rpId, timeout: CHALLENGE_MS, userVerification: passwordless ? "required" : "preferred", allowCredentials: creds.map((c) => ({ type: "public-key", id: c.id, transports: c.transports })) };
  }

  /** Bestätigung mit Passkey prüfen (Challenge einmalig); falsch → 400 und Fehlversuch */
  async verifyReauth(userId: string, response: AssertionResponse, rp: Rp, passwordless = false) {
    this.checkLock(userId);
    const key = `reauth|${userId}`;
    const ch = this.challenges.get(key);
    this.challenges.delete(key);
    if (!ch || ch.expires < this.now()) throw httpError(400, "Die Anfrage ist abgelaufen. Bitte erneut versuchen.");
    const c = await this.sql.one<{ public_key: Jwk | string; alg: number; sign_count: string; discoverable: boolean }>(
      "select public_key, alg, sign_count::text as sign_count, discoverable from passkeys where id = $1 and user_id = $2 and rp_id = $3", [response.id, userId, rp.rpId]);
    try {
      if (!c) throw new Error("Unbekannter Passkey");
      if (passwordless && !c.discoverable) throw new Error("Dieser Passkey taugt nur als zweiter Faktor");
      const publicKey = typeof c.public_key === "string" ? JSON.parse(c.public_key) as Jwk : c.public_key;
      const { signCount } = verifyAssertion(response, { challenge: ch.challenge, origins: [rp.origin], rpId: rp.rpId, requireUv: passwordless }, { publicKey, alg: c.alg as CoseAlg, signCount: Number(c.sign_count) });
      await this.sql.query("update passkeys set sign_count = $2, last_used_at = now() where id = $1", [response.id, signCount]);
    } catch (e) {
      this.fail(userId);
      throw httpError(400, `Passkey abgelehnt: ${(e as Error).message}`);
    }
    this.fails.delete(userId);
  }
}
