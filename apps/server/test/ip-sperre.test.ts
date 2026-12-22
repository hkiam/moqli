import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ipAllowed, parseNet } from "../src/policies.ts";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("IP-Sperren (Zugriff nur aus bestimmten Netzen)", () => {
  it("erkennt Adressen und Bereiche", () => {
    expect(parseNet("10.0.0.0/8")).toMatchObject({ prefix: 8, type: "ipv4" });
    expect(parseNet("2001:db8::/32")).toMatchObject({ prefix: 32, type: "ipv6" });
    expect(parseNet("192.168.1.7")).toMatchObject({ prefix: 32 });
    for (const bad of ["10.0.0.0/33", "300.1.1.1", "intranet", "10.0.0.0/8/1", "10.0.0.0/x"]) expect(parseNet(bad), bad).toBeUndefined();
    expect(ipAllowed([], "1.2.3.4")).toBe(true);
    expect(ipAllowed(["10.0.0.0/8"], "10.20.30.40")).toBe(true);
    expect(ipAllowed(["10.0.0.0/8"], "::ffff:10.1.2.3")).toBe(true);
    expect(ipAllowed(["10.0.0.0/8"], "11.0.0.1")).toBe(false);
    expect(ipAllowed(["2001:db8::/32"], "2001:db8:1::5")).toBe(true);
    expect(ipAllowed(["10.0.0.0/8"], undefined)).toBe(false);
  });

  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); }, 120_000);
  afterAll(async () => { await t.close(); });

  /** Anfrage mit der Sitzung von `cookie`, aber von einer anderen Adresse */
  const von = (ip: string, cookie: string, url: string) => t.app.inject({ method: "GET", url, remoteAddress: ip, headers: { cookie } });

  it("sperrt Sitzungen außerhalb der Netze bis auf Konto und Abmelden; Verwaltung sperrt sich nicht selbst aus", async () => {
    const mia = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    // eigene Adresse (Tests: 127.0.0.1) fehlt → abgelehnt mit Erklärung
    const self = await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { ipAllowlist: ["10.0.0.0/8"] });
    expect(self.statusCode).toBe(400);
    expect(self.json().error).toMatch(/aussperren/);
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { ipAllowlist: ["kein-netz"] })).statusCode).toBe(400);
    // Mitglieder können nicht speichern und sehen die Netze nicht
    expect((await mia.client.patch(`/api/orgs/${ctx.orgId}/policy`, { ipAllowlist: ["127.0.0.0/8"] })).statusCode).toBe(403);

    const ok = await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { ipAllowlist: ["127.0.0.0/8", "10.0.0.0/8"] });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/policy`)).json()).toMatchObject({ ipAllowlist: ["127.0.0.0/8", "10.0.0.0/8"], currentIp: "127.0.0.1" });
    expect((await mia.client.get(`/api/orgs/${ctx.orgId}/policy`)).json()).not.toHaveProperty("ipAllowlist");

    // aus erlaubtem Netz normal
    expect((await von("10.1.2.3", mia.client.cookie, `/api/orgs/${ctx.orgId}/projects`)).statusCode).toBe(200);
    // von außerhalb: Daten gesperrt, /api/me erklärt die Sperre
    const gesperrt = await von("203.0.113.9", mia.client.cookie, `/api/orgs/${ctx.orgId}/projects`);
    expect(gesperrt.statusCode).toBe(403);
    expect(gesperrt.json()).toMatchObject({ code: "IP_BLOCKED" });
    expect(gesperrt.json().error).toMatch(/Testorg.*203\.0\.113\.9/);
    expect((await von("203.0.113.9", mia.client.cookie, "/api/me")).json()).toMatchObject({ ipBlocked: { org: "Testorg", ip: "203.0.113.9" } });
    expect((await von("10.1.2.3", mia.client.cookie, "/api/me")).json()).not.toHaveProperty("ipBlocked");

    // Zugriffstokens ebenso
    const tok = (await mia.client.post("/api/me/tokens", { name: "Test", scopes: ["read"] })).json().token as string;
    expect((await t.app.inject({ method: "GET", url: "/api/files", remoteAddress: "203.0.113.9", headers: { authorization: `Bearer ${tok}` } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: "GET", url: "/api/files", remoteAddress: "10.9.9.9", headers: { authorization: `Bearer ${tok}` } })).statusCode).toBe(200);

    // Liste leeren hebt die Sperre sofort auf
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { ipAllowlist: [] })).statusCode).toBe(200);
    expect((await von("203.0.113.9", mia.client.cookie, `/api/orgs/${ctx.orgId}/projects`)).statusCode).toBe(200);
  });
});
