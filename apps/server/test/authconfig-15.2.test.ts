import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Anmeldedienste in der Verwaltung (Welle 15.2)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    t = await testApp({
      publicUrl: "https://moqli.example.org", secretKey: "s3cr3t",
      oidc: [{ id: "entra", name: "Microsoft", issuer: "https://login.microsoftonline.com/t/v2.0", clientId: "abc-123", clientSecret: "ganz-geheim-und-lang", scopes: "openid profile email", autoCreate: true, defaultOrgRole: "member", groupsClaim: "groups", authParams: { prompt: "select_account" } }],
    });
    ctx = await setup(t.app);
  });
  afterAll(() => t.close());

  it("zeigt Issuer, Client-ID, Scopes und Redirect-URI; Geheimnisse maskiert", async () => {
    const r = await ctx.owner.get(`/api/orgs/${ctx.orgId}/auth-config`);
    expect(r.statusCode).toBe(200);
    const c = r.json();
    expect(c).toMatchObject({ publicUrl: "https://moqli.example.org", localLogin: true, secretKey: true });
    expect(c.providers[0]).toMatchObject({
      id: "entra", issuer: "https://login.microsoftonline.com/t/v2.0", clientId: "abc-123", clientSecret: "••••••••", scopes: ["openid", "profile", "email"],
      redirectUri: "https://moqli.example.org/api/auth/oidc/entra/callback", backchannelLogoutUri: "https://moqli.example.org/api/auth/oidc/entra/backchannel-logout",
      authParams: { prompt: "select_account" }, envPrefix: "MOQLI_OIDC_ENTRA_",
    });
    expect(r.body).not.toContain("ganz-geheim");
    expect(r.body).not.toContain("s3cr3t");
  });

  it("nur für die Verwaltung", async () => {
    const { client } = await member(t.app, ctx.owner, ctx.orgId, "m@example.org");
    expect((await client.get(`/api/orgs/${ctx.orgId}/auth-config`)).statusCode).toBe(403);
  });
});
