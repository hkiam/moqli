/**
 * Passkeys (WebAuthn Level 2) als zweiter Faktor – schlanke eigene Umsetzung statt einer Bibliothek:
 * Moqli fordert keine Bescheinigung des Geräts an (attestation "none"), braucht also weder Zertifikatsketten noch
 * Hersteller-Metadaten. Zu prüfen bleiben Challenge, Herkunft, RP-ID, Flags, Signatur und Zähler; dafür genügen ein
 * kleiner CBOR-Leser und node:crypto (ES256, RS256, EdDSA).
 *
 * Reine Logik ohne Datenbank; Tests bilden ein Authenticator-Gerät mit erzeugten Schlüsseln nach.
 */
import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";

/** Öffentlicher Schlüssel als JWK (so in der Datenbank gespeichert) */
export interface Jwk { kty: string; crv?: string; x?: string; y?: string; n?: string; e?: string }

export const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
export const fromB64url = (s: string) => Buffer.from(s, "base64url");
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest();

// ---- CBOR (RFC 8949), nur was WebAuthn braucht: Zahlen, Bytes, Text, Listen, Maps, einfache Werte ----

export type Cbor = number | bigint | Buffer | string | boolean | null | undefined | Cbor[] | Map<Cbor, Cbor>;

export function decodeCbor(buf: Buffer, start = 0): { value: Cbor; end: number } {
  let p = start;
  const need = (n: number) => { if (p + n > buf.length) throw new Error("CBOR: Daten zu kurz"); };
  const readLen = (info: number): number => {
    if (info < 24) return info;
    if (info === 24) { need(1); return buf[p++]!; }
    if (info === 25) { need(2); const v = buf.readUInt16BE(p); p += 2; return v; }
    if (info === 26) { need(4); const v = buf.readUInt32BE(p); p += 4; return v; }
    if (info === 27) { need(8); const v = buf.readBigUInt64BE(p); p += 8; if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("CBOR: Zahl zu groß"); return Number(v); }
    throw new Error("CBOR: unbestimmte Längen werden nicht unterstützt");
  };
  const item = (depth: number): Cbor => {
    if (depth > 16) throw new Error("CBOR: zu tief verschachtelt");
    need(1);
    const b = buf[p++]!;
    const major = b >> 5, info = b & 31;
    switch (major) {
      case 0: return readLen(info);
      case 1: return -1 - readLen(info);
      case 2: { const n = readLen(info); need(n); const v = Buffer.from(buf.subarray(p, p + n)); p += n; return v; }
      case 3: { const n = readLen(info); need(n); const v = buf.toString("utf8", p, p + n); p += n; return v; }
      case 4: { const n = readLen(info); const a: Cbor[] = []; for (let i = 0; i < n; i++) a.push(item(depth + 1)); return a; }
      case 5: { const n = readLen(info); const m = new Map<Cbor, Cbor>(); for (let i = 0; i < n; i++) { const k = item(depth + 1); m.set(k, item(depth + 1)); } return m; }
      case 6: readLen(info); return item(depth + 1); // Tag ignorieren
      default:
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        if (info === 23) return undefined;
        throw new Error("CBOR: Gleitkommazahlen werden nicht unterstützt");
    }
  };
  const value = item(0);
  return { value, end: p };
}

// ---- Authenticator-Daten ----

export interface AuthData {
  rpIdHash: Buffer;
  flags: { up: boolean; uv: boolean; be: boolean; bs: boolean; at: boolean; ed: boolean };
  signCount: number;
  credential?: { aaguid: Buffer; id: Buffer; publicKey: Map<Cbor, Cbor> };
}

export function parseAuthData(d: Buffer): AuthData {
  if (d.length < 37) throw new Error("Authenticator-Daten zu kurz");
  const f = d[32]!;
  const flags = { up: !!(f & 0x01), uv: !!(f & 0x04), be: !!(f & 0x08), bs: !!(f & 0x10), at: !!(f & 0x40), ed: !!(f & 0x80) };
  const out: AuthData = { rpIdHash: d.subarray(0, 32), flags, signCount: d.readUInt32BE(33) };
  if (flags.at) {
    if (d.length < 55) throw new Error("Authenticator-Daten ohne Schlüssel");
    const aaguid = d.subarray(37, 53);
    const len = d.readUInt16BE(53);
    if (d.length < 55 + len) throw new Error("Authenticator-Daten: Kennung zu kurz");
    const id = d.subarray(55, 55 + len);
    const { value } = decodeCbor(d, 55 + len);
    if (!(value instanceof Map)) throw new Error("Öffentlicher Schlüssel fehlt");
    out.credential = { aaguid, id, publicKey: value };
  }
  return out;
}

// ---- COSE-Schlüssel → JWK ----

export const COSE_ALGS = [-7, -8, -257] as const; // ES256, EdDSA, RS256
export type CoseAlg = typeof COSE_ALGS[number];

export function coseToJwk(k: Map<Cbor, Cbor>): { jwk: Jwk; alg: CoseAlg } {
  const kty = k.get(1), alg = k.get(3);
  const bytes = (key: number) => { const v = k.get(key); if (!Buffer.isBuffer(v)) throw new Error("COSE-Schlüssel unvollständig"); return v.toString("base64url"); };
  if (kty === 2 && alg === -7) {
    if (k.get(-1) !== 1) throw new Error("Nur die Kurve P-256 wird unterstützt");
    return { jwk: { kty: "EC", crv: "P-256", x: bytes(-2), y: bytes(-3) }, alg: -7 };
  }
  if (kty === 1 && alg === -8) {
    if (k.get(-1) !== 6) throw new Error("Nur Ed25519 wird unterstützt");
    return { jwk: { kty: "OKP", crv: "Ed25519", x: bytes(-2) }, alg: -8 };
  }
  if (kty === 3 && alg === -257) return { jwk: { kty: "RSA", n: bytes(-1), e: bytes(-2) }, alg: -257 };
  throw new Error(`Schlüsselart wird nicht unterstützt (kty ${String(kty)}, alg ${String(alg)})`);
}

export function verifySignature(alg: CoseAlg, jwk: Jwk, data: Buffer, sig: Buffer): boolean {
  try {
    const key = createPublicKey({ key: { ...jwk }, format: "jwk" });
    return cryptoVerify(alg === -8 ? null : "sha256", data, key, sig); // ES256: DER-Signatur wie von WebAuthn geliefert
  } catch { return false; }
}

// ---- Client-Daten ----

interface ClientData { type: string; challenge: string; origin: string; crossOrigin?: boolean }

function checkClientData(raw: Buffer, type: "webauthn.create" | "webauthn.get", challenge: string, origins: string[]): void {
  let c: ClientData;
  try { c = JSON.parse(raw.toString("utf8")) as ClientData; } catch { throw new Error("Client-Daten unlesbar"); }
  if (c.type !== type) throw new Error("Falscher Vorgang");
  if (c.challenge !== challenge) throw new Error("Challenge passt nicht – bitte erneut versuchen");
  if (!origins.includes(c.origin)) throw new Error(`Herkunft ${c.origin} passt nicht zu Moqli`);
  if (c.crossOrigin) throw new Error("Aufruf aus fremdem Rahmen abgelehnt");
}

function checkRp(a: AuthData, rpId: string) {
  if (!a.rpIdHash.equals(sha256(Buffer.from(rpId)))) throw new Error("Passkey gehört zu einer anderen Adresse");
  if (!a.flags.up) throw new Error("Keine Bestätigung am Gerät");
}

export interface Expect { challenge: string; origins: string[]; rpId: string }

export interface RegistrationResponse {
  clientDataJSON: string; attestationObject: string; transports?: string[] | undefined;
  /** Ergebnis der Erweiterung credProps (Welle 17.3): rk = auffindbarer Schlüssel (resident key); fehlt bei älteren Browsern */
  credProps?: { rk?: boolean | undefined } | undefined;
}
export interface NewCredential {
  id: string; publicKey: Jwk; alg: CoseAlg; signCount: number; backedUp: boolean;
  /** Gerät hat die Person geprüft (PIN, Biometrie) */
  uv: boolean;
  /**
   * Auffindbar (Welle 17.3): taugt zur Anmeldung ohne Passwort. Laut credProps; ohne die Angabe gelten synchronisierbare
   * Passkeys (Flag BE) als auffindbar – die gibt es nur als discoverable credential. Ohne Benutzerprüfung nie.
   */
  discoverable: boolean;
}

/** Antwort von navigator.credentials.create prüfen (Felder base64url) */
export function verifyRegistration(r: RegistrationResponse, e: Expect): NewCredential {
  checkClientData(fromB64url(r.clientDataJSON), "webauthn.create", e.challenge, e.origins);
  const att = decodeCbor(fromB64url(r.attestationObject)).value;
  if (!(att instanceof Map)) throw new Error("Bescheinigung unlesbar");
  const authData = att.get("authData");
  if (!Buffer.isBuffer(authData)) throw new Error("Authenticator-Daten fehlen");
  const a = parseAuthData(authData);
  checkRp(a, e.rpId);
  if (!a.credential) throw new Error("Kein neuer Schlüssel");
  const { jwk, alg } = coseToJwk(a.credential.publicKey);
  const rk = r.credProps?.rk;
  const discoverable = a.flags.uv && (rk === undefined ? a.flags.be : rk);
  return { id: b64url(a.credential.id), publicKey: jwk, alg, signCount: a.signCount, backedUp: a.flags.bs, uv: a.flags.uv, discoverable };
}

export interface AssertionResponse { id: string; clientDataJSON: string; authenticatorData: string; signature: string; userHandle?: string | undefined }

/** Challenge aus den Client-Daten lesen, ohne sie zu prüfen (Anmeldung ohne Passwort: Challenge nachschlagen) */
export function clientDataChallenge(clientDataJSON: string): string | undefined {
  try {
    const c = JSON.parse(fromB64url(clientDataJSON).toString("utf8")) as Partial<ClientData>;
    return typeof c.challenge === "string" && c.challenge.length <= 200 ? c.challenge : undefined;
  } catch { return undefined; }
}

/**
 * Antwort von navigator.credentials.get prüfen; liefert den neuen Zählerstand.
 * `requireUv` (Anmeldung ohne Passwort, Welle 17.3): das Gerät muss die Person geprüft haben (PIN, Biometrie).
 */
export function verifyAssertion(r: AssertionResponse, e: Expect & { requireUv?: boolean }, cred: { publicKey: Jwk; alg: CoseAlg; signCount: number }): { signCount: number } {
  const clientData = fromB64url(r.clientDataJSON);
  checkClientData(clientData, "webauthn.get", e.challenge, e.origins);
  const authData = fromB64url(r.authenticatorData);
  const a = parseAuthData(authData);
  checkRp(a, e.rpId);
  if (e.requireUv && !a.flags.uv) throw new Error("Das Gerät hat dich nicht geprüft (PIN, Fingerabdruck oder Gesicht nötig)");
  if (!verifySignature(cred.alg, cred.publicKey, Buffer.concat([authData, sha256(clientData)]), fromB64url(r.signature))) throw new Error("Signatur ungültig");
  // Zähler: Geräte mit Zähler müssen hochzählen (sonst vermutlich geklont); synchronisierte Passkeys melden immer 0
  if ((a.signCount > 0 || cred.signCount > 0) && a.signCount <= cred.signCount) throw new Error("Zählerstand des Passkeys ist zu niedrig");
  return { signCount: a.signCount };
}
