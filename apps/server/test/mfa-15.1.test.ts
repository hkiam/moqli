import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { totpCode } from "../src/totp.ts";
import { Client, member, PW, setup, testApp, type TestApp } from "./helpers.ts";
import { FakeAuthenticator } from "./webauthn-sim.ts";

const ORIGIN = "http://moqli.test";

/** TOTP für eine Person einrichten; liefert Geheimnis und Wiederherstellungscodes */
async function enableTotp(c: Client) {
  const begin = (await c.post("/api/me/2fa/totp/begin")).json() as { secret: string; uri: string };
  const r = await c.post("/api/me/2fa/totp/confirm", { code: totpCode(begin.secret, Date.now()) });
  expect(r.statusCode, r.body).toBe(200);
  return { secret: begin.secret, recovery: r.json().recoveryCodes as string[] };
}

/** Zeit vorstellen, damit ein neuer Zeitschritt beginnt (derselbe Code gilt nur einmal) */
let offset = 0;
const realNow = Date.now.bind(Date);
const tick = (ms = 30_000) => { offset += ms; };

describe("Zwei-Faktor-Anmeldung (Welle 15.1)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    t = await testApp({ publicUrl: ORIGIN });
    ctx = await setup(t.app);
  });
  afterAll(async () => { vi.restoreAllMocks(); await t.close(); });

  it("Einrichtung mit der Authenticator-App", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "app@example.org");
    expect((await c.get("/api/me/2fa")).json()).toMatchObject({ enabled: false, totp: false, passkeys: [], recoveryLeft: 0, required: false, hasPassword: true });
    const begin = (await c.post("/api/me/2fa/totp/begin")).json();
    expect(begin.uri).toMatch(/^otpauth:\/\/totp\/Moqli:app%40example\.org\?secret=[A-Z2-7]{32}&issuer=Moqli/);
    expect((await c.post("/api/me/2fa/totp/confirm", { code: "000000" })).statusCode).toBe(400);
    const ok = await c.post("/api/me/2fa/totp/confirm", { code: totpCode(begin.secret, Date.now()) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().recoveryCodes).toHaveLength(10);
    expect((await c.get("/api/me/2fa")).json()).toMatchObject({ enabled: true, totp: true, recoveryLeft: 10 });
    // zweites Mal einrichten geht nicht
    expect((await c.post("/api/me/2fa/totp/begin")).statusCode).toBe(409);
    // Verwaltung sieht das Kennzeichen
    const m = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/members`)).json().find((x: { email: string }) => x.email === "app@example.org");
    expect(m.mfa).toBe(true);
  });

  it("Anmeldung fragt den zweiten Faktor ab; Code gilt nur einmal", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "login@example.org");
    const { secret } = await enableTotp(c);
    tick();
    const anon = new Client(t.app);
    const first = await anon.post("/api/auth/login", { email: "login@example.org", password: PW });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ ok: false, mfa: { totp: true, passkey: false, recovery: true } });
    expect(anon.cookie).toBe(""); // noch keine Sitzung
    const ticket = first.json().mfa.ticket as string;
    expect((await anon.post("/api/auth/login/2fa", { ticket, code: "123456" })).statusCode).toBe(400);
    const code = totpCode(secret, Date.now());
    const done = await anon.post("/api/auth/login/2fa", { ticket, code });
    expect(done.statusCode, done.body).toBe(200);
    expect((await anon.get("/api/me")).json().user.email).toBe("login@example.org");
    // Ticket ist verbraucht
    expect((await anon.post("/api/auth/login/2fa", { ticket, code })).statusCode).toBe(401);
    // derselbe Code in einer neuen Anmeldung: abgelehnt (Wiederverwendung)
    const again = new Client(t.app);
    const t2 = (await again.post("/api/auth/login", { email: "login@example.org", password: PW })).json().mfa.ticket;
    expect((await again.post("/api/auth/login/2fa", { ticket: t2, code })).statusCode).toBe(400);
    tick();
    expect((await again.post("/api/auth/login/2fa", { ticket: t2, code: totpCode(secret, Date.now()) })).statusCode).toBe(200);
  });

  it("Wiederherstellungscode gilt einmal", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "recovery@example.org");
    const { recovery } = await enableTotp(c);
    const login = async () => { const a = new Client(t.app); return { a, ticket: (await a.post("/api/auth/login", { email: "recovery@example.org", password: PW })).json().mfa.ticket as string }; };
    const one = await login();
    const r = await one.a.post("/api/auth/login/2fa", { ticket: one.ticket, code: recovery[0]!.toUpperCase() });
    expect(r.statusCode).toBe(200);
    expect(r.json().recovery).toBe(9);
    const two = await login();
    expect((await two.a.post("/api/auth/login/2fa", { ticket: two.ticket, code: recovery[0] })).statusCode).toBe(400);
    expect((await two.a.post("/api/auth/login/2fa", { ticket: two.ticket, code: recovery[1] })).statusCode).toBe(200);
    // neue Codes nur mit Passwort oder Code
    expect((await c.post("/api/me/2fa/recovery", { confirm: "falsch-falsch" })).statusCode).toBe(400);
    const fresh = await c.post("/api/me/2fa/recovery", { confirm: PW });
    expect(fresh.json().recoveryCodes).toHaveLength(10);
    expect((await c.get("/api/me/2fa")).json().recoveryLeft).toBe(10);
  });

  it("Bremse: 5 Fehlversuche je Ticket, 10 je Person; Ticket läuft nach 5 Minuten ab", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "brake@example.org");
    const { secret } = await enableTotp(c);
    const a = new Client(t.app);
    const ticket = (await a.post("/api/auth/login", { email: "brake@example.org", password: PW })).json().mfa.ticket;
    for (let i = 0; i < 4; i++) expect((await a.post("/api/auth/login/2fa", { ticket, code: "000000" })).statusCode).toBe(400);
    expect((await a.post("/api/auth/login/2fa", { ticket, code: "000000" })).statusCode).toBe(401); // 5. Fehlversuch beendet das Ticket
    tick();
    expect((await a.post("/api/auth/login/2fa", { ticket, code: totpCode(secret, Date.now()) })).statusCode).toBe(401);
    const t2 = (await a.post("/api/auth/login", { email: "brake@example.org", password: PW })).json().mfa.ticket;
    for (let i = 0; i < 4; i++) await a.post("/api/auth/login/2fa", { ticket: t2, code: "000000" });
    const t3 = (await a.post("/api/auth/login", { email: "brake@example.org", password: PW })).json().mfa.ticket;
    await a.post("/api/auth/login/2fa", { ticket: t3, code: "000000" }); // 10. Fehlversuch der Person
    expect((await a.post("/api/auth/login/2fa", { ticket: t3, code: totpCode(secret, Date.now()) })).statusCode).toBe(429);
    tick(15 * 60_000 + 1000);
    // Ablauf: Ticket älter als 5 Minuten
    const t4 = (await a.post("/api/auth/login", { email: "brake@example.org", password: PW })).json().mfa.ticket;
    tick(5 * 60_000 + 1000);
    expect((await a.post("/api/auth/login/2fa", { ticket: t4, code: totpCode(secret, Date.now()) })).statusCode).toBe(401);
    const t5 = (await a.post("/api/auth/login", { email: "brake@example.org", password: PW })).json().mfa.ticket;
    expect((await a.post("/api/auth/login/2fa", { ticket: t5, code: totpCode(secret, Date.now()) })).statusCode).toBe(200);
  });

  it("Passkey einrichten, damit anmelden, entfernen", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "passkey@example.org");
    const dev = new FakeAuthenticator(ORIGIN, "moqli.test");
    const opts = (await c.post("/api/me/2fa/passkeys/options")).json();
    expect(opts).toMatchObject({ rp: { id: "moqli.test", name: "Moqli" }, attestation: "none", user: { name: "passkey@example.org" } });
    const reg = await c.post("/api/me/2fa/passkeys", { name: "MacBook", response: dev.create(opts.challenge) });
    expect(reg.statusCode, reg.body).toBe(201);
    expect(reg.json().recoveryCodes).toHaveLength(10);
    // Challenge ist verbraucht
    expect((await c.post("/api/me/2fa/passkeys", { name: "x", response: dev.create(opts.challenge) })).statusCode).toBe(400);
    const st = (await c.get("/api/me/2fa")).json();
    expect(st).toMatchObject({ enabled: true, totp: false, passkeys: [{ name: "MacBook" }] });

    const a = new Client(t.app);
    const login = (await a.post("/api/auth/login", { email: "passkey@example.org", password: PW })).json();
    expect(login.mfa).toMatchObject({ totp: false, passkey: true });
    const req = (await a.post("/api/auth/login/passkey/options", { ticket: login.mfa.ticket })).json();
    expect(req.allowCredentials[0].id).toBe(dev.id.toString("base64url"));
    // falsche Herkunft
    expect((await a.post("/api/auth/login/passkey", { ticket: login.mfa.ticket, response: dev.get(req.challenge, { origin: "http://evil.test" }) })).statusCode).toBe(400);
    const req2 = (await a.post("/api/auth/login/passkey/options", { ticket: login.mfa.ticket })).json();
    const ok = await a.post("/api/auth/login/passkey", { ticket: login.mfa.ticket, response: dev.get(req2.challenge) });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await a.get("/api/me")).json().user.email).toBe("passkey@example.org");

    const id = st.passkeys[0].id as string;
    expect((await c.patch(`/api/me/2fa/passkeys/${id}`, { name: "Arbeitsrechner" })).statusCode).toBe(200);
    expect((await c.post(`/api/me/2fa/passkeys/${id}/remove`, { confirm: "falsch-falsch" })).statusCode).toBe(400);
    expect((await c.post(`/api/me/2fa/passkeys/${id}/remove`, { confirm: PW })).statusCode).toBe(200);
    expect((await c.get("/api/me/2fa")).json()).toMatchObject({ enabled: false, passkeys: [], recoveryLeft: 0 });
  });

  it("Richtlinie „2FA erzwingen“ führt zur Einrichtung; Abschalten nur mit anderem Faktor", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "forced@example.org");
    // Owner richtet für sich zuerst 2FA ein (sonst wäre er selbst gesperrt)
    await enableTotp(ctx.owner);
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { require2fa: true })).json().require2fa).toBe(true);
    const me = (await c.get("/api/me")).json();
    expect(me.mfaSetupRequired).toBe(true);
    const blocked = await c.get(`/api/orgs/${ctx.orgId}/projects`);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().code).toBe("MFA_SETUP_REQUIRED");
    expect((await c.get("/api/me/tokens")).statusCode).toBe(403);
    expect((await c.get("/api/me/2fa")).json().required).toBe(true);
    const { secret } = await enableTotp(c);
    expect((await c.get("/api/me")).json().mfaSetupRequired).toBeUndefined();
    expect((await c.get(`/api/orgs/${ctx.orgId}/projects`)).statusCode).toBe(200);
    // letzter Faktor lässt sich nicht abschalten, solange die Organisation 2FA verlangt
    tick();
    expect((await c.post("/api/me/2fa/totp/disable", { confirm: totpCode(secret, Date.now()) })).statusCode).toBe(409);
    // Verwaltung setzt zurück (Telefon verloren) → nächste Anfrage führt wieder zur Einrichtung
    const mid = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/members`)).json().find((x: { email: string }) => x.email === "forced@example.org").id;
    expect((await ctx.owner.post(`/api/orgs/${ctx.orgId}/members/${mid}/2fa/reset`)).statusCode).toBe(200);
    expect((await c.get("/api/me")).json().mfaSetupRequired).toBe(true);
    // Zugriffstokens sind nicht betroffen (die Person hat sie mit 2FA angelegt bzw. Agenten nutzen sie)
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { require2fa: false });
    expect((await c.get("/api/me")).json().mfaSetupRequired).toBeUndefined();
  });

  it("App abschalten mit Passwort oder Code", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "off@example.org");
    const { secret } = await enableTotp(c);
    expect((await c.post("/api/me/2fa/totp/disable", { confirm: "000000" })).statusCode).toBe(400);
    tick();
    expect((await c.post("/api/me/2fa/totp/disable", { confirm: totpCode(secret, Date.now()) })).statusCode).toBe(200);
    expect((await c.get("/api/me/2fa")).json()).toMatchObject({ enabled: false, totp: false, recoveryLeft: 0 });
    // ohne 2FA wieder direkte Anmeldung
    const a = new Client(t.app);
    expect((await a.post("/api/auth/login", { email: "off@example.org", password: PW })).json()).toEqual({ ok: true });
  });
});
