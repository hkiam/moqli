import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, mcp, member, PW, setup, testApp, type TestApp } from "./helpers.ts";

describe("Anmeldung, Rechte und Verwaltung", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    t = await testApp();
    expect((await t.app.inject("/api/auth/config")).json()).toMatchObject({ setupRequired: true, localLogin: true, providers: [] });
    ctx = await setup(t.app);
  });
  afterAll(() => t.close());

  it("Einrichtung geht nur einmal", async () => {
    const again = await new Client(t.app).post("/api/auth/setup", { orgName: "X", name: "X", email: "x@example.org", password: PW });
    expect(again.statusCode).toBe(409);
    expect((await t.app.inject("/api/auth/config")).json().setupRequired).toBe(false);
  });

  it("ohne Anmeldung kein Zugriff", async () => {
    const anon = new Client(t.app);
    expect((await anon.get("/api/me")).json()).toEqual({ user: null, share: null });
    expect((await anon.get("/api/files")).statusCode).toBe(401);
    expect((await anon.get(`/api/orgs/${ctx.orgId}/projects`)).statusCode).toBe(401);
    expect((await anon.post("/api/q/list_files")).statusCode).toBe(401);
  });

  it("Anmeldung mit Passwort, Fehlversuche und Abmeldung", async () => {
    const c = new Client(t.app);
    expect((await c.post("/api/auth/login", { email: "owner@example.org", password: "falsch-falsch" })).statusCode).toBe(401);
    expect((await c.post("/api/auth/login", { email: "OWNER@example.org", password: PW })).statusCode).toBe(200);
    expect((await c.get("/api/me")).json().user.email).toBe("owner@example.org");
    await c.post("/api/auth/logout");
    expect((await c.get("/api/me")).json().user).toBeNull();
  });

  it("eigene Tastaturkürzel je Konto", async () => {
    expect((await ctx.owner.get("/api/me")).json().shortcuts).toEqual({});
    expect((await ctx.owner.patch("/api/me", { shortcuts: { "arrange.group": ["Alt+g"], "edit.delete": [] } })).statusCode).toBe(200);
    expect((await ctx.owner.get("/api/me")).json().shortcuts).toEqual({ "arrange.group": ["Alt+g"], "edit.delete": [] });
    expect((await ctx.owner.patch("/api/me", { shortcuts: { "kein befehl": ["x"] } })).statusCode).toBe(400);
    expect((await ctx.owner.patch("/api/me", { shortcuts: { "arrange.group": Array(7).fill("g") } })).statusCode).toBe(400);
    expect((await ctx.owner.patch("/api/me", { shortcuts: {} })).statusCode).toBe(200);
    expect((await ctx.owner.get("/api/me")).json().shortcuts).toEqual({});
  });

  it("Passwortregeln", async () => {
    const r = await ctx.owner.post(`/api/orgs/${ctx.orgId}/members`, { email: "kurz@example.org", password: "kurz" });
    expect(r.statusCode).toBe(400);
  });

  it("weist Anfragen fremder Herkunft mit Cookie ab", async () => {
    const r = await ctx.owner.req("POST", `/api/orgs/${ctx.orgId}/projects`, { name: "X" }, { origin: "https://boese.example" });
    expect(r.statusCode).toBe(403);
  });

  it("Projektrechte: Standardrolle, Personen- und Teamfreigaben, Gäste", async () => {
    const anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org");
    const gast = await member(t.app, ctx.owner, ctx.orgId, "gast@example.org", "guest");

    // "Allgemein" hat Standardrolle editor → Mitglieder ja, Gäste nein
    expect((await anna.client.get(`/api/orgs/${ctx.orgId}/projects`)).json().map((p: any) => [p.name, p.role])).toEqual([["Allgemein", "editor"]]);
    expect((await gast.client.get(`/api/orgs/${ctx.orgId}/projects`)).json()).toEqual([]);

    // Privates Projekt
    const pr = await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Geheim", defaultRole: null });
    expect(pr.statusCode).toBe(201);
    const pid = pr.json().id;
    expect((await anna.client.get(`/api/projects/${pid}`)).statusCode).toBe(404);

    // Über ein Team freigeben
    const team = await ctx.owner.post(`/api/orgs/${ctx.orgId}/teams`, { name: "Design", members: [anna.id] });
    expect(team.statusCode).toBe(201);
    expect((await ctx.owner.put(`/api/projects/${pid}/grants`, { grants: [{ subjectType: "team", subjectId: team.json().id, role: "developer" }] })).statusCode).toBe(200);
    expect((await anna.client.get(`/api/projects/${pid}`)).json().role).toBe("developer");
    // developer darf nicht verwalten
    expect((await anna.client.patch(`/api/projects/${pid}`, { name: "Umbenannt" })).statusCode).toBe(403);

    // Gast bekommt direkte Freigabe
    await ctx.owner.put(`/api/projects/${pid}/grants`, { grants: [{ subjectType: "user", subjectId: gast.id, role: "viewer" }] });
    expect((await gast.client.get(`/api/projects/${pid}`)).json().role).toBe("viewer");
    expect((await anna.client.get(`/api/projects/${pid}`)).statusCode).toBe(404);
    // Gäste dürfen keine Projekte anlegen und keine Teams sehen
    expect((await gast.client.post(`/api/orgs/${ctx.orgId}/projects`, { name: "X" })).statusCode).toBe(403);
    expect((await gast.client.get(`/api/orgs/${ctx.orgId}/teams`)).statusCode).toBe(403);

    // Mitglieder legen eigene Projekte an und verwalten sie
    const own = await anna.client.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Annas Projekt" });
    expect(own.statusCode).toBe(201);
    expect((await anna.client.get(`/api/projects/${own.json().id}`)).json().role).toBe("admin");
  });

  it("Mitgliederverwaltung schützt den letzten Owner und deaktiviert Konten", async () => {
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${ctx.ownerId}`, { role: "admin" })).statusCode).toBe(409);
    const bob = await member(t.app, ctx.owner, ctx.orgId, "bob@example.org", "admin");
    // Admins dürfen Owner nicht ändern
    expect((await bob.client.patch(`/api/orgs/${ctx.orgId}/members/${ctx.ownerId}`, { role: "member" })).statusCode).toBe(403);
    expect((await bob.client.get(`/api/orgs/${ctx.orgId}/members`)).json()[0]).toHaveProperty("lastLoginAt");
    // Deaktivieren beendet Sitzungen
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${bob.id}`, { disabled: true })).statusCode).toBe(200);
    expect((await bob.client.get("/api/me")).json().user).toBeNull();
    expect((await new Client(t.app).post("/api/auth/login", { email: "bob@example.org", password: PW })).statusCode).toBe(401);
  });

  it("Zugriffstokens für MCP und REST", async () => {
    expect((await mcp(t.app, undefined, "tools/list", {})).statusCode).toBe(401);
    expect((await mcp(t.app, "mqk_ungueltig", "tools/list", {})).statusCode).toBe(401);
    const created = await ctx.owner.post("/api/me/tokens", { name: "Claude Code" });
    expect(created.statusCode).toBe(201);
    const token = created.json().token as string;
    expect(token).toMatch(/^mqk_/);
    const tools = (await mcp(t.app, token, "tools/list", {})).json();
    expect(tools.result.tools.map((x: any) => x.name)).toContain("list_files");
    // Lese-Token darf nichts ändern
    const viaToken = await t.app.inject({ method: "POST", url: `/api/orgs/${ctx.orgId}/projects`, headers: { authorization: `Bearer ${token}` }, payload: { name: "X" } });
    expect(viaToken.statusCode).toBe(403);
    // Liste zeigt nur das Präfix, Widerruf wirkt sofort
    const list = (await ctx.owner.get("/api/me/tokens")).json();
    expect(list[0]).toMatchObject({ name: "Claude Code", prefix: token.slice(0, 10), scopes: ["read"] });
    expect(JSON.stringify(list)).not.toContain(token);
    await ctx.owner.del(`/api/me/tokens/${list[0].id}`);
    expect((await mcp(t.app, token, "tools/list", {})).statusCode).toBe(401);
  });

  it("Protokoll hält Verwaltungsaktionen fest", async () => {
    const log = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit`)).json();
    const actions = log.map((e: any) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["instance.setup", "member.added", "project.created", "team.created", "project.grants_updated", "token.created", "token.revoked"]));
    const anna = new Client(t.app);
    await anna.post("/api/auth/login", { email: "anna@example.org", password: PW });
    expect((await anna.get(`/api/orgs/${ctx.orgId}/audit`)).statusCode).toBe(403);
  });
});
