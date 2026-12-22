import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, mcp, member, setup, testApp, type TestApp } from "./helpers.ts";

const b64 = (b: Buffer) => b.toString("base64url");

describe("MCP mit OAuth 2.1", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const form = (url: string, body: Record<string, string>) =>
    t.app.inject({ method: "POST", url, headers: { "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(body).toString() });

  async function register(redirect = "http://127.0.0.1:33418/callback") {
    const r = await t.app.inject({ method: "POST", url: "/oauth/register", payload: { client_name: "Claude Code", redirect_uris: [redirect] } });
    expect(r.statusCode).toBe(201);
    return r.json().client_id as string;
  }

  async function authorize(c: Client, clientId: string, redirect: string, scope = "read") {
    const verifier = b64(randomBytes(32));
    const params = {
      response_type: "code", client_id: clientId, redirect_uri: redirect, state: "xyz", scope,
      code_challenge: b64(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", resource: "http://localhost:80/mcp",
    };
    const info = await c.get(`/api/oauth/authorize?${new URLSearchParams(params)}`);
    expect(info.statusCode).toBe(200);
    const ok = await c.post("/api/oauth/authorize", { ...params, approve: true });
    expect(ok.statusCode).toBe(200);
    const back = new URL(ok.json().redirect);
    return { back, verifier, params, info: info.json() };
  }

  it("Entdeckung: 401 verweist auf die Metadaten", async () => {
    const r = await mcp(t.app, undefined, "tools/list", {});
    expect(r.statusCode).toBe(401);
    const m = /resource_metadata="([^"]+)"/.exec(r.headers["www-authenticate"] as string);
    expect(m?.[1]).toMatch(/\/\.well-known\/oauth-protected-resource\/mcp$/);
    const prm = (await t.app.inject({ url: "/.well-known/oauth-protected-resource/mcp" })).json();
    expect(prm.resource).toMatch(/\/mcp$/);
    const as = (await t.app.inject({ url: "/.well-known/oauth-authorization-server" })).json();
    expect(as.issuer).toBe(prm.authorization_servers[0]);
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    expect(as.registration_endpoint).toMatch(/\/oauth\/register$/);
  });

  it("vollständiger Ablauf: Registrierung, Zustimmung, Token, MCP, Refresh, Widerruf", async () => {
    const redirect = "http://127.0.0.1:33418/callback";
    const clientId = await register(redirect);
    // Loopback-Port darf abweichen (RFC 8252)
    const { back, verifier, info } = await authorize(ctx.owner, clientId, "http://127.0.0.1:50111/callback");
    expect(info.client.name).toBe("Claude Code");
    expect(back.searchParams.get("state")).toBe("xyz");
    const code = back.searchParams.get("code")!;

    const bad = await form("/oauth/token", { grant_type: "authorization_code", code, code_verifier: "falsch".repeat(8), client_id: clientId, redirect_uri: "http://127.0.0.1:50111/callback" });
    expect(bad.json().error).toBe("invalid_grant");
    // Code ist nach einem Versuch verbraucht – neuer Durchlauf
    const again = await authorize(ctx.owner, clientId, redirect);
    const tok = await form("/oauth/token", { grant_type: "authorization_code", code: again.back.searchParams.get("code")!, code_verifier: again.verifier, client_id: clientId, redirect_uri: redirect });
    expect(tok.statusCode).toBe(200);
    const { access_token, refresh_token, scope } = tok.json();
    expect(access_token).toMatch(/^mqo_/);
    expect(scope).toBe("read");

    const list = await mcp(t.app, access_token, "tools/list", {});
    expect(list.statusCode).toBe(200);
    expect(list.json().result.tools.length).toBeGreaterThan(3);

    // Erscheint unter Konto → Zugriffstokens
    const tokens = (await ctx.owner.get("/api/me/tokens")).json();
    expect(tokens.find((x: { oauth: boolean }) => x.oauth)?.name).toBe("Claude Code");

    // Refresh erneuert beide Geheimnisse, der alte Zugang gilt nicht mehr
    const ref = await form("/oauth/token", { grant_type: "refresh_token", refresh_token, client_id: clientId });
    expect(ref.statusCode).toBe(200);
    expect((await mcp(t.app, access_token, "tools/list", {})).statusCode).toBe(401);
    expect((await form("/oauth/token", { grant_type: "refresh_token", refresh_token, client_id: clientId })).json().error).toBe("invalid_grant");
    const fresh = ref.json().access_token;
    expect((await mcp(t.app, fresh, "tools/list", {})).statusCode).toBe(200);

    await form("/oauth/revoke", { token: ref.json().refresh_token });
    expect((await mcp(t.app, fresh, "tools/list", {})).statusCode).toBe(401);
  });

  it("lehnt falsche Rücksprungadressen, fehlendes PKCE und Ablehnung korrekt ab", async () => {
    const clientId = await register("https://app.example.org/cb");
    const base = { response_type: "code", client_id: clientId, code_challenge: "a".repeat(43), code_challenge_method: "S256" };
    expect((await ctx.owner.get(`/api/oauth/authorize?${new URLSearchParams({ ...base, redirect_uri: "https://evil.example/cb" })}`)).statusCode).toBe(400);
    const noPkce = { response_type: "code", client_id: clientId, redirect_uri: "https://app.example.org/cb" };
    expect((await ctx.owner.get(`/api/oauth/authorize?${new URLSearchParams(noPkce)}`)).statusCode).toBe(400);
    const deny = await ctx.owner.post("/api/oauth/authorize", { ...base, redirect_uri: "https://app.example.org/cb", state: "s", approve: false });
    expect(new URL(deny.json().redirect).searchParams.get("error")).toBe("access_denied");
    // Registrierung mit http auf fremdem Host oder javascript: wird abgelehnt
    for (const uri of ["http://evil.example/cb", "javascript:alert(1)"]) {
      const r = await t.app.inject({ method: "POST", url: "/oauth/register", payload: { redirect_uris: [uri] } });
      expect(r.json().error).toBe("invalid_redirect_uri");
    }
    // Ohne Anmeldung keine Zustimmung, mit fremder Herkunft auch nicht
    expect((await new Client(t.app).post("/api/oauth/authorize", { ...base, redirect_uri: "https://app.example.org/cb", approve: true })).statusCode).toBe(401);
    const csrf = await ctx.owner.req("POST", "/api/oauth/authorize", { ...base, redirect_uri: "https://app.example.org/cb", approve: true }, { origin: "https://evil.example" });
    expect(csrf.statusCode).toBe(403);
  });

  it("OAuth-Zugriff sieht nur, was die Person sieht; Deaktivieren sperrt", async () => {
    const anna = await member(t.app, ctx.owner, ctx.orgId, "anna.oauth@example.org");
    const redirect = "http://localhost:9999/cb";
    const clientId = await register(redirect);
    const { back, verifier } = await authorize(anna.client, clientId, redirect, "read write");
    const tok = (await form("/oauth/token", { grant_type: "authorization_code", code: back.searchParams.get("code")!, code_verifier: verifier, client_id: clientId, redirect_uri: redirect })).json();
    expect(tok.scope).toBe("read write");
    expect((await mcp(t.app, tok.access_token, "tools/list", {})).statusCode).toBe(200);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${anna.id}`, { disabled: true });
    expect((await mcp(t.app, tok.access_token, "tools/list", {})).statusCode).toBe(401);
    expect((await form("/oauth/token", { grant_type: "refresh_token", refresh_token: tok.refresh_token })).json().error).toBe("invalid_grant");
  });
});
