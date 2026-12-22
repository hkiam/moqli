import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client, member, PW, setup, testApp, type TestApp } from "./helpers.ts";
import { FakeAuthenticator } from "./webauthn-sim.ts";

const ORIGIN = "http://moqli.test";
const RP = "moqli.test";

let offset = 0;
const realNow = Date.now.bind(Date);
/** Zeit vorstellen (Challenge-Ablauf, Bremse) */
const tick = (ms: number) => { offset += ms; };
/** Bremse der IP zurücksetzen: alle Tests laufen von derselben Adresse */
const cool = () => tick(15 * 60_000 + 1000);

describe("Anmeldung mit Passkey ohne Passwort (Welle 17.3)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    t = await testApp({ publicUrl: ORIGIN });
    ctx = await setup(t.app);
  });
  afterAll(async () => { vi.restoreAllMocks(); await t.close(); });

  /** Passkey einrichten; liefert das Gerät (mit gespeicherter Personen-ID) */
  async function addPasskey(c: Client, opts: { rk?: boolean; uv?: boolean; be?: boolean; name?: string } = {}) {
    const dev = new FakeAuthenticator(ORIGIN, RP);
    const o = (await c.post("/api/me/2fa/passkeys/options")).json();
    const response = { ...dev.create(o.challenge, { uv: opts.uv, be: opts.be }), ...(opts.rk === undefined ? {} : { credProps: { rk: opts.rk } }) };
    const r = await c.post("/api/me/2fa/passkeys", { name: opts.name ?? "Gerät", response });
    expect(r.statusCode, r.body).toBe(201);
    dev.userHandle = o.user.id as string;
    return { dev, options: o };
  }

  async function passkeyLogin(dev: FakeAuthenticator, opts: { uv?: boolean; userHandle?: string } = {}) {
    const a = new Client(t.app);
    const o = (await a.post("/api/auth/passkey/options")).json();
    const res = await a.post("/api/auth/passkey", { response: dev.get(o.challenge, opts) });
    return { a, res, options: o };
  }

  it("Einrichtung fordert auffindbare Passkeys an und kennzeichnet sie", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "kinds@example.org");
    const { options } = await addPasskey(c, { rk: true, name: "Auffindbar" });
    expect(options.authenticatorSelection).toMatchObject({ residentKey: "preferred", userVerification: "preferred" });
    expect(options.extensions).toEqual({ credProps: true });
    await addPasskey(c, { rk: false, name: "Nur Faktor" });
    await addPasskey(c, { be: true, name: "Synchronisiert ohne credProps" });
    await addPasskey(c, { name: "Alt ohne Angabe" });
    await addPasskey(c, { rk: true, uv: false, name: "Ohne Benutzerprüfung" });
    const st = (await c.get("/api/me/2fa")).json();
    expect(st.passkeys.map((p: { name: string; discoverable: boolean }) => [p.name, p.discoverable])).toEqual([
      ["Auffindbar", true], ["Nur Faktor", false], ["Synchronisiert ohne credProps", true], ["Alt ohne Angabe", false], ["Ohne Benutzerprüfung", false],
    ]);
    expect(st).toMatchObject({ passwordless: true, sso: false, localLogin: true, hasPassword: true });
  });

  it("Anmeldung mit Passkey ersetzt Passwort und zweiten Faktor; Challenge gilt einmal", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "pl@example.org");
    const { dev } = await addPasskey(c, { rk: true });
    const a = new Client(t.app);
    const o = (await a.post("/api/auth/passkey/options")).json();
    expect(o).toMatchObject({ rpId: RP, userVerification: "required", allowCredentials: [] });
    const response = dev.get(o.challenge);
    const ok = await a.post("/api/auth/passkey", { response });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await a.get("/api/me")).json().user.email).toBe("pl@example.org");
    // dieselbe Antwort noch einmal: Challenge verbraucht
    expect((await new Client(t.app).post("/api/auth/passkey", { response })).statusCode).toBe(400);
    // Anmeldung steht im Protokoll als Passkey-Anmeldung
    const log = await t.services.db.query<{ data: { method: string } }>("select data from audit_log where action = 'auth.login' and actor_id = (select id from users where email = 'pl@example.org') order by id desc limit 1");
    expect(log[0]?.data).toEqual({ method: "passkey" });
  });

  it("Abgelehnt: ohne Benutzerprüfung, fremde Person, unbekannter Passkey, abgelaufene Challenge, fremde Herkunft", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "bad@example.org");
    const { dev } = await addPasskey(c, { rk: true });
    expect((await passkeyLogin(dev, { uv: false })).res.statusCode).toBe(400);
    expect((await passkeyLogin(dev, { userHandle: Buffer.from(ctx.ownerId).toString("base64url") })).res.statusCode).toBe(400);
    expect((await passkeyLogin(new FakeAuthenticator(ORIGIN, RP))).res.json().error).toMatch(/nicht \(mehr\) eingerichtet/);
    const a = new Client(t.app);
    const o = (await a.post("/api/auth/passkey/options")).json();
    tick(5 * 60_000 + 1000);
    expect((await a.post("/api/auth/passkey", { response: dev.get(o.challenge) })).json().error).toMatch(/abgelaufen/);
    const o2 = (await a.post("/api/auth/passkey/options")).json();
    expect((await a.post("/api/auth/passkey", { response: dev.get(o2.challenge, { origin: "http://evil.test" }) })).statusCode).toBe(400);
    // erfundene Challenge
    expect((await a.post("/api/auth/passkey", { response: dev.get("erfunden") })).statusCode).toBe(400);
    expect(a.cookie).toBe("");
    // danach klappt es
    expect((await passkeyLogin(dev)).res.statusCode).toBe(200);
    cool();
  });

  it("Alter, nicht gekennzeichneter Passkey, der sich als auffindbar zeigt, wird nachgetragen", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "upgrade@example.org");
    const { dev } = await addPasskey(c, {});
    expect((await c.get("/api/me/2fa")).json().passkeys[0].discoverable).toBe(false);
    expect((await passkeyLogin(dev)).res.statusCode).toBe(200);
    expect((await c.get("/api/me/2fa")).json().passkeys[0].discoverable).toBe(true);
  });

  it("Bremse: 10 Fehlversuche je Person, deaktiviertes Konto", async () => {
    const { client: c, id } = await member(t.app, ctx.owner, ctx.orgId, "brake@example.org");
    const { dev } = await addPasskey(c, { rk: true });
    for (let i = 0; i < 10; i++) expect((await passkeyLogin(dev, { uv: false })).res.statusCode).toBe(400);
    expect((await passkeyLogin(dev)).res.statusCode).toBe(429);
    cool();
    expect((await passkeyLogin(dev)).res.statusCode).toBe(200);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${id}`, { disabled: true });
    expect((await passkeyLogin(dev)).res.statusCode).toBe(401);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${id}`, { disabled: false });
    cool();
  });

  it("Richtlinie „2FA erzwingen“ gilt mit Passkey-Anmeldung als erfüllt", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "policy@example.org");
    const { dev: ownerDev } = await addPasskey(ctx.owner, { rk: true, name: "Owner" });
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { require2fa: true })).statusCode).toBe(200);
    expect((await c.get("/api/me")).json().mfaSetupRequired).toBe(true);
    const { dev } = await addPasskey(c, { rk: true });
    const { a, res } = await passkeyLogin(dev);
    expect(res.statusCode).toBe(200);
    expect((await a.get("/api/me")).json().mfaSetupRequired).toBeUndefined();
    expect((await a.get(`/api/orgs/${ctx.orgId}/projects`)).statusCode).toBe(200);
    expect((await passkeyLogin(ownerDev)).res.statusCode).toBe(200);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { require2fa: false });
  });

  it("Bestätigen mit Passkey statt Passwort", async () => {
    const { client: c } = await member(t.app, ctx.owner, ctx.orgId, "reauth@example.org");
    const { dev } = await addPasskey(c, { rk: true });
    const o = (await c.post("/api/me/2fa/reauth/options", {})).json();
    expect(o.allowCredentials).toHaveLength(1);
    const r = await c.post("/api/me/2fa/recovery", { passkey: dev.get(o.challenge) });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().recoveryCodes).toHaveLength(10);
    // Challenge verbraucht
    expect((await c.post("/api/me/2fa/recovery", { passkey: dev.get(o.challenge) })).statusCode).toBe(400);
    expect((await c.post("/api/me/2fa/recovery", {})).statusCode).toBe(400);
  });

  it("Passwort entfernen nur mit auffindbarem Passkey, ohne SSO; danach kein Aussperren", async () => {
    const { client: c, id } = await member(t.app, ctx.owner, ctx.orgId, "nopw@example.org");
    const { dev: factor } = await addPasskey(c, { rk: false, name: "Faktor" });
    // nur ein nicht auffindbarer Passkey: abgelehnt
    expect((await c.post("/api/me/2fa/reauth/options", { passwordless: true })).statusCode).toBe(400);
    const o0 = (await c.post("/api/me/2fa/reauth/options", {})).json();
    expect((await c.post("/api/me/password/remove", { passkey: factor.get(o0.challenge) })).statusCode).toBe(409);

    const { dev } = await addPasskey(c, { rk: true, name: "Laptop" });
    // ohne Benutzerprüfung: abgelehnt
    const o1 = (await c.post("/api/me/2fa/reauth/options", { passwordless: true })).json();
    expect(o1).toMatchObject({ userVerification: "required", allowCredentials: [{ id: dev.id.toString("base64url") }] });
    expect((await c.post("/api/me/password/remove", { passkey: dev.get(o1.challenge, { uv: false }) })).statusCode).toBe(400);
    const o2 = (await c.post("/api/me/2fa/reauth/options", { passwordless: true })).json();
    const rm = await c.post("/api/me/password/remove", { passkey: dev.get(o2.challenge) });
    expect(rm.statusCode, rm.body).toBe(200);
    expect((await c.get("/api/me")).json().hasPassword).toBe(false);
    expect((await c.get("/api/me/2fa")).json()).toMatchObject({ hasPassword: false, sso: false, passwordless: true });

    // Anmeldung mit Passwort geht nicht mehr, mit Passkey schon
    expect((await new Client(t.app).post("/api/auth/login", { email: "nopw@example.org", password: PW })).statusCode).toBe(401);
    expect((await passkeyLogin(dev)).res.statusCode).toBe(200);

    // letzter auffindbarer Passkey lässt sich nicht entfernen, der Faktor-Passkey schon
    const st = (await c.get("/api/me/2fa")).json();
    const laptop = st.passkeys.find((p: { name: string }) => p.name === "Laptop").id;
    const fac = st.passkeys.find((p: { name: string }) => p.name === "Faktor").id;
    const o3 = (await c.post("/api/me/2fa/reauth/options", {})).json();
    expect((await c.post(`/api/me/2fa/passkeys/${laptop}/remove`, { passkey: dev.get(o3.challenge) })).statusCode).toBe(409);
    const o4 = (await c.post("/api/me/2fa/reauth/options", {})).json();
    expect((await c.post(`/api/me/2fa/passkeys/${fac}/remove`, { passkey: dev.get(o4.challenge) })).statusCode).toBe(200);

    // Verwaltung kann 2FA erst zurücksetzen, wenn das Konto wieder ein Passwort hat
    expect((await ctx.owner.post(`/api/orgs/${ctx.orgId}/members/${id}/2fa/reset`)).statusCode).toBe(409);
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${id}`, { password: PW })).statusCode).toBe(200);
    expect((await ctx.owner.post(`/api/orgs/${ctx.orgId}/members/${id}/2fa/reset`)).statusCode).toBe(200);
    expect((await new Client(t.app).post("/api/auth/login", { email: "nopw@example.org", password: PW })).json()).toEqual({ ok: true });
  });

  it("Mit SSO-Verknüpfung bleibt das Passwort", async () => {
    const { client: c, id } = await member(t.app, ctx.owner, ctx.orgId, "sso@example.org");
    const { dev } = await addPasskey(c, { rk: true });
    await t.services.db.query("insert into identities (provider, subject, user_id, email) values ('entra', 'sub-1', $1, 'sso@example.org')", [id]);
    expect((await c.get("/api/me/2fa")).json().sso).toBe(true);
    const o = (await c.post("/api/me/2fa/reauth/options", { passwordless: true })).json();
    expect((await c.post("/api/me/password/remove", { passkey: dev.get(o.challenge) })).statusCode).toBe(409);
  });
});

describe("Ohne lokale Anmeldung (Welle 17.3)", () => {
  it("Passkey-Anmeldung ist wie das Passwort abgeschaltet", async () => {
    const t = await testApp({ publicUrl: ORIGIN, localLogin: false });
    try {
      expect((await new Client(t.app).post("/api/auth/passkey/options")).statusCode).toBe(403);
    } finally { await t.close(); }
  });
});
