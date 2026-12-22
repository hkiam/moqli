import { describe, expect, it } from "vitest";
import { assertionJSON, creationOptions, fromB64url, groupSecret, passkeyError, recoveryText, registrationJSON, requestOptions, toB64url } from "../src/twofactor.ts";

const buf = (...b: number[]) => new Uint8Array(b).buffer;

describe("Zwei-Faktor-Anmeldung im Browser (Welle 15.1)", () => {
  it("base64url hin und zurück, ohne Auffüllung", () => {
    for (const bytes of [[], [0], [251, 255], [1, 2, 3], [255, 254, 253, 252]]) {
      const s = toB64url(new Uint8Array(bytes));
      expect(s).not.toMatch(/[+/=]/);
      expect([...fromB64url(s)]).toEqual(bytes);
    }
    expect(toB64url(buf(251, 255))).toBe("-_8");
  });

  it("Optionen des Servers werden zu Puffern für die WebAuthn-API", () => {
    const c = creationOptions({
      challenge: "AQID", rp: { id: "moqli.test", name: "Moqli" }, user: { id: "dXNlcg", name: "a@b.de", displayName: "A" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }], timeout: 1000, attestation: "none",
      authenticatorSelection: { residentKey: "preferred" }, excludeCredentials: [{ type: "public-key", id: "BAU", transports: ["internal"] }],
    });
    expect([...new Uint8Array(c.challenge as ArrayBuffer)]).toEqual([1, 2, 3]);
    expect(new TextDecoder().decode(c.user.id as Uint8Array)).toBe("user");
    expect(c.excludeCredentials![0]).toMatchObject({ type: "public-key", transports: ["internal"] });
    const r = requestOptions({ challenge: "AQID", rpId: "moqli.test", timeout: 1000, userVerification: "preferred", allowCredentials: [{ type: "public-key", id: "BAU", transports: [] }] });
    expect(r.rpId).toBe("moqli.test");
    expect(r.allowCredentials![0]).not.toHaveProperty("transports");
  });

  it("Antworten des Browsers werden zu base64url", () => {
    const reg = registrationJSON({ response: { clientDataJSON: buf(1), attestationObject: buf(2), getTransports: () => ["usb"] } });
    expect(reg).toEqual({ clientDataJSON: "AQ", attestationObject: "Ag", transports: ["usb"] });
    expect(registrationJSON({ response: { clientDataJSON: buf(1), attestationObject: buf(2) } }).transports).toEqual([]);
    expect(assertionJSON({ rawId: buf(9), response: { clientDataJSON: buf(1), authenticatorData: buf(2), signature: buf(3) } }))
      .toEqual({ id: "CQ", clientDataJSON: "AQ", authenticatorData: "Ag", signature: "Aw" });
  });

  it("Texte", () => {
    expect(groupSecret("ABCDEFGHIJ")).toBe("ABCD EFGH IJ");
    expect(passkeyError({ name: "NotAllowedError" })).toMatch(/abgebrochen/);
    expect(passkeyError(new Error("x"))).toBe("x");
    const t = recoveryText(["aaaa-bbbb", "cccc-dddd"], "a@b.de", "moqli.test");
    expect(t).toContain("Konto: a@b.de");
    expect(t.trim().endsWith("cccc-dddd")).toBe(true);
  });
});
