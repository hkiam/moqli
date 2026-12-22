import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseFilter } from "../src/routes/scim.ts";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("SCIM-Filter", () => {
  it("versteht eq mit Anführungszeichen und Entra-Schreibweisen", () => {
    expect(parseFilter('userName eq "Mia@Example.org"')).toEqual({ attr: "username", value: "Mia@Example.org" });
    expect(parseFilter('externalId eq "a\\"b"')).toEqual({ attr: "externalid", value: 'a"b' });
    expect(parseFilter('emails[type eq "work"].value eq "x@y.de"')).toEqual({ attr: "emails.value", value: "x@y.de" });
    expect(parseFilter(undefined)).toBeUndefined();
    expect(() => parseFilter('userName sw "a"')).toThrow(/Filter/);
  });
});

describe("Bereitstellung über SCIM 2.0", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let token: string;
  const scim = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: unknown, tok = token) =>
    t.app.inject({ method, url: `/scim/v2${url}`, headers: { authorization: `Bearer ${tok}`, ...(body ? { "content-type": "application/scim+json" } : {}) }, ...(body ? { payload: JSON.stringify(body) } : {}) });

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });

  it("Token: nur Admins legen an, Klartext nur einmal, Widerruf sperrt", async () => {
    const m = await member(t.app, ctx.owner, ctx.orgId, "nur-mitglied@example.org");
    expect((await m.client.post(`/api/orgs/${ctx.orgId}/scim/tokens`, { name: "x" })).statusCode).toBe(403);
    const r = await ctx.owner.post(`/api/orgs/${ctx.orgId}/scim/tokens`, { name: "Entra ID" });
    expect(r.statusCode).toBe(201);
    token = r.json().token;
    expect(token).toMatch(/^mqs_/);
    const info = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/scim`)).json();
    expect(info.endpoint).toMatch(/\/scim\/v2$/);
    expect(info.tokens).toHaveLength(1);
    expect(JSON.stringify(info)).not.toContain(token);

    const tmp = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/scim/tokens`, { name: "weg" })).json();
    expect((await scim("GET", "/Users", undefined, tmp.token)).statusCode).toBe(200);
    expect((await ctx.owner.del(`/api/orgs/${ctx.orgId}/scim/tokens/${tmp.id}`)).statusCode).toBe(204);
    const denied = await scim("GET", "/Users", undefined, tmp.token);
    expect(denied.statusCode).toBe(401);
    expect(denied.headers["content-type"]).toMatch(/application\/scim\+json/);
    expect(denied.json()).toMatchObject({ schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"], status: "401" });
    // ein MCP-/API-Token gilt hier nicht
    expect((await scim("GET", "/Users", undefined, "mqk_falsch")).statusCode).toBe(401);
    expect(((await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=scim.`)).json() as { action: string }[]).map((a) => a.action)).toEqual(expect.arrayContaining(["scim.token_created", "scim.token_revoked"]));
  });

  it("Erkennung: ServiceProviderConfig, ResourceTypes, Schemas", async () => {
    expect((await scim("GET", "/ServiceProviderConfig")).json()).toMatchObject({ patch: { supported: true }, filter: { supported: true } });
    expect((await scim("GET", "/ResourceTypes")).json().Resources.map((r: { id: string }) => r.id)).toEqual(["User", "Group"]);
    expect((await scim("GET", "/Schemas")).json().totalResults).toBe(2);
  });

  let mia: string, ben: string;
  it("Nutzer wie Entra ID: suchen, anlegen, ändern, deaktivieren, löschen", async () => {
    // Entra fragt zuerst nach dem userName
    const none = (await scim("GET", `/Users?filter=${encodeURIComponent('userName eq "mia.muster@example.org"')}`)).json();
    expect(none).toMatchObject({ totalResults: 0, Resources: [] });
    const created = await scim("POST", "/Users", {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], externalId: "entra-1", userName: "Mia.Muster@example.org", active: true,
      name: { givenName: "Mia", familyName: "Muster" }, emails: [{ primary: true, type: "work", value: "mia.muster@example.org" }],
    });
    expect(created.statusCode).toBe(201);
    mia = created.json().id;
    expect(created.json()).toMatchObject({ userName: "mia.muster@example.org", displayName: "Mia Muster", active: true, externalId: "entra-1" });
    expect(created.headers["location"]).toContain(`/scim/v2/Users/${mia}`);
    // doppelt anlegen → 409
    const dup = await scim("POST", "/Users", { userName: "mia.muster@example.org" });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().scimType).toBe("uniqueness");
    // gefunden über externalId und userName (Groß-/Kleinschreibung egal)
    expect((await scim("GET", `/Users?filter=${encodeURIComponent('externalId eq "entra-1"')}`)).json().Resources[0].id).toBe(mia);
    expect((await scim("GET", `/Users?filter=${encodeURIComponent('userName eq "MIA.MUSTER@example.org"')}`)).json().totalResults).toBe(1);
    // Mitglied der Organisation
    const members = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/members`)).json() as { id: string; role: string }[];
    expect(members.find((m) => m.id === mia)?.role).toBe("member");

    // Entra-PATCH: Wahrheitswerte als Text, Pfade mit Filter
    let p = await scim("PATCH", `/Users/${mia}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [
      { op: "Replace", path: "name.familyName", value: "Neumann" },
      { op: "Replace", path: 'emails[type eq "work"].value', value: "mia.neumann@example.org" },
      { op: "Add", path: "title", value: "Designerin" },
    ] });
    expect(p.statusCode).toBe(200);
    expect(p.json()).toMatchObject({ displayName: "Mia Neumann", userName: "mia.neumann@example.org" });

    // vorhandenes Mitglied wird übernommen statt doppelt angelegt
    const b = await member(t.app, ctx.owner, ctx.orgId, "ben@example.org");
    ben = b.id;
    const linked = await scim("POST", "/Users", { userName: "ben@example.org", displayName: "Ben B.", externalId: "entra-2" });
    expect(linked.statusCode).toBe(201);
    expect(linked.json()).toMatchObject({ id: ben, displayName: "Ben B.", externalId: "entra-2" });

    // deaktivieren beendet Sitzungen und gibt den Platz frei
    p = await scim("PATCH", `/Users/${ben}`, { Operations: [{ op: "Replace", path: "active", value: "False" }] });
    expect(p.json().active).toBe(false);
    expect((await b.client.get("/api/me")).json().user).toBeNull();
    const seats = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/seats`)).json();
    expect(seats.disabled).toBe(1);
    // wieder aktivieren mit Platzgrenze
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { seatLimit: seats.used });
    expect((await scim("PATCH", `/Users/${ben}`, { Operations: [{ op: "replace", value: { active: true } }] })).statusCode).toBe(403);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { seatLimit: null });
    expect((await scim("PATCH", `/Users/${ben}`, { Operations: [{ op: "replace", value: { active: true } }] })).json().active).toBe(true);

    // Domains der Richtlinie gelten
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { memberDomains: ["example.org"] });
    expect((await scim("POST", "/Users", { userName: "x@fremd.example" })).statusCode).toBe(403);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { memberDomains: [] });

    // der letzte Owner bleibt
    expect((await scim("PATCH", `/Users/${ctx.ownerId}`, { Operations: [{ op: "replace", path: "active", value: false }] })).statusCode).toBe(409);
    expect((await scim("GET", "/Users/00000000-0000-0000-0000-000000000000")).statusCode).toBe(404);
    expect((await scim("GET", "/Users/kein-uuid")).statusCode).toBe(404);

    // Seiten
    const page = (await scim("GET", "/Users?startIndex=2&count=1")).json();
    expect(page).toMatchObject({ startIndex: 2, itemsPerPage: 1 });
    expect(page.totalResults).toBeGreaterThanOrEqual(4);
  });

  let group: string;
  it("Gruppen ↔ Teams: anlegen mit Verzeichnis-ID, Mitglieder per PATCH, umbenennen, löschen", async () => {
    // vorhandenes Team mit OIDC-Gruppenzuordnung wird übernommen
    const team = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/teams`, { name: "Design alt", idpGroup: "grp-design" })).json();
    const r = await scim("POST", "/Groups", { schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"], displayName: "Design", externalId: "grp-design", members: [{ value: mia }] });
    expect(r.statusCode).toBe(201);
    group = r.json().id;
    expect(group).toBe(team.id);
    expect(r.json()).toMatchObject({ displayName: "Design", externalId: "grp-design", members: [{ value: mia }] });
    expect((await scim("POST", "/Groups", { displayName: "Design" })).statusCode).toBe(409);

    let p = await scim("PATCH", `/Groups/${group}`, { Operations: [{ op: "Add", path: "members", value: [{ value: ben }] }] });
    expect(p.statusCode).toBe(204);
    let g = (await scim("GET", `/Groups/${group}`)).json();
    expect(g.members.map((m: { value: string }) => m.value).sort()).toEqual([mia, ben].sort());
    p = await scim("PATCH", `/Groups/${group}`, { Operations: [{ op: "Remove", path: `members[value eq "${mia}"]` }, { op: "Replace", path: "displayName", value: "Gestaltung" }] });
    expect(p.statusCode).toBe(204);
    g = (await scim("GET", `/Groups/${group}?excludedAttributes=members`)).json();
    expect(g).toMatchObject({ displayName: "Gestaltung" });
    expect(g.members).toBeUndefined();
    const teams = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/teams`)).json() as { id: string; name: string; members: { id: string }[] }[];
    expect(teams.find((x) => x.id === group)).toMatchObject({ name: "Gestaltung", members: [{ id: ben }] });
    // Filter wie Entra
    expect((await scim("GET", `/Groups?filter=${encodeURIComponent('displayName eq "gestaltung"')}&excludedAttributes=members`)).json().totalResults).toBe(1);
    // unbekannte Mitglieder → 400
    const bad = await scim("PATCH", `/Groups/${group}`, { Operations: [{ op: "add", path: "members", value: [{ value: "00000000-0000-0000-0000-000000000000" }] }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().scimType).toBe("invalidValue");

    // Nutzer löschen entfernt die Mitgliedschaft samt Team
    expect((await scim("DELETE", `/Users/${ben}`)).statusCode).toBe(204);
    expect((await scim("GET", `/Groups/${group}`)).json().members).toEqual([]);
    expect(((await ctx.owner.get(`/api/orgs/${ctx.orgId}/members`)).json() as { id: string }[]).some((m) => m.id === ben)).toBe(false);

    const info = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/scim`)).json();
    expect(info).toMatchObject({ users: 1, groups: 1 });
    expect(info.tokens[0].lastUsedAt).not.toBeNull();

    expect((await scim("DELETE", `/Groups/${group}`)).statusCode).toBe(204);
    expect((await scim("GET", `/Groups/${group}`)).statusCode).toBe(404);
    const actions = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=scim.`)).json() as { action: string; actor: unknown; data: { via?: string } }[];
    expect(actions.every((a) => a.action.startsWith("scim.token") || (a.actor === null && a.data.via === "scim"))).toBe(true);
    expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(["scim.user_created", "scim.user_linked", "scim.group_linked", "scim.group_removed", "scim.token_created"]));
  });
});
