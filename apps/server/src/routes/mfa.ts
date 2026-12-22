/**
 * Zwei-Faktor-Anmeldung (Welle 15.1): zweiter Schritt beim Anmelden, Einrichtung im eigenen Konto,
 * Zurücksetzen durch die Verwaltung.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { httpError, type User } from "../access.ts";
import { SESSION_COOKIE, verifyPassword } from "../auth.ts";
import type { Rp } from "../mfa.ts";
import { looksLikeRecoveryCode, cleanCode } from "../totp.ts";
import { parse, requireUser, type Services } from "../services.ts";

const b64 = z.string().regex(/^[A-Za-z0-9_-]+$/).max(16_384);
const registration = z.object({
  clientDataJSON: b64, attestationObject: b64, transports: z.array(z.string().max(20)).max(10).optional(),
  credProps: z.object({ rk: z.boolean().optional() }).optional(),
});
const assertion = z.object({ id: b64.max(1024), clientDataJSON: b64, authenticatorData: b64, signature: b64, userHandle: b64.max(256).optional() });
/** Bestätigung einer Aktion: Passwort bzw. Code oder ein Passkey (Welle 17.3) */
const confirmBody = z.object({ confirm: z.string().max(200).optional(), passkey: assertion.optional() })
  .refine((b) => !!b.confirm || !!b.passkey, "Bitte mit Passwort, Code oder Passkey bestätigen.");

export function mfaRoutes(app: FastifyInstance, s: Services) {
  const secure = () => s.config.publicUrl?.startsWith("https://") ?? false;

  /** Herkunft für WebAuthn: öffentliche Adresse oder – ohne MOQLI_PUBLIC_URL – die angefragte (wie die Herkunftsprüfung) */
  const rp = (req: FastifyRequest): Rp => {
    const origin = s.config.publicUrl ? new URL(s.config.publicUrl).origin : `${req.protocol}://${req.host}`;
    return { origin, rpId: new URL(origin).hostname, name: "Moqli" };
  };

  async function startSession(reply: FastifyReply, req: FastifyRequest, userId: string, method: string) {
    const { token, maxAge } = await s.auth.createSession(userId, req.headers["user-agent"], undefined, req.ip);
    reply.setCookie(SESSION_COOKIE, token, { path: "/", httpOnly: true, sameSite: "lax", secure: secure(), maxAge });
    const user = await s.auth.userById(userId);
    // Passkey ohne Passwort (Welle 17.3): ein Schritt, der Passwort und zweiten Faktor ersetzt
    const data = method === "passwordless" ? { method: "passkey" } : { method: "password", secondFactor: method };
    if (user) await s.audit({ user, via: "session" }, { action: "auth.login", data });
  }

  // ---- Anmeldung mit Passkey ohne Passwort (Welle 17.3) ----

  /** Wie die Anmeldung mit Passwort nur, wenn lokale Anmeldung erlaubt ist (sonst nur SSO) */
  const requireLocal = () => { if (!s.config.localLogin) throw httpError(403, "Die Anmeldung ohne SSO ist abgeschaltet."); };

  app.post("/api/auth/passkey/options", async (req) => {
    requireLocal();
    return s.mfa.passwordlessOptions(rp(req));
  });

  app.post("/api/auth/passkey", async (req, reply) => {
    requireLocal();
    const b = parse(z.object({ response: assertion }), req.body);
    const { userId } = await s.mfa.finishPasswordless(b.response, rp(req), req.ip);
    const user = await s.auth.userById(userId);
    if (!user || user.disabled) throw httpError(401, "Dieses Konto ist deaktiviert.");
    await startSession(reply, req, userId, "passwordless");
    return { ok: true };
  });

  // ---- zweiter Schritt beim Anmelden ----

  app.post("/api/auth/login/2fa", async (req, reply) => {
    const b = parse(z.object({ ticket: z.string().max(100), code: z.string().max(40) }), req.body);
    const { userId, method } = await s.mfa.finishWithCode(b.ticket, b.code);
    await startSession(reply, req, userId, method);
    return { ok: true, recovery: method === "recovery" ? (await s.mfa.status(userId)).recoveryLeft : undefined };
  });

  app.post("/api/auth/login/passkey/options", async (req) => {
    const b = parse(z.object({ ticket: z.string().max(100) }), req.body);
    return s.mfa.passkeyLoginOptions(b.ticket, rp(req));
  });

  app.post("/api/auth/login/passkey", async (req, reply) => {
    const b = parse(z.object({ ticket: z.string().max(100), response: assertion }), req.body);
    const { userId, method } = await s.mfa.finishWithPasskey(b.ticket, b.response, rp(req));
    await startSession(reply, req, userId, method);
    return { ok: true };
  });

  // ---- eigenes Konto ----

  /** 2FA verwalten nur in der Web-App (nicht mit Zugriffstokens) */
  const sessionUser = (req: FastifyRequest): User => {
    const u = requireUser(req);
    if (req.principal.via !== "session") throw httpError(403, "Die Zwei-Faktor-Anmeldung lässt sich nur in der Web-App einrichten.");
    return u;
  };

  /** Erneut bestätigen: Passwort, ein Code (App bzw. Wiederherstellungscode) oder ein Passkey (Welle 17.3) */
  async function reauth(u: User, b: z.infer<typeof confirmBody>, req: FastifyRequest) {
    if (b.passkey) return s.mfa.verifyReauth(u.id, b.passkey, rp(req));
    const secret = b.confirm ?? "";
    s.mfa.checkLock(u.id);
    const row = await s.db.one<{ password_hash: string | null }>("select password_hash from users where id = $1", [u.id]);
    const codeLike = /^\d{6}$/.test(cleanCode(secret)) || looksLikeRecoveryCode(secret);
    if (codeLike && (await s.mfa.enabled(u.id))) {
      try { await s.mfa.verifyCode(u.id, secret); return; } catch (e) { if (!row?.password_hash) throw e; }
    }
    if (row?.password_hash && (await verifyPassword(secret, row.password_hash))) return;
    s.mfa.fail(u.id);
    throw httpError(400, row?.password_hash ? "Passwort oder Code stimmt nicht." : "Der Code stimmt nicht.");
  }

  /** Letzten Faktor entfernen, obwohl eine Organisation 2FA verlangt? */
  async function guardLast(userId: string, remaining: boolean) {
    if (!remaining && (await s.mfa.required(userId))) throw httpError(409, "Deine Organisation verlangt die Zwei-Faktor-Anmeldung. Richte zuerst einen anderen zweiten Faktor ein.");
  }

  app.get("/api/me/2fa", async (req) => {
    const u = requireUser(req);
    const [status, required] = await Promise.all([s.mfa.status(u.id), s.mfa.required(u.id)]);
    const row = await s.db.one<{ has_password: boolean; sso: boolean }>(
      "select password_hash is not null as has_password, exists (select 1 from identities i where i.user_id = users.id) as sso from users where id = $1", [u.id]);
    // sso: verknüpfte Anmeldung über einen Anmeldedienst; passwordless: Anmeldung mit Passkey ohne Passwort möglich (Welle 17.3)
    return { ...status, required, hasPassword: row?.has_password ?? false, sso: row?.sso ?? false, localLogin: s.config.localLogin,
      passwordless: s.config.localLogin && status.passkeys.some((p) => p.discoverable) };
  });

  /** Optionen, um eine Aktion mit Passkey zu bestätigen; `passwordless`: nur auffindbare (vor „Passwort entfernen“) */
  app.post("/api/me/2fa/reauth/options", async (req) => {
    const u = sessionUser(req);
    const b = parse(z.object({ passwordless: z.boolean().default(false) }), req.body ?? {});
    return s.mfa.reauthOptions(u.id, rp(req), b.passwordless);
  });

  /**
   * Passwort entfernen (Welle 17.3): nur mit mindestens einem auffindbaren Passkey, ohne SSO-Verknüpfung und wenn die
   * lokale Anmeldung erlaubt ist. Bestätigt wird mit genau so einem Passkey (mit Benutzerprüfung) – das beweist, dass
   * die Anmeldung ohne Passwort klappt. Ein neues Passwort lässt sich jederzeit wieder festlegen.
   */
  app.post("/api/me/password/remove", async (req) => {
    const u = sessionUser(req);
    const b = parse(z.object({ passkey: assertion }), req.body);
    if (!s.config.localLogin) throw httpError(409, "Ohne lokale Anmeldung lässt sich das Passwort nicht entfernen.");
    const row = await s.db.one<{ has_password: boolean; sso: boolean }>(
      "select password_hash is not null as has_password, exists (select 1 from identities i where i.user_id = users.id) as sso from users where id = $1", [u.id]);
    if (!row?.has_password) throw httpError(409, "Dein Konto hat kein Passwort.");
    if (row.sso) throw httpError(409, "Dein Konto ist mit einer SSO-Anmeldung verknüpft – das Passwort bleibt.");
    const st = await s.mfa.status(u.id);
    if (!st.passkeys.some((p) => p.discoverable)) throw httpError(409, "Richte zuerst einen Passkey für die Anmeldung ohne Passwort ein.");
    await s.mfa.verifyReauth(u.id, b.passkey, rp(req), true);
    await s.db.query("update users set password_hash = null where id = $1", [u.id]);
    await s.audit(req.principal, { action: "user.password_removed", targetType: "user", targetId: u.id });
    return { ok: true };
  });

  app.post("/api/me/2fa/totp/begin", async (req) => {
    const u = sessionUser(req);
    return s.mfa.totpBegin(u.id, u.email);
  });

  app.post("/api/me/2fa/totp/confirm", async (req) => {
    const u = sessionUser(req);
    const b = parse(z.object({ code: z.string().max(20) }), req.body);
    const r = await s.mfa.totpConfirm(u.id, b.code);
    await s.audit(req.principal, { action: "auth.mfa_enabled", targetType: "user", targetId: u.id, data: { method: "totp" } });
    return r;
  });

  app.post("/api/me/2fa/totp/disable", async (req) => {
    const u = sessionUser(req);
    const b = parse(confirmBody, req.body);
    await reauth(u, b, req);
    const st = await s.mfa.status(u.id);
    await guardLast(u.id, st.passkeys.length > 0);
    await s.mfa.totpDisable(u.id);
    await s.audit(req.principal, { action: "auth.mfa_disabled", targetType: "user", targetId: u.id, data: { method: "totp" } });
    return { ok: true };
  });

  app.post("/api/me/2fa/recovery", async (req) => {
    const u = sessionUser(req);
    const b = parse(confirmBody, req.body);
    if (!(await s.mfa.enabled(u.id))) throw httpError(400, "Erst einen zweiten Faktor einrichten.");
    await reauth(u, b, req);
    const codes = await s.mfa.newRecoveryCodes(u.id);
    await s.audit(req.principal, { action: "auth.recovery_regenerated", targetType: "user", targetId: u.id });
    return { recoveryCodes: codes };
  });

  app.post("/api/me/2fa/passkeys/options", async (req) => {
    const u = sessionUser(req);
    return s.mfa.passkeyRegisterOptions(u, rp(req));
  });

  app.post("/api/me/2fa/passkeys", async (req, reply) => {
    const u = sessionUser(req);
    const b = parse(z.object({ name: z.string().trim().min(1).max(60).default("Passkey"), response: registration }), req.body);
    const r = await s.mfa.passkeyRegister(u.id, b.response, b.name, rp(req));
    await s.audit(req.principal, { action: "auth.mfa_enabled", targetType: "user", targetId: u.id, data: { method: "passkey", name: b.name } });
    reply.status(201);
    return r;
  });

  app.patch<{ Params: { id: string } }>("/api/me/2fa/passkeys/:id", async (req) => {
    const u = sessionUser(req);
    const b = parse(z.object({ name: z.string().trim().min(1).max(60) }), req.body);
    await s.mfa.passkeyRename(u.id, req.params.id, b.name);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/me/2fa/passkeys/:id/remove", async (req) => {
    const u = sessionUser(req);
    const b = parse(confirmBody, req.body);
    await reauth(u, b, req);
    const st = await s.mfa.status(u.id);
    await guardLast(u.id, st.totp || st.passkeys.some((p) => p.id !== req.params.id));
    // Konto ohne Passwort (Welle 17.3): der letzte auffindbare Passkey ist der einzige Weg hinein
    const pw = await s.db.one<{ ok: boolean }>("select password_hash is not null or exists (select 1 from identities i where i.user_id = users.id) as ok from users where id = $1", [u.id]);
    if (!pw?.ok && !st.passkeys.some((p) => p.id !== req.params.id && p.discoverable)) {
      throw httpError(409, "Ohne Passwort ist das dein letzter Passkey für die Anmeldung. Lege zuerst ein Passwort fest oder richte einen weiteren Passkey ein.");
    }
    await s.mfa.passkeyRemove(u.id, req.params.id);
    await s.audit(req.principal, { action: "auth.mfa_disabled", targetType: "user", targetId: u.id, data: { method: "passkey" } });
    return { ok: true };
  });

  // ---- Verwaltung: zurücksetzen, wenn das Telefon weg ist ----

  app.post("/api/orgs/:orgId/members/:userId/2fa/reset", async (req) => {
    const { orgId, userId } = parse(z.object({ orgId: z.uuid(), userId: z.uuid() }), req.params);
    const myRole = await s.access.requireOrg(req.principal, orgId, "admin");
    const m = await s.db.one<{ role: string }>("select role from org_members where org_id = $1 and user_id = $2", [orgId, userId]);
    if (!m) throw httpError(404, "Mitglied nicht gefunden");
    if (m.role === "owner" && myRole !== "owner") throw httpError(403, "Nur Owner können die Zwei-Faktor-Anmeldung von Ownern zurücksetzen.");
    // Konto ohne Passwort und SSO (Welle 17.3): Zurücksetzen löschte die Passkeys und sperrte die Person aus
    const pw = await s.db.one<{ ok: boolean }>("select password_hash is not null or exists (select 1 from identities i where i.user_id = users.id) as ok from users where id = $1", [userId]);
    if (!pw?.ok) throw httpError(409, "Dieses Konto meldet sich nur mit Passkey an. Lege zuerst ein neues Passwort für das Mitglied fest.");
    await s.mfa.reset(userId);
    // bestehende Sitzungen bleiben; bei „2FA erzwingen“ führt die nächste Anfrage zur Einrichtung
    await s.audit(req.principal, { orgId, action: "auth.mfa_reset", targetType: "user", targetId: userId });
    return { ok: true };
  });
}
