import { describe, expect, it } from "vitest";
import { ConditionalPasskey, passkeySignIn, type PasskeyDeps } from "../src/passkeylogin.ts";
import { assertionJSON, creationOptions, registrationJSON } from "../src/twofactor.ts";

const buf = (...b: number[]) => new Uint8Array(b).buffer;
const OPTS = { challenge: "AQID", rpId: "moqli.test", timeout: 1000, userVerification: "required" as const, allowCredentials: [] };
const cred = () => ({ rawId: buf(1), response: { clientDataJSON: buf(2), authenticatorData: buf(3), signature: buf(4), userHandle: buf(117) } }) as unknown as Credential;
const err = (name: string) => Object.assign(new Error(name), { name });
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Nachgebildeter Browser: jede get-Anfrage wartet, bis der Test sie auflöst bzw. ablehnt */
function fakeDeps(conditional = true) {
  const calls: { o: CredentialRequestOptions; resolve(c: Credential | null): void; reject(e: unknown): void }[] = [];
  const finished: unknown[] = [];
  let optionsCount = 0;
  let failOptions = false;
  let finishError: Error | undefined;
  const deps: PasskeyDeps = {
    options: async () => { optionsCount++; if (failOptions) throw new Error("403"); return OPTS; },
    get: (o) => new Promise((resolve, reject) => {
      calls.push({ o, resolve, reject });
      o.signal?.addEventListener("abort", () => reject(err("AbortError")));
    }),
    finish: async (r) => { if (finishError) throw finishError; finished.push(r); },
    conditionalAvailable: async () => conditional,
    wait: async () => {},
  };
  return {
    deps, calls, finished,
    get optionsCount() { return optionsCount; },
    failOptions() { failOptions = true; },
    finishFails(e?: Error) { finishError = e; },
  };
}

describe("Anmeldung mit Passkey ohne Passwort im Browser (Welle 17.3)", () => {
  it("Einrichtung fragt credProps ab und meldet rk an den Server", () => {
    const c = creationOptions({
      challenge: "AQID", rp: { id: "moqli.test", name: "Moqli" }, user: { id: "dXNlcg", name: "a@b.de", displayName: "A" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }], timeout: 1000, attestation: "none",
      authenticatorSelection: { residentKey: "preferred" }, excludeCredentials: [], extensions: { credProps: true },
    });
    expect(c.extensions).toEqual({ credProps: true });
    const response = { clientDataJSON: buf(1), attestationObject: buf(2) };
    expect(registrationJSON({ response, getClientExtensionResults: () => ({ credProps: { rk: true } }) })).toMatchObject({ credProps: { rk: true } });
    expect(registrationJSON({ response, getClientExtensionResults: () => ({}) })).not.toHaveProperty("credProps");
    expect(registrationJSON({ response })).not.toHaveProperty("credProps");
  });

  it("Antwort enthält userHandle nur, wenn das Gerät eins liefert", () => {
    expect(assertionJSON(cred() as unknown as { rawId: ArrayBuffer; response: unknown }).userHandle).toBe("dQ");
    expect(assertionJSON({ rawId: buf(1), response: { clientDataJSON: buf(2), authenticatorData: buf(3), signature: buf(4), userHandle: null } })).not.toHaveProperty("userHandle");
  });

  it("Schaltfläche: Systemdialog ohne allowCredentials, Antwort an den Server", async () => {
    const f = fakeDeps();
    const p = passkeySignIn(f.deps);
    await flush();
    expect(f.calls[0]!.o.publicKey).toMatchObject({ rpId: "moqli.test", userVerification: "required", allowCredentials: [] });
    expect(f.calls[0]!.o).not.toHaveProperty("mediation");
    f.calls[0]!.resolve(cred());
    await p;
    expect(f.finished).toHaveLength(1);
  });

  it("Conditional UI: Autofill-Anfrage, Erfolg meldet onDone", async () => {
    const f = fakeDeps();
    let done = 0;
    const c = new ConditionalPasskey(f.deps, { onDone: () => done++, onError: () => {} });
    expect(await c.start()).toBe(true);
    await flush();
    expect(f.calls[0]!.o).toMatchObject({ mediation: "conditional" });
    f.calls[0]!.resolve(cred());
    await flush(); await flush();
    expect(done).toBe(1);
    expect(c.running).toBe(false);
  });

  it("Ohne Browser-Unterstützung startet nichts", async () => {
    const f = fakeDeps(false);
    expect(await new ConditionalPasskey(f.deps, { onDone: () => {}, onError: () => {} }).start()).toBe(false);
    expect(f.optionsCount).toBe(0);
  });

  it("Abgelehnter Passkey zeigt den Fehler und fragt neu an; Abbruch im Dialog still", async () => {
    const f = fakeDeps();
    const errors: string[] = [];
    const c = new ConditionalPasskey(f.deps, { onDone: () => {}, onError: (m) => errors.push(m) });
    await c.start(); await flush();
    f.calls[0]!.reject(err("NotAllowedError"));
    await flush(); await flush();
    expect(f.calls).toHaveLength(2);
    expect(errors).toEqual([]);
    f.finishFails(new Error("Passkey abgelehnt: Signatur ungültig"));
    f.calls[1]!.resolve(cred());
    await flush(); await flush(); await flush();
    expect(errors).toEqual(["Passkey abgelehnt: Signatur ungültig"]);
    expect(f.calls).toHaveLength(3);
    c.stop();
  });

  it("Challenge wird vor Ablauf erneuert; stop bricht die offene Anfrage ab", async () => {
    const f = fakeDeps();
    const c = new ConditionalPasskey(f.deps, { onDone: () => {}, onError: () => {} }, 5);
    await c.start(); await flush();
    await new Promise((r) => setTimeout(r, 20));
    expect(f.optionsCount).toBeGreaterThanOrEqual(2);
    const n = f.calls.length;
    c.stop();
    await flush(); await flush();
    expect(f.calls.at(-1)!.o.signal!.aborted).toBe(true);
    expect(f.calls.length).toBe(n);
  });

  it("Server lehnt Optionen ab: Conditional UI endet", async () => {
    const f = fakeDeps();
    f.failOptions();
    const c = new ConditionalPasskey(f.deps, { onDone: () => {}, onError: () => {} });
    await c.start(); await flush();
    expect(c.running).toBe(false);
    expect(f.calls).toHaveLength(0);
  });
});
