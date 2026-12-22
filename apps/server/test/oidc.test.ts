/**
 * OIDC-Anmeldung gegen einen kleinen Test-Identitätsanbieter (wie Entra ID: Discovery, JWKS, Code-Flow mit PKCE).
 */
import Fastify, { type FastifyInstance } from "fastify";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, cookieFrom, PW, setup, testApp, type TestApp } from "./helpers.ts";

interface Idp {
  app: FastifyInstance;
  issuer: string;
  next: Record<string, unknown>;
  /** Simuliert die Anmeldung beim IdP und liefert den Query-Teil des Rücksprungs. */
  authorize(url: string): string;
  /** Signiert ein Logout-Token wie Keycloak beim Back-Channel Logout */
  logoutToken(claims: Record<string, unknown>, opts?: { audience?: string; foreignKey?: boolean }): Promise<string>;
}

async function startIdp(): Promise<Idp> {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const app = Fastify();
  const foreign = await generateKeyPair("RS256");
  const idp: Idp = {
    app, issuer: "", next: {}, authorize: () => "",
    logoutToken: (claims, opts) => new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1", typ: "logout+jwt" })
      .setIssuer(idp.issuer).setAudience(opts?.audience ?? "moqli-test").setIssuedAt().setJti(Math.random().toString(36).slice(2))
      .sign(opts?.foreignKey ? foreign.privateKey : privateKey),
  };
  const nonces = new Map<string, string>();
  app.get("/.well-known/openid-configuration", async () => ({
    issuer: idp.issuer, authorization_endpoint: `${idp.issuer}/authorize`, token_endpoint: `${idp.issuer}/token`, jwks_uri: `${idp.issuer}/jwks`,
    response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"],
    code_challenge_methods_supported: ["S256"], end_session_endpoint: `${idp.issuer}/logout`,
  }));
  app.get("/jwks", async () => ({ keys: [jwk] }));
  app.post("/token", async (req) => {
    const body = req.body as Record<string, string>;
    const idToken = await new SignJWT({ nonce: nonces.get(body["code"]!), ...idp.next })
      .setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(idp.issuer).setAudience("moqli-test")
      .setIssuedAt().setExpirationTime("5m").sign(privateKey);
    return { access_token: "at", token_type: "Bearer", id_token: idToken, expires_in: 300 };
  });
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))));
  // "Anmeldung" beim IdP: Code ausstellen und Nonce merken
  idp.authorize = (url: string) => {
    const q = new URL(url).searchParams;
    const code = `code-${Math.random().toString(36).slice(2)}`;
    nonces.set(code, q.get("nonce")!);
    return `?code=${code}&state=${q.get("state")}`;
  };
  await app.listen({ port: 0, host: "127.0.0.1" });
  const addr = app.server.address() as { port: number };
  idp.issuer = `http://127.0.0.1:${addr.port}`;
  return idp;
}

describe("OIDC (Entra ID & Co.)", () => {
  let idp: Idp;
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    idp = await startIdp();
    t = await testApp({
      oidcAllowInsecure: true,
      publicUrl: "http://moqli.test",
      oidc: [
        { id: "entra", name: "Microsoft", issuer: idp.issuer, clientId: "moqli-test", clientSecret: "s3cret", scopes: "openid profile email", autoCreate: true, defaultOrgRole: "member", groupsClaim: "groups" },
        // wie Keycloak im Container-Netz: Discovery über eine andere Adresse, direkt zum SAML-Anbieter
        { id: "keycloak", name: "Firma", issuer: idp.issuer, discoveryUrl: idp.issuer.replace("127.0.0.1", "localhost"), clientId: "moqli-test", clientSecret: "s3cret", scopes: "openid profile email", autoCreate: true, defaultOrgRole: "member", groupsClaim: "groups", authParams: { kc_idp_hint: "firma-saml" } },
      ],
    });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); await idp.app.close(); });

  async function login(claims: Record<string, unknown>, returnTo = "/file/x", provider = "entra") {
    idp.next = claims;
    const start = await t.app.inject(`/api/auth/oidc/${provider}/start?returnTo=${encodeURIComponent(returnTo)}`);
    expect(start.statusCode).toBe(302);
    const location = start.headers.location as string;
    expect(location.startsWith(`${idp.issuer}/authorize?`)).toBe(true);
    const callback = await t.app.inject({ url: `/api/auth/oidc/${provider}/callback${idp.authorize(location)}`, headers: { cookie: cookieFrom(start, "moqli_oidc") } });
    return { start, callback, location };
  }

  it("meldet den Anbieter in der Konfiguration", async () => {
    expect((await t.app.inject("/api/auth/config")).json().providers).toEqual([{ id: "entra", name: "Microsoft" }, { id: "keycloak", name: "Firma" }]);
  });

  it("legt neue Personen an, nutzt PKCE und ordnet Teams über Gruppen zu", async () => {
    const team = await ctx.owner.post(`/api/orgs/${ctx.orgId}/teams`, { name: "UX", idpGroup: "grp-ux" });
    const { callback, location } = await login({ sub: "sub-1", email: "Erika@Example.org", name: "Erika Muster", groups: ["grp-ux", "andere"] });
    const q = new URL(location).searchParams;
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("redirect_uri")).toBe("http://moqli.test/api/auth/oidc/entra/callback");
    expect(callback.statusCode).toBe(302);
    expect(callback.headers.location).toBe("/file/x");
    const c = new Client(t.app, cookieFrom(callback));
    const me = (await c.get("/api/me")).json();
    expect(me.user).toMatchObject({ email: "erika@example.org", name: "Erika Muster" });
    expect(me.orgs[0].role).toBe("member");
    expect(me.identities).toEqual(["entra"]);
    const teams = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/teams`)).json();
    expect(teams.find((x: any) => x.id === team.json().id).members.map((m: any) => m.name)).toEqual(["Erika Muster"]);

    // Gruppe entzogen → Team-Mitgliedschaft entfernt; gleiche Person (sub) wird wiedererkannt
    await login({ sub: "sub-1", email: "erika@example.org", name: "Erika Muster", groups: [] });
    const after = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/teams`)).json();
    expect(after.find((x: any) => x.id === team.json().id).members).toEqual([]);
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/members`)).json().filter((m: any) => m.email === "erika@example.org")).toHaveLength(1);
  });

  it("verknüpft vorhandene Konten über die E-Mail-Adresse", async () => {
    const { callback } = await login({ sub: "sub-owner", email: "owner@example.org", name: "Olga" });
    const me = (await new Client(t.app, cookieFrom(callback)).get("/api/me")).json();
    expect(me.user.id).toBe(ctx.ownerId);
    expect(me.orgs[0].role).toBe("owner");
  });

  it("lehnt manipulierte oder wiederholte Rücksprünge ab", async () => {
    idp.next = { sub: "sub-2", email: "x@example.org" };
    const start = await t.app.inject("/api/auth/oidc/entra/start");
    const qs = idp.authorize(start.headers.location as string);
    // ohne State-Cookie (Login-CSRF)
    const noCookie = await t.app.inject(`/api/auth/oidc/entra/callback${qs}`);
    expect(noCookie.headers.location).toMatch(/^\/login\?error=/);
    expect(noCookie.cookies.find((c) => c.name === "moqli_sid")).toBeUndefined();
    // offene Weiterleitung nach außen wird verhindert
    const { callback } = await login({ sub: "sub-3", email: "y@example.org" }, "https://boese.example/");
    expect(callback.headers.location).toBe("/");
  });

  it("deaktivierte Konten kommen nicht herein", async () => {
    const members = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/members`)).json();
    const erika = members.find((m: any) => m.email === "erika@example.org");
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${erika.id}`, { disabled: true });
    const { callback } = await login({ sub: "sub-1", email: "erika@example.org" });
    expect(callback.headers.location).toMatch(/deaktiviert/);
  });

  it("Keycloak: interne Discovery-Adresse, Sprung zum SAML-Anbieter, Abmelden beim Anbieter", async () => {
    const { callback, location } = await login({ sub: "kc-1", email: "saml@example.org", name: "Sam L", sid: "kc-session-1", email_verified: true }, "/", "keycloak");
    expect(new URL(location).searchParams.get("kc_idp_hint")).toBe("firma-saml");
    const c = new Client(t.app, cookieFrom(callback));
    expect((await c.get("/api/me")).json().identities).toEqual(["keycloak"]);
    const out = (await c.post("/api/auth/logout")).json();
    const end = new URL(out.redirect);
    expect(`${end.origin}${end.pathname}`).toBe(`${idp.issuer}/logout`);
    expect(end.searchParams.get("post_logout_redirect_uri")).toBe("http://moqli.test/login");
    expect(end.searchParams.get("client_id")).toBe("moqli-test");
    expect(end.searchParams.get("id_token_hint")?.split(".")).toHaveLength(3);
    expect((await c.get("/api/me")).json().user).toBeNull();
    // lokale Anmeldung: kein Umweg über den Anbieter
    const local = new Client(t.app, cookieFrom(await t.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "owner@example.org", password: PW } })));
    expect((await local.post("/api/auth/logout")).json()).toEqual({ ok: true });
  });

  it("Back-Channel Logout beendet die Sitzung beim Anbieter, nur mit gültigem Token", async () => {
    const post = (logout_token: string) => t.app.inject({ method: "POST", url: "/api/auth/oidc/keycloak/backchannel-logout", headers: { "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams({ logout_token }).toString() });
    const a = new Client(t.app, cookieFrom((await login({ sub: "kc-2", email: "bc@example.org", sid: "s-a" }, "/", "keycloak")).callback));
    const b = new Client(t.app, cookieFrom((await login({ sub: "kc-2", email: "bc@example.org", sid: "s-b" }, "/", "keycloak")).callback));
    const event = { events: { "http://schemas.openid.net/event/backchannel-logout": {} } };
    // abgelehnt: fremder Schlüssel, falsche Zielgruppe, ohne Ereignis, mit Nonce
    expect((await post(await idp.logoutToken({ ...event, sid: "s-a" }, { foreignKey: true }))).statusCode).toBe(400);
    expect((await post(await idp.logoutToken({ ...event, sid: "s-a" }, { audience: "andere-app" }))).statusCode).toBe(400);
    expect((await post(await idp.logoutToken({ sid: "s-a" }))).statusCode).toBe(400);
    expect((await post(await idp.logoutToken({ ...event, sid: "s-a", nonce: "n" }))).statusCode).toBe(400);
    expect((await a.get("/api/me")).json().user).not.toBeNull();
    // sid: nur diese Sitzung
    expect((await post(await idp.logoutToken({ ...event, sid: "s-a" }))).statusCode).toBe(200);
    expect((await a.get("/api/me")).json().user).toBeNull();
    expect((await b.get("/api/me")).json().user).not.toBeNull();
    // nur sub: alle Sitzungen der Person aus diesem Anbieter
    expect((await post(await idp.logoutToken({ ...event, sub: "kc-2" }))).statusCode).toBe(200);
    expect((await b.get("/api/me")).json().user).toBeNull();
    const log = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=auth.backchannel_logout`)).json();
    expect(log.filter((e: any) => e.action === "auth.backchannel_logout").length).toBeGreaterThanOrEqual(2);
  });

  it("verknüpft kein vorhandenes Konto über eine unbestätigte E-Mail-Adresse", async () => {
    const { callback } = await login({ sub: "kc-evil", email: "owner@example.org", email_verified: false }, "/", "keycloak");
    expect(decodeURIComponent(callback.headers.location as string)).toMatch(/nicht bestätigt/);
    expect(callback.cookies.find((c) => c.name === "moqli_sid")).toBeUndefined();
  });
});
