/**
 * Einmalcodes nach RFC 6238 (TOTP) mit HMAC-SHA1, 30 Sekunden und 6 Stellen – das, was Authenticator-Apps
 * (Microsoft/Google Authenticator, 1Password, Bitwarden …) ohne weitere Angaben erwarten. Dazu Base32 für das
 * Geheimnis, die otpauth-Adresse für den QR-Code und Wiederherstellungscodes.
 *
 * Reine Logik ohne Datenbank, damit sie sich mit festen Zeiten testen lässt.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const TOTP_PERIOD = 30;
export const TOTP_DIGITS = 6;
/** Erlaubte Abweichung in Zeitschritten nach vorn und hinten (Uhren von Telefon und Server laufen nie ganz gleich) */
export const TOTP_WINDOW = 1;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Uint8Array): string {
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("Ungültiges Base32-Zeichen");
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** Neues Geheimnis: 20 Byte (160 Bit, wie in RFC 4226 empfohlen) als Base32 */
export const newTotpSecret = () => base32Encode(randomBytes(20));

/** HOTP (RFC 4226) für einen Zähler */
export function hotp(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(msg).digest();
  const o = h[h.length - 1]! & 0xf;
  const bin = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(bin % 10 ** digits).padStart(digits, "0");
}

/** Zeitschritt zu einem Zeitpunkt (Millisekunden) */
export const totpStep = (nowMs: number) => Math.floor(nowMs / 1000 / TOTP_PERIOD);

/** Code zu einem Zeitpunkt (für Tests und die Anzeige im Test-Authenticator) */
export const totpCode = (secretB32: string, nowMs: number) => hotp(base32Decode(secretB32), totpStep(nowMs));

/** Leerzeichen und Bindestriche entfernen („123 456“ aus der App abgetippt) */
export const cleanCode = (code: string) => code.replace(/[\s-]/g, "");

/**
 * Prüft einen Code im Zeitfenster ±TOTP_WINDOW Schritte. Liefert den passenden Zeitschritt oder null.
 * `lastStep`: zuletzt angenommener Schritt – derselbe oder ein älterer Code gilt nicht noch einmal (Schutz gegen
 * Wiederverwendung eines mitgelesenen Codes).
 */
export function verifyTotp(secretB32: string, code: string, nowMs: number, lastStep: number | null = null, window = TOTP_WINDOW): number | null {
  const c = cleanCode(code);
  if (!/^\d{6}$/.test(c)) return null;
  const key = base32Decode(secretB32);
  const now = totpStep(nowMs);
  let hit: number | null = null;
  // alle Schritte vergleichen (gleiche Laufzeit, egal welcher passt)
  for (let d = -window; d <= window; d++) {
    const step = now + d;
    if (step < 0) continue;
    if (timingSafeEqual(Buffer.from(hotp(key, step)), Buffer.from(c)) && (lastStep === null || step > lastStep) && hit === null) hit = step;
  }
  return hit;
}

/** otpauth-Adresse für den QR-Code (Key Uri Format von Google Authenticator) */
export function otpauthUri(issuer: string, account: string, secretB32: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const q = new URLSearchParams({ secret: secretB32, issuer, algorithm: "SHA1", digits: String(TOTP_DIGITS), period: String(TOTP_PERIOD) });
  return `otpauth://totp/${label}?${q}`;
}

// ---- Wiederherstellungscodes ----

const RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // ohne leicht verwechselbare Zeichen (i, l, o, 0, 1)

/** Zehn Codes der Form „abcd-efgh“ (je 8 Zeichen aus 31 → rund 40 Bit) */
export function newRecoveryCodes(n = 10): string[] {
  return Array.from({ length: n }, () => {
    const b = randomBytes(8);
    const s = [...b].map((x) => RECOVERY_ALPHABET[x % RECOVERY_ALPHABET.length]).join("");
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

/** Für den Vergleich: klein, ohne Leerzeichen und Bindestriche */
export const normalizeRecoveryCode = (c: string) => c.toLowerCase().replace(/[\s-]/g, "");

/** Sieht die Eingabe wie ein Wiederherstellungscode aus (statt wie ein 6-stelliger App-Code)? */
export const looksLikeRecoveryCode = (c: string) => /^[a-z0-9]{8}$/.test(normalizeRecoveryCode(c)) && !/^\d+$/.test(normalizeRecoveryCode(c));
