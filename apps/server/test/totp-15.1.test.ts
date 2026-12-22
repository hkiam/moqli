import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, looksLikeRecoveryCode, newRecoveryCodes, newTotpSecret, normalizeRecoveryCode, otpauthUri, totpCode, verifyTotp } from "../src/totp.ts";
import { decodeCbor, verifyAssertion, verifyRegistration } from "../src/webauthn.ts";
import { encodeCbor, FakeAuthenticator } from "./webauthn-sim.ts";

// RFC 6238, Anhang B: Geheimnis "12345678901234567890" (SHA1), 8 Stellen → hier die letzten 6
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("TOTP (Welle 15.1)", () => {
  it("Base32 hin und zurück", () => {
    expect(RFC_SECRET).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode("gezd gnbv-gy3t qojq gezdgnbvgy3tqojq").toString()).toBe("12345678901234567890");
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(s)).toHaveLength(20);
    expect(() => base32Decode("01")).toThrow();
  });

  it("Testvektoren aus RFC 4226 und RFC 6238", () => {
    expect(hotp(Buffer.from("12345678901234567890"), 0)).toBe("755224");
    expect(hotp(Buffer.from("12345678901234567890"), 9)).toBe("520489");
    expect(totpCode(RFC_SECRET, 59_000)).toBe("287082");
    expect(totpCode(RFC_SECRET, 1_111_111_109_000)).toBe("081804");
    expect(totpCode(RFC_SECRET, 1_111_111_111_000)).toBe("050471");
    expect(totpCode(RFC_SECRET, 1_234_567_890_000)).toBe("005924");
    expect(totpCode(RFC_SECRET, 2_000_000_000_000)).toBe("279037");
  });

  it("Zeitfenster: ein Schritt vor und zurück gilt, zwei nicht", () => {
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 30_000);
    const code = totpCode(RFC_SECRET, now);
    expect(verifyTotp(RFC_SECRET, code, now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, code, now + 30_000)).toBe(step); // Uhr des Servers 30 s voraus
    expect(verifyTotp(RFC_SECRET, code, now - 30_000)).toBe(step); // Telefon 30 s voraus
    expect(verifyTotp(RFC_SECRET, code, now + 60_000)).toBeNull(); // abgelaufen
    expect(verifyTotp(RFC_SECRET, code, now - 60_000)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, now, null, 0)).toBe(step);
  });

  it("derselbe Code gilt nur einmal, Eingabe mit Leerzeichen", () => {
    const now = 1_700_000_000_000;
    const code = totpCode(RFC_SECRET, now);
    const step = verifyTotp(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, now)!;
    expect(step).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, code, now, step)).toBeNull();
    // der Code des nächsten Schritts ist danach in Ordnung
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now + 30_000), now + 30_000, step)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, "12345", now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", now)).toBeNull();
  });

  it("otpauth-Adresse für den QR-Code", () => {
    const uri = otpauthUri("Moqli", "anna@example.org", "ABC");
    expect(uri).toBe("otpauth://totp/Moqli:anna%40example.org?secret=ABC&issuer=Moqli&algorithm=SHA1&digits=6&period=30");
  });

  it("Wiederherstellungscodes", () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) { expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/); expect(looksLikeRecoveryCode(c)).toBe(true); }
    expect(normalizeRecoveryCode(" ABCD-efgh ")).toBe("abcdefgh");
    expect(looksLikeRecoveryCode("123456")).toBe(false);
    expect(looksLikeRecoveryCode("12345678")).toBe(false);
  });
});

describe("WebAuthn (Welle 15.1)", () => {
  const origin = "https://moqli.example.org", rpId = "moqli.example.org";

  it("CBOR lesen", () => {
    const m = decodeCbor(encodeCbor(new Map<never, never>([[1 as never, 2 as never], [-2 as never, Buffer.from([1, 2]) as never], ["a" as never, [1, "x"] as never]]))).value as Map<unknown, unknown>;
    expect(m.get(1)).toBe(2);
    expect(m.get(-2)).toEqual(Buffer.from([1, 2]));
    expect(m.get("a")).toEqual([1, "x"]);
    expect(() => decodeCbor(Buffer.from([0x5f]))).toThrow();
  });

  it("Registrieren und Anmelden mit ES256", () => {
    const dev = new FakeAuthenticator(origin, rpId);
    const cred = verifyRegistration(dev.create("chal-1"), { challenge: "chal-1", origins: [origin], rpId });
    expect(cred.id).toBe(dev.id.toString("base64url"));
    expect(cred.alg).toBe(-7);
    const r = verifyAssertion(dev.get("chal-2"), { challenge: "chal-2", origins: [origin], rpId }, { ...cred });
    expect(r.signCount).toBe(1);
  });

  it("lehnt falsche Challenge, Herkunft, RP-ID, Signatur und Zähler ab", () => {
    const dev = new FakeAuthenticator(origin, rpId);
    const e = { challenge: "c", origins: [origin], rpId };
    expect(() => verifyRegistration(dev.create("anders"), e)).toThrow(/Challenge/);
    expect(() => verifyRegistration(dev.create("c", { origin: "https://evil.example" }), e)).toThrow(/Herkunft/);
    expect(() => verifyRegistration(dev.create("c", { rpId: "evil.example" }), e)).toThrow(/anderen Adresse/);
    const cred = verifyRegistration(dev.create("c"), e);
    const a = dev.get("c");
    expect(() => verifyAssertion({ ...a, signature: dev.get("x").signature }, e, cred)).toThrow(/Signatur/);
    // fremder Schlüssel
    const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
    expect(() => verifyAssertion(dev.get("c"), e, { ...cred, publicKey: { kty: "EC", crv: "P-256", x: other.x!, y: other.y! } })).toThrow(/Signatur/);
    // Zähler darf nicht zurückgehen (geklontes Gerät)
    expect(() => verifyAssertion(dev.get("c", { counter: 5 }), e, { ...cred, signCount: 7 })).toThrow(/Zähler/);
    // synchronisierte Passkeys ohne Zähler (immer 0) sind in Ordnung
    const synced = new FakeAuthenticator(origin, rpId, false);
    const sc = verifyRegistration(synced.create("c"), e);
    expect(verifyAssertion(synced.get("c"), e, sc).signCount).toBe(0);
    expect(verifyAssertion(synced.get("c"), e, sc).signCount).toBe(0);
  });
});
