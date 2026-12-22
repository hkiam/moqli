/**
 * Zwei-Faktor-Anmeldung (Welle 15.1): Aufrufe an den Server und die Umwandlung zwischen den JSON-Optionen des
 * Servers (base64url) und der WebAuthn-API des Browsers (ArrayBuffer). Ohne React, damit es testbar bleibt.
 */
import { request } from "./api.ts";

export interface MfaStatus {
  enabled: boolean;
  totp: boolean;
  /** discoverable: taugt zur Anmeldung ohne Passwort (Welle 17.3), sonst nur zweiter Faktor */
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null; backedUp: boolean; discoverable: boolean }[];
  recoveryLeft: number;
  /** eine Organisation verlangt 2FA */
  required: boolean;
  hasPassword: boolean;
  /** mit einer SSO-Anmeldung verknüpft */
  sso: boolean;
  /** Anmeldung mit Passwort bzw. Passkey (ohne SSO) erlaubt */
  localLogin: boolean;
  /** Anmeldung mit Passkey ohne Passwort möglich (mindestens ein auffindbarer Passkey) */
  passwordless: boolean;
}

/** Antwort der Anmeldung, wenn ein zweiter Schritt nötig ist */
export interface MfaChallenge { ticket: string; totp: boolean; passkey: boolean; recovery: boolean }
export type LoginResult = { ok: true } | { ok: false; mfa: MfaChallenge };

// ---- base64url ----

export function toB64url(b: ArrayBuffer | Uint8Array): string {
  const bytes = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(b.length));
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

// ---- Optionen des Servers → Browser ----

interface CredRef { type: "public-key"; id: string; transports?: string[] }
export interface ServerCreationOptions {
  challenge: string; rp: { id: string; name: string }; user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: "public-key"; alg: number }[]; timeout: number; attestation: AttestationConveyancePreference;
  authenticatorSelection: AuthenticatorSelectionCriteria; excludeCredentials: CredRef[];
  extensions?: AuthenticationExtensionsClientInputs;
}
export interface ServerRequestOptions { challenge: string; rpId: string; timeout: number; userVerification: UserVerificationRequirement; allowCredentials: CredRef[] }

const descriptor = (c: CredRef): PublicKeyCredentialDescriptor => ({ type: "public-key", id: fromB64url(c.id), ...(c.transports?.length ? { transports: c.transports as AuthenticatorTransport[] } : {}) });

export function creationOptions(o: ServerCreationOptions): PublicKeyCredentialCreationOptions {
  return {
    challenge: fromB64url(o.challenge), rp: o.rp,
    user: { id: fromB64url(o.user.id), name: o.user.name, displayName: o.user.displayName },
    pubKeyCredParams: o.pubKeyCredParams, timeout: o.timeout, attestation: o.attestation,
    authenticatorSelection: o.authenticatorSelection, excludeCredentials: o.excludeCredentials.map(descriptor),
    ...(o.extensions ? { extensions: o.extensions } : {}),
  };
}

export function requestOptions(o: ServerRequestOptions): PublicKeyCredentialRequestOptions {
  return { challenge: fromB64url(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: o.userVerification, allowCredentials: o.allowCredentials.map(descriptor) };
}

// ---- Antworten des Browsers → Server ----

interface AttestationLike { clientDataJSON: ArrayBuffer; attestationObject: ArrayBuffer; getTransports?: () => string[] }
interface AssertionLike { clientDataJSON: ArrayBuffer; authenticatorData: ArrayBuffer; signature: ArrayBuffer; userHandle?: ArrayBuffer | null }

/** Antwort der Einrichtung; credProps.rk meldet, ob der Passkey auffindbar ist (Welle 17.3) */
export function registrationJSON(cred: { response: unknown; getClientExtensionResults?: () => AuthenticationExtensionsClientOutputs }) {
  const r = cred.response as AttestationLike;
  const rk = cred.getClientExtensionResults?.().credProps?.rk;
  return { clientDataJSON: toB64url(r.clientDataJSON), attestationObject: toB64url(r.attestationObject), transports: r.getTransports?.() ?? [], ...(typeof rk === "boolean" ? { credProps: { rk } } : {}) };
}

export type AssertionJSON = ReturnType<typeof assertionJSON>;

export function assertionJSON(cred: { rawId: ArrayBuffer; response: unknown }) {
  const r = cred.response as AssertionLike;
  return {
    id: toB64url(cred.rawId), clientDataJSON: toB64url(r.clientDataJSON), authenticatorData: toB64url(r.authenticatorData), signature: toB64url(r.signature),
    ...(r.userHandle && r.userHandle.byteLength ? { userHandle: toB64url(r.userHandle) } : {}),
  };
}

/** Kann dieser Browser Passkeys? (auf http nur unter localhost) */
export const passkeysSupported = () => typeof window !== "undefined" && !!window.PublicKeyCredential && !!navigator.credentials && window.isSecureContext;

/** Abbruch im Systemdialog: keine Fehlermeldung, nur Hinweis */
export function passkeyError(e: unknown): string {
  const name = (e as { name?: string }).name;
  if (name === "NotAllowedError" || name === "AbortError") return "Vorgang abgebrochen oder Zeit abgelaufen.";
  if (name === "InvalidStateError") return "Dieser Passkey ist bereits eingerichtet.";
  if (name === "SecurityError") return "Passkeys gehen nur über https oder auf localhost.";
  return (e as Error).message ?? String(e);
}

/** Geheimnis zum Abtippen in Vierergruppen */
export const groupSecret = (s: string) => s.replace(/(.{4})(?=.)/g, "$1 ");

/** Codes als Textdatei zum Aufbewahren */
export const recoveryText = (codes: string[], account: string, host: string) =>
  `Moqli – Wiederherstellungscodes\nKonto: ${account}\nServer: ${host}\n\nJeder Code gilt einmal, wenn die Authenticator-App oder der Passkey nicht verfügbar ist.\n\n${codes.join("\n")}\n`;

// ---- Server ----

/** Bestätigung einer Aktion: Passwort bzw. Code oder ein Passkey (Welle 17.3) */
export type Confirm = { confirm: string } | { passkey: AssertionJSON };

export const mfaApi = {
  status: () => request<MfaStatus>("GET", "/api/me/2fa"),
  totpBegin: () => request<{ secret: string; uri: string }>("POST", "/api/me/2fa/totp/begin", {}),
  totpConfirm: (code: string) => request<{ recoveryCodes: string[] | null }>("POST", "/api/me/2fa/totp/confirm", { code }),
  totpDisable: (c: Confirm) => request<{ ok: true }>("POST", "/api/me/2fa/totp/disable", c),
  recovery: (c: Confirm) => request<{ recoveryCodes: string[] }>("POST", "/api/me/2fa/recovery", c),
  passkeyRemove: (id: string, c: Confirm) => request<{ ok: true }>("POST", `/api/me/2fa/passkeys/${encodeURIComponent(id)}/remove`, c),
  /** Aktion mit Passkey bestätigen; `passwordless`: nur auffindbare Passkeys mit Benutzerprüfung */
  async reauthPasskey(passwordless = false): Promise<{ passkey: AssertionJSON }> {
    const o = await request<ServerRequestOptions>("POST", "/api/me/2fa/reauth/options", { passwordless });
    const cred = await navigator.credentials.get({ publicKey: requestOptions(o) });
    if (!cred) throw new Error("Kein Passkey gewählt");
    return { passkey: assertionJSON(cred as PublicKeyCredential) };
  },
  /** Passwort entfernen (Welle 17.3): mit auffindbarem Passkey bestätigen */
  async removePassword() {
    const c = await mfaApi.reauthPasskey(true);
    return request<{ ok: true }>("POST", "/api/me/password/remove", c);
  },
  passkeyRename: (id: string, name: string) => request<{ ok: true }>("PATCH", `/api/me/2fa/passkeys/${encodeURIComponent(id)}`, { name }),
  /** Passkey anlegen: Optionen holen, Systemdialog, Antwort prüfen lassen */
  async passkeyAdd(name: string) {
    const o = await request<ServerCreationOptions>("POST", "/api/me/2fa/passkeys/options", {});
    const cred = await navigator.credentials.create({ publicKey: creationOptions(o) });
    if (!cred) throw new Error("Kein Passkey erstellt");
    return request<{ id: string; recoveryCodes: string[] | null }>("POST", "/api/me/2fa/passkeys", { name, response: registrationJSON(cred as PublicKeyCredential) });
  },
  login: (email: string, password: string) => request<LoginResult>("POST", "/api/auth/login", { email, password }),
  loginCode: (ticket: string, code: string) => request<{ ok: true; recovery?: number }>("POST", "/api/auth/login/2fa", { ticket, code }),
  async loginPasskey(ticket: string) {
    const o = await request<ServerRequestOptions>("POST", "/api/auth/login/passkey/options", { ticket });
    const cred = await navigator.credentials.get({ publicKey: requestOptions(o) });
    if (!cred) throw new Error("Kein Passkey gewählt");
    return request<{ ok: true }>("POST", "/api/auth/login/passkey", { ticket, response: assertionJSON(cred as PublicKeyCredential) });
  },
  /** Anmeldung mit Passkey ohne Passwort (Welle 17.3) – Optionen holen, Systemdialog, Antwort prüfen lassen */
  passwordlessOptions: () => request<ServerRequestOptions>("POST", "/api/auth/passkey/options", {}),
  passwordlessFinish: (response: AssertionJSON) => request<{ ok: true }>("POST", "/api/auth/passkey", { response }),
  /** Verwaltung: zurücksetzen, wenn das Telefon verloren ist */
  reset: (orgId: string, userId: string) => request<{ ok: true }>("POST", `/api/orgs/${orgId}/members/${userId}/2fa/reset`, {}),
};
