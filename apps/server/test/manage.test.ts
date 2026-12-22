import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSketchFixture } from "../../../packages/io-formats/test/sketch-fixture.ts";
import type { ChatFn } from "../src/ai.ts";
import { Secrets } from "../src/secrets.ts";
import { member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

describe("Geheimnisse in der Datenbank", () => {
  it("verschlüsselt mit Schlüssel und liest auch Klartext", () => {
    const s = new Secrets("geheim");
    const sealed = s.seal("sk-123");
    expect(sealed).toMatch(/^v1:/);
    expect(sealed).not.toContain("sk-123");
    expect(s.open(sealed)).toBe("sk-123");
    expect(s.open("alt-im-klartext")).toBe("alt-im-klartext");
    expect(() => new Secrets("anders").open(sealed)).toThrow();
    expect(() => new Secrets(undefined).open(sealed)).toThrow(/MOQLI_SECRET_KEY/);
    expect(new Secrets(undefined).seal("x")).toBe("x");
  });
});

describe("Verwaltung: Plätze, KI-Budgets und Speicher", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  let frameId: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("Plätze.sketch", buildSketchFixture());
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    fileId = r.json()[0].id as string;
    const doc = (await t.services.docs.load(fileId)).document;
    frameId = Object.values(doc.nodes).find((n) => n.name === "Anmeldung")!.id;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("zählt Plätze, setzt die Grenze durch und findet inaktive Konten", async () => {
    const m = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    const g = await member(t.app, ctx.owner, ctx.orgId, "gast@extern.example", "guest");
    let seats = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/seats`)).json();
    expect(seats).toMatchObject({ byRole: { owner: 1, admin: 0, member: 1, guest: 1 }, used: 2, limit: null, disabled: 0, inactive: [] });

    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { seatLimit: 2 })).statusCode).toBe(200);
    const full = await ctx.owner.post(`/api/orgs/${ctx.orgId}/members`, { email: "neu@example.org", role: "member" });
    expect(full.statusCode).toBe(403);
    expect(full.json().error).toMatch(/2 Plätze/);
    // Gäste zählen nicht
    expect((await ctx.owner.post(`/api/orgs/${ctx.orgId}/members`, { email: "gast2@extern.example", role: "guest" })).statusCode).toBe(201);
    // Gast zum Mitglied machen braucht einen Platz
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${g.id}`, { role: "member" })).statusCode).toBe(403);
    // deaktivieren gibt einen Platz frei, wieder aktivieren braucht einen
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${m.id}`, { disabled: true })).statusCode).toBe(200);
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${g.id}`, { role: "member" })).statusCode).toBe(200);
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/members/${m.id}`, { disabled: false })).statusCode).toBe(403);
    seats = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/seats`)).json();
    expect(seats).toMatchObject({ used: 2, limit: 2, disabled: 1 });

    // inaktiv: lange nicht angemeldet und kein Token benutzt
    await t.services.db.query("update users set last_login_at = now() - interval '200 days', created_at = now() - interval '300 days' where id = $1", [g.id]);
    seats = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/seats?inactiveDays=90`)).json();
    expect(seats.inactive.map((x: { id: string }) => x.id)).toEqual([g.id]);
    expect(seats.inactive[0].lastActiveAt).toBeTruthy();
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/seats?inactiveDays=365`)).json().inactive).toEqual([]);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { seatLimit: null });
    // nur für die Administration
    const plain = await member(t.app, ctx.owner, ctx.orgId, "paul@example.org");
    expect((await plain.client.get(`/api/orgs/${ctx.orgId}/seats`)).statusCode).toBe(403);
    expect((await plain.client.get(`/api/orgs/${ctx.orgId}/storage`)).statusCode).toBe(403);
    expect((await plain.client.get(`/api/orgs/${ctx.orgId}/ai`)).statusCode).toBe(403);
  });

  it("eigener KI-Anbieter: Schlüssel bleibt verborgen, interne Adressen nur für die Instanz-Administration", async () => {
    const built: { baseUrl: string; apiKey: string | undefined; model: string | undefined }[] = [];
    const calls: string[] = [];
    t.services.ai.chat = async () => { calls.push("server"); return { content: JSON.stringify({ names: { [frameId]: "Vom Server" } }), usage: { prompt: 10, completion: 5 } }; };
    t.services.ai.makeChat = (cfg) => {
      built.push(cfg);
      const fn: ChatFn = async () => { calls.push(cfg.model!); return { content: JSON.stringify({ names: { [frameId]: "Screen / Anmeldung" } }), usage: { prompt: 100, completion: 20 } }; };
      return fn;
    };
    expect((await ctx.owner.get(`/api/ai?file=${fileId}`)).json()).toEqual({ enabled: true, model: "eigenes Modell", disabled: false });

    const admin = await member(t.app, ctx.owner, ctx.orgId, "ada@example.org", "admin");
    const internal = await admin.client.put(`/api/orgs/${ctx.orgId}/ai`, { provider: { baseUrl: "http://127.0.0.1:11434/v1", model: "llama", apiKey: "" } });
    expect(internal.statusCode).toBe(400);
    expect(internal.json().error).toMatch(/Instanz-Administration/);

    const put = await ctx.owner.put(`/api/orgs/${ctx.orgId}/ai`, { provider: { baseUrl: "http://127.0.0.1:11434/v1/", model: "llama-org", apiKey: "sk-geheim" } });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json()).toEqual({ disabled: false, provider: { baseUrl: "http://127.0.0.1:11434/v1", model: "llama-org", hasKey: true }, monthlyTokens: null, userMonthlyTokens: null });
    const got = await ctx.owner.get(`/api/orgs/${ctx.orgId}/ai`);
    expect(got.body).not.toContain("sk-geheim");
    expect(got.json()).toMatchObject({ provider: { hasKey: true }, serverModel: "eigenes Modell", orgProviders: true, keyEncrypted: false });
    expect((await ctx.owner.get(`/api/ai?file=${fileId}`)).json()).toEqual({ enabled: true, model: "llama-org", disabled: false });

    const r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frameId] });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ model: "llama-org", ops: [{ op: "update", id: frameId, props: { name: "Screen / Anmeldung" } }] });
    expect(built.at(-1)).toMatchObject({ baseUrl: "http://127.0.0.1:11434/v1", apiKey: "sk-geheim", model: "llama-org" });

    // Modell ändern, Schlüssel behalten
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/ai`, { provider: { baseUrl: "http://127.0.0.1:11434/v1", model: "llama-2" } });
    await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frameId] });
    expect(built.at(-1)).toMatchObject({ apiKey: "sk-geheim", model: "llama-2" });

    // zurück zum Anbieter des Servers
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/ai`, { provider: null });
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frameId] })).json().model).toBe("eigenes Modell");
    expect(calls).toEqual(["llama-org", "llama-2", "server"]);
    const audit = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=ai.settings_updated`)).json();
    expect(JSON.stringify(audit)).not.toContain("sk-geheim");
  });

  it("Budgets je Monat für Organisation und Person, Verbrauch nach Personen und Aufgaben", async () => {
    t.services.ai.chat = async () => ({ content: JSON.stringify({ names: { [frameId]: "X" } }), usage: { prompt: 100, completion: 20 } });
    const before = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/ai/usage`)).json();
    expect(before.total).toEqual({ tokens: 120 + 120 + 15, runs: 3 });

    expect((await ctx.owner.put(`/api/orgs/${ctx.orgId}/ai`, { userMonthlyTokens: 300 })).statusCode).toBe(200);
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frameId] })).statusCode).toBe(200);
    const over = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frameId] });
    expect(over.statusCode).toBe(429);
    expect(over.json().error).toMatch(/persönliches KI-Budget/);
    // andere Person hat ihr eigenes Budget
    const ed = await member(t.app, ctx.owner, ctx.orgId, "eda@example.org");
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: ed.id, role: "editor" }] });
    expect((await ed.client.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frameId] })).statusCode).toBe(200);
    // Budget der Organisation
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/ai`, { userMonthlyTokens: null, monthlyTokens: 400 });
    const org = await ed.client.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frameId] });
    expect(org.statusCode).toBe(429);
    expect(org.json().error).toMatch(/Organisation/);

    const usage = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/ai/usage`)).json();
    expect(usage).toMatchObject({ total: { tokens: 495, runs: 5 }, budget: { monthlyTokens: 400, userMonthlyTokens: null }, tasks: [{ task: "rename", tokens: 495, runs: 5 }] });
    expect(usage.users.map((u: { email: string; tokens: number }) => [u.email, u.tokens])).toEqual([["owner@example.org", 375], ["eda@example.org", 120]]);
    expect(usage.days).toHaveLength(1);
    expect(usage.month).toBe(new Date().toISOString().slice(0, 7));
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/ai/usage?month=2020-01`)).json().total).toEqual({ tokens: 0, runs: 0 });
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/ai/usage?month=2020-13`)).statusCode).toBe(400);
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/ai`, { monthlyTokens: null });
  });

  it("Speicher je Projekt und Datei", async () => {
    const r = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/storage?fresh=1`)).json();
    expect(r.files).toBe(1);
    expect(r.largest[0]).toMatchObject({ id: fileId, name: "Plätze", projectId: ctx.projectId });
    expect(r.largest[0].current).toBeGreaterThan(1000);
    expect(r.largest[0].assets).toBeGreaterThan(0);
    expect(r.projects).toEqual([{ id: ctx.projectId, name: expect.any(String), files: 1, total: r.largest[0].total }]);
    expect(r.total).toBe(r.largest[0].total + r.fonts);
    // zwischengespeichert, bis neu angefordert
    const again = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/storage`)).json();
    expect(again.at).toBe(r.at);
  });
});
