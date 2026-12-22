/**
 * Verwaltung über MCP: Werkzeuge rufen die REST-Routen mit dem Principal des Tokens auf –
 * dieselben Rechte, Scopes, Richtlinien und Protokolleinträge wie in der Oberfläche.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mcp, member, setup, testApp, type TestApp } from "./helpers.ts";

describe("MCP für die Verwaltung", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let admin: string, reader: string, memberToken: string;

  async function call(token: string, name: string, args: Record<string, unknown> = {}) {
    const r = await mcp(t.app, token, "tools/call", { name, arguments: args });
    expect(r.statusCode).toBe(200);
    const res = r.json().result as { isError?: boolean; content: { text: string }[] };
    const text = res.content[0]!.text;
    return res.isError ? { error: text } : { json: JSON.parse(text) };
  }

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const token = async (c: typeof ctx.owner, scopes: string[]) => (await c.post("/api/me/tokens", { name: "Agent", scopes })).json().token as string;
    admin = await token(ctx.owner, ["read", "write", "admin"]);
    reader = await token(ctx.owner, ["read", "write"]);
    const m = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    memberToken = await token(m.client, ["read", "write", "admin"]);
  });
  afterAll(() => t.close());

  it("meldet die Werkzeuge mit Hinweisen für Clients", async () => {
    const tools = (await mcp(t.app, admin, "tools/list", {})).json().result.tools as { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[];
    const by = (n: string) => tools.find((x) => x.name === n)!;
    expect(by("list_members").annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(by("update_member").annotations.readOnlyHint).toBe(false);
    expect(by("remove_member").annotations.destructiveHint).toBe(true);
    expect(by("delete_team").annotations.destructiveHint).toBe(true);
    // Token ohne Scope admin sieht keine Verwaltungswerkzeuge
    const names = async (tok: string) => ((await mcp(t.app, tok, "tools/list", {})).json().result.tools as { name: string }[]).map((x) => x.name);
    const rw = await names(reader);
    expect(rw).toContain("propose_changes");
    expect(rw).not.toContain("list_members");
    expect(rw.length).toBeLessThan(tools.length);
  });

  it("Überblick, Mitglieder und Rechte wie in der Oberfläche", async () => {
    const o = (await call(admin, "get_org_overview")).json;
    expect(o.orgs).toEqual([{ id: ctx.orgId, name: "Testorg", role: "owner" }]);
    expect(o.seats).toMatchObject({ used: 2, limit: null });
    expect(o.provisioning.scimEndpoint).toMatch(/\/scim\/v2$/);
    // Token ohne Scope admin, Mitglied ohne Admin-Rolle: abgelehnt
    // (das Werkzeug wird dem Token gar nicht angeboten)
    const hidden = (await mcp(t.app, reader, "tools/call", { name: "get_org_overview", arguments: {} })).json();
    expect(JSON.stringify(hidden)).toMatch(/not found|nicht gefunden|Admin-Scope/i);
    expect((await call(memberToken, "update_member", { person: "owner@example.org", disabled: true })).error).toMatch(/verwaltest keine|Recht|403|erlaubt/i);
    const list = (await call(admin, "list_members", { search: "mia" })).json;
    expect(list.members.map((m: any) => m.email)).toEqual(["mia@example.org"]);
  });

  it("Personen hinzufügen, ändern, sperren und entfernen – mit Richtlinien und Protokoll", async () => {
    // Richtlinie: nur example.org für Mitglieder, höchstens 3 Plätze
    expect((await call(admin, "update_policy", { memberDomains: ["example.org"], seatLimit: 3 })).json).toMatchObject({ memberDomains: ["example.org"], seatLimit: 3 });
    expect((await call(admin, "add_member", { email: "x@fremd.example" })).error).toMatch(/Domain|erlaubt/i);
    await call(admin, "create_team", { name: "UX" });
    const added = (await call(admin, "add_member", { email: "Ben@example.org", name: "Ben", teams: ["UX"] })).json;
    expect(added).toMatchObject({ email: "ben@example.org", role: "member" });
    expect((await call(admin, "add_member", { email: "cara@example.org" })).error).toMatch(/Plätze|Platz/);
    expect((await call(admin, "list_teams")).json[0].members.map((m: any) => m.name)).toEqual(["Ben"]);
    // ändern per E-Mail, sperren beendet Sitzungen
    expect((await call(admin, "update_member", { person: "ben@example.org", role: "admin" })).json.role).toBe("admin");
    expect((await call(admin, "update_member", { person: "ben@example.org", disabled: true })).json.disabled).toBe(true);
    // letzter Owner und Selbstsperre bleiben geschützt
    expect((await call(admin, "update_member", { person: "owner@example.org", role: "member" })).error).toMatch(/mindestens einen Owner/);
    expect((await call(admin, "remove_member", { person: "niemand@example.org" })).error).toMatch(/Kein Mitglied/);
    expect((await call(admin, "remove_member", { person: "ben@example.org" })).json.removed.email).toBe("ben@example.org");
    expect((await call(admin, "list_teams")).json[0].members).toEqual([]);
    // Protokoll: Aktionen des Tokens
    const log = (await call(admin, "query_audit", { action: "member.", actor: "owner@example.org" })).json;
    expect(log.filter((e: any) => e.via === "token").map((e: any) => e.action)).toEqual(expect.arrayContaining(["member.added", "member.updated", "member.removed"]));
  });

  it("Teams und Projektrechte", async () => {
    const team = (await call(admin, "create_team", { name: "Entwicklung", members: ["mia@example.org"], idpGroup: "grp-dev" })).json;
    expect(team).toMatchObject({ name: "Entwicklung", idpGroup: "grp-dev", members: [{ name: "mia" }] });
    const updated = (await call(admin, "update_team", { team: "entwicklung", addMembers: ["owner@example.org"], idpGroup: null })).json;
    expect(updated.idpGroup).toBeNull();
    expect(updated.members.map((m: any) => m.name).sort()).toEqual(["Olga Owner", "mia"]);
    await call(admin, "set_project_access", { projectId: ctx.projectId, team: "Entwicklung", role: "developer" });
    await call(admin, "set_project_access", { projectId: ctx.projectId, person: "mia@example.org", role: "editor" });
    let access = (await call(admin, "get_project_access", { projectId: ctx.projectId })).json[0];
    expect(access.grants.map((g: any) => [g.name, g.role]).sort()).toEqual([["Entwicklung", "developer"], ["mia", "editor"]]);
    await call(admin, "set_project_access", { projectId: ctx.projectId, team: "Entwicklung", role: null });
    access = (await call(admin, "get_project_access", { projectId: ctx.projectId })).json[0];
    expect(access.grants.map((g: any) => g.name)).toEqual(["mia"]);
    expect((await call(admin, "delete_team", { team: "Entwicklung" })).json.deleted.name).toBe("Entwicklung");
  });

  it("Berichte: Plätze, Speicher, KI-Verbrauch, Bereitstellung", async () => {
    expect((await call(admin, "get_seats", { inactiveDays: 30 })).json).toMatchObject({ inactiveDays: 30 });
    expect((await call(admin, "get_storage")).json).toHaveProperty("total");
    expect((await call(admin, "get_ai_usage")).json).toBeTypeOf("object");
    expect((await call(admin, "get_provisioning")).json).toMatchObject({ tokens: [], users: 0 });
  });

  it("interne Aufrufe lassen sich von außen nicht vortäuschen", async () => {
    const r = await t.app.inject({ url: "/api/me", headers: { "x-moqli-internal": "geraten" } });
    expect(r.statusCode).toBe(403);
  });

  it("propose_changes liefert über MCP ein Bild des betroffenen Rahmens mit (REST nicht)", async () => {
    const file = (await call(reader, "create_file", { name: "Bild", projectId: ctx.projectId })).json as { id: string; pages: { id: string }[] };
    const ops = [{ op: "create", ref: "f", type: "frame", parent: file.pages[0]!.id, props: { name: "Karte", width: 120, height: 80, fill: "#3366ff" } }, { op: "create", type: "rectangle", parent: "$f", props: { x: 10, y: 10, width: 20, height: 20 } }];
    for (const apply of [false, true]) {
      const r = (await mcp(t.app, reader, "tools/call", { name: "propose_changes", arguments: { fileId: file.id, title: "Karte", ops, apply } })).json().result as { content: { type: string; mimeType?: string; text?: string }[] };
      expect(r.content[0]).toMatchObject({ type: "image", mimeType: "image/png" });
      expect(JSON.parse(r.content[1]!.text!)).toMatchObject({ screenshot: expect.any(String), status: apply ? "applied" : "open" });
    }
    const rest = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "ohne Bild", ops });
    expect(rest.json()).not.toHaveProperty("screenshot");
  });
});

