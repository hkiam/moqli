/**
 * Suche im Dateibrowser (Welle 11.1): Dateien, Projekte, Personen – nur im Rahmen der eigenen Rechte.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { matchScore, rankMatches } from "../src/search.ts";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Suchbewertung", () => {
  it("ohne Akzente und Groß-/Kleinschreibung, jedes Wort muss vorkommen", () => {
    expect(matchScore("Übersicht Kunden", "ubersicht")).toBe(1);
    expect(matchScore("Übersicht Kunden", "kunden")).toBe(2);
    expect(matchScore("Mein Übersichtsplan", "sicht")).toBe(3);
    expect(matchScore("App", "app")).toBe(0);
    expect(matchScore("App Login", "login app")).toBe(2);
    expect(matchScore("App Login", "login web")).toBeUndefined();
    expect(matchScore("App", "")).toBeUndefined();
  });
  it("Rangfolge: genau, Anfang, Wortanfang, irgendwo; dann Gleichstand", () => {
    const items = ["Shop Kasse", "Kasse", "Kassenbuch", "Webkasse"];
    expect(rankMatches(items, "kasse", (x) => [x], 10)).toEqual(["Kasse", "Kassenbuch", "Shop Kasse", "Webkasse"]);
    expect(rankMatches(items, "kasse", (x) => [x], 2)).toEqual(["Kasse", "Kassenbuch"]);
  });
});

describe("GET /api/search", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let mia: Awaited<ReturnType<typeof member>>;
  let gast: Awaited<ReturnType<typeof member>>;
  let secretProject: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    mia = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    gast = await member(t.app, ctx.owner, ctx.orgId, "gast@example.org", "guest");
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: mia.id, role: "editor" }] });
    await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Kassensystem Übersicht" });
    // Projekt ohne Zugriff für Mia
    secretProject = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Kasse geheim", defaultRole: null })).json().id;
    await ctx.owner.post(`/api/projects/${secretProject}/files/new`, { name: "Kasse intern" });
  });
  afterAll(() => t.close());

  it("findet Dateien, Projekte und Personen", async () => {
    const r = (await ctx.owner.get("/api/search?q=kasse")).json();
    expect(r.files.map((f: { name: string }) => f.name).sort()).toEqual(["Kasse intern", "Kassensystem Übersicht"]);
    expect(r.projects.map((p: { name: string }) => p.name)).toEqual(["Kasse geheim"]);
    const people = (await ctx.owner.get("/api/search?q=mia")).json().people;
    expect(people).toEqual([expect.objectContaining({ id: mia.id, email: "mia@example.org" })]);
  });

  it("zeigt nur, was man sehen darf", async () => {
    const r = (await mia.client.get("/api/search?q=kasse")).json();
    expect(r.files.map((f: { name: string }) => f.name)).toEqual(["Kassensystem Übersicht"]);
    expect(r.projects).toEqual([]);
    // Gäste sehen keine Personen und nichts ohne Freigabe
    const g = (await gast.client.get("/api/search?q=mia")).json();
    expect(g).toEqual({ files: [], projects: [], people: [] });
  });

  it("ohne Anmeldung 401, ohne Suchtext 400", async () => {
    expect((await new Client(t.app).get("/api/search?q=kasse")).statusCode).toBe(401);
    expect((await ctx.owner.get("/api/search?q=")).statusCode).toBe(400);
  });
});
