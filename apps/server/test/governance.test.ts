import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSketchFixture } from "../../../packages/io-formats/test/sketch-fixture.ts";
import { runMaintenance } from "../src/policies.ts";
import { member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

describe("Freigaben einzelner Dateien, Gäste, Richtlinien und Protokoll", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileA: string, fileB: string;

  const upload = async (name: string) => {
    const body = multipartBody(name, buildSketchFixture());
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    return r.json()[0].id as string;
  };

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    fileA = await upload("A.sketch");
    fileB = await upload("B.sketch");
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("gibt einem Gast genau eine Datei frei", async () => {
    const guest = await member(t.app, ctx.owner, ctx.orgId, "gast@extern.example", "guest");
    expect((await guest.client.get(`/api/files/${fileA}`)).statusCode).toBe(404);
    expect((await guest.client.get("/api/files")).json()).toEqual([]);

    const put = await ctx.owner.put(`/api/files/${fileA}/grants`, { grants: [{ subjectType: "user", subjectId: guest.id, role: "commenter" }] });
    expect(put.statusCode).toBe(200);
    expect((await guest.client.get(`/api/files/${fileA}`)).statusCode).toBe(200);
    expect((await guest.client.get(`/api/files/${fileB}`)).statusCode).toBe(404);
    const list = (await guest.client.get("/api/files")).json();
    expect(list.map((f: { id: string; role: string }) => [f.id, f.role])).toEqual([[fileA, "commenter"]]);
    // kommentieren ja, bearbeiten nein
    expect((await guest.client.post(`/api/files/${fileA}/comments`, { body: "Sieht gut aus", pageId: "x", x: 1, y: 1 })).statusCode).toBeLessThan(300);
    expect((await guest.client.put(`/api/files/${fileA}/grants`, { grants: [] })).statusCode).toBe(403);
    const grants = (await ctx.owner.get(`/api/files/${fileA}/grants`)).json();
    expect(grants).toMatchObject({ canEdit: true, grants: [{ subjectType: "user", subjectId: guest.id, role: "commenter", orgRole: "guest" }] });

    // Mitglied mit Ansehen-Recht im Projekt bekommt per Datei mehr
    const m = await member(t.app, ctx.owner, ctx.orgId, "maria@example.org");
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: "viewer" });
    expect((await m.client.get("/api/files")).json().find((f: { id: string }) => f.id === fileB).role).toBe("viewer");
    await ctx.owner.put(`/api/files/${fileB}/grants`, { grants: [{ subjectType: "user", subjectId: m.id, role: "editor" }] });
    expect((await m.client.get("/api/files")).json().find((f: { id: string }) => f.id === fileB).role).toBe("editor");
    // Bearbeiten darf weitergeben, aber nicht mehr als die eigene Rolle; keine Fremden
    expect((await m.client.put(`/api/files/${fileB}/grants`, { grants: [{ subjectType: "user", subjectId: m.id, role: "editor" }, { subjectType: "user", subjectId: guest.id, role: "viewer" }] })).statusCode).toBe(200);
    expect((await m.client.put(`/api/files/${fileB}/grants`, { grants: [{ subjectType: "user", subjectId: "00000000-0000-4000-8000-000000000000", role: "viewer" }] })).statusCode).toBe(400);

    // Gast entfernt → Freigaben weg
    expect((await ctx.owner.del(`/api/orgs/${ctx.orgId}/members/${guest.id}`)).statusCode).toBe(204);
    expect((await ctx.owner.get(`/api/files/${fileA}/grants`)).json().grants).toEqual([]);
  });

  it("setzt Richtlinien durch: Domains, Gast-Ablauf, Linkdauer, Freigaben abschalten", async () => {
    const pol = await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { memberDomains: ["example.org"], guestDomains: ["partner.example"], guestExpiryDays: 30, linkMaxDays: 14, guestFileSharing: false });
    expect(pol.statusCode).toBe(200);
    expect(pol.json()).toMatchObject({ allowPublicLinks: true, memberDomains: ["example.org"], guestExpiryDays: 30, linkMaxDays: 14, fileSharing: "editors" });
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { memberDomains: ["kein domain"] })).statusCode).toBe(400);

    expect((await ctx.owner.post(`/api/orgs/${ctx.orgId}/members`, { email: "x@fremd.example", role: "member" })).json().error).toMatch(/example\.org/);
    expect((await ctx.owner.post(`/api/orgs/${ctx.orgId}/members`, { email: "x@sub.example.org", role: "member" })).statusCode).toBe(201);
    expect((await ctx.owner.post(`/api/orgs/${ctx.orgId}/members`, { email: "g@example.org", role: "guest" })).statusCode).toBe(403);
    expect((await ctx.owner.post(`/api/orgs/${ctx.orgId}/members`, { email: "g@partner.example", role: "guest", expiresDays: 90 })).statusCode).toBe(400);
    const guest = await member(t.app, ctx.owner, ctx.orgId, "p@partner.example", "guest");
    const listed = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/members`)).json().find((x: { id: string }) => x.id === guest.id);
    const days = (Date.parse(listed.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    // Gäste dürfen keine Dateien bekommen
    expect((await ctx.owner.put(`/api/files/${fileA}/grants`, { grants: [{ subjectType: "user", subjectId: guest.id, role: "viewer" }] })).statusCode).toBe(403);

    // Links: Höchstdauer, Standard = Höchstdauer
    expect((await ctx.owner.post(`/api/files/${fileA}/links`, { expiresDays: 30 })).statusCode).toBe(400);
    expect((await ctx.owner.post(`/api/files/${fileA}/links`, {})).statusCode).toBe(201);
    const links = (await ctx.owner.get(`/api/files/${fileA}/links`)).json();
    expect((Date.parse(links[0].expiresAt) - Date.now()) / 86_400_000).toBeGreaterThan(13.9);

    // abgelaufener Gast: sofort ohne Zugang, die Wartung räumt auf und protokolliert
    await t.services.db.query("update org_members set expires_at = now() - interval '1 minute' where user_id = $1", [guest.id]);
    expect((await guest.client.get(`/api/orgs/${ctx.orgId}`)).statusCode).toBe(404);
    expect((await guest.client.get("/api/me")).json().orgs).toEqual([]);
    const r = await runMaintenance(t.services.db, (p, e) => t.services.audit(p, e));
    expect(r.expired).toBe(1);
    const log = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=member.expired`)).json();
    expect(log[0]).toMatchObject({ action: "member.expired", via: "system", targetId: guest.id });

    // Freigaben abschalten
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { fileSharing: "off", allowPublicLinks: false });
    expect((await ctx.owner.put(`/api/files/${fileA}/grants`, { grants: [] })).json().error).toMatch(/abgeschaltet/);
    expect((await ctx.owner.post(`/api/files/${fileA}/links`, {})).statusCode).toBe(403);
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}`)).json().allowPublicLinks).toBe(false);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { fileSharing: "editors", allowPublicLinks: true, memberDomains: [], guestDomains: [], guestExpiryDays: null, linkMaxDays: null });
  });

  it("filtert und exportiert das Protokoll und hält die Aufbewahrungsfrist ein", async () => {
    const q = (s: string) => ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?${s}`);
    const prefix = (await q("action=member.")).json();
    expect(prefix.length).toBeGreaterThan(2);
    expect(new Set(prefix.map((r: { action: string }) => r.action.split(".")[0]))).toEqual(new Set(["member"]));
    expect((await q(`target=${fileA}&action=file.grants_updated`)).json().length).toBeGreaterThanOrEqual(1);
    expect((await q(`actor=${ctx.ownerId}&q=partner.example`)).json().every((r: { actor: { id: string } }) => r.actor.id === ctx.ownerId)).toBe(true);
    expect((await q("from=2999-01-01")).json()).toEqual([]);
    const today = new Date().toISOString().slice(0, 10);
    expect((await q(`from=${today}&to=${today}`)).json().length).toBeGreaterThan(5);

    const csv = await q("format=csv&action=member.");
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.headers["content-disposition"]).toMatch(/moqli-protokoll-.*\.csv/);
    const lines = csv.body.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("id,zeit,person,e-mail,über,aktion,zieltyp,ziel,daten");
    expect(lines.length).toBe(prefix.length + 1);
    const jsonl = (await q("format=jsonl&action=member.added")).body.trim().split("\n").map((l) => JSON.parse(l));
    expect(jsonl[0]).toMatchObject({ action: "member.added", actor: { email: "owner@example.org" } });
    // der Export selbst wird protokolliert
    expect((await q("action=audit.exported")).json()).toHaveLength(2);

    // Aufbewahrung: Einträge älter als 30 Tage verschwinden
    await t.services.db.query("update audit_log set at = now() - interval '40 days' where action = 'member.added'");
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { auditRetentionDays: 30 });
    const r = await runMaintenance(t.services.db, (p, e) => t.services.audit(p, e));
    expect(r.auditDeleted).toBeGreaterThan(1);
    expect((await q("action=member.added")).json()).toEqual([]);
    // Mitglieder dürfen das Protokoll nicht lesen
    const m = await member(t.app, ctx.owner, ctx.orgId, "leser@example.org");
    expect((await m.client.get(`/api/orgs/${ctx.orgId}/audit`)).statusCode).toBe(403);
  });

  it("sperrt Export für Betrachter, wenn die Datei es verlangt", async () => {
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: "viewer" });
    const v = await member(t.app, ctx.owner, ctx.orgId, "vera@example.org");
    expect((await v.client.get(`/api/files/${fileA}`)).json()).toMatchObject({ role: "viewer", viewerExport: true, canExport: true });
    expect((await v.client.get(`/api/files/${fileA}/tokens`)).statusCode).toBe(200);
    // nur Bearbeitende dürfen die Einstellung ändern
    expect((await v.client.patch(`/api/files/${fileA}`, { viewerExport: false })).statusCode).toBe(403);
    expect((await ctx.owner.patch(`/api/files/${fileA}`, { viewerExport: false })).json()).toMatchObject({ viewerExport: false });
    expect((await v.client.get(`/api/files/${fileA}`)).json()).toMatchObject({ viewerExport: false, canExport: false });
    expect((await v.client.get(`/api/files/${fileA}/tokens`)).statusCode).toBe(403);
    // auch über REST/MCP-Abfragen
    expect((await v.client.post("/api/q/export_tokens", { fileId: fileA })).statusCode).toBe(403);
    expect((await ctx.owner.post("/api/q/export_tokens", { fileId: fileA })).statusCode).toBe(200);
    // ab Entwickeln bleibt Export erlaubt
    expect((await ctx.owner.get(`/api/files/${fileA}`)).json()).toMatchObject({ canExport: true });
    expect((await ctx.owner.get(`/api/files/${fileA}/tokens`)).statusCode).toBe(200);
    await ctx.owner.patch(`/api/files/${fileA}`, { viewerExport: true });
  });

  it("meldet nach dem Leerlauf-Timeout der Organisation ab", async () => {
    const l = await member(t.app, ctx.owner, ctx.orgId, "lea@example.org");
    // ohne Richtlinie: kein Timeout
    expect((await l.client.post("/api/auth/activity", { active: false })).json()).toMatchObject({ idleTimeoutMinutes: null });
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { idleTimeoutMinutes: 2 })).statusCode).toBe(400);
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { idleTimeoutMinutes: 15 })).json()).toMatchObject({ idleTimeoutMinutes: 15 });
    expect((await l.client.post("/api/auth/activity", {})).json()).toEqual({ idleTimeoutMinutes: 15, idleSeconds: 0 });
    // zehn Minuten still: noch angemeldet, Abfrage ohne Eingabe verlängert nicht
    await t.services.db.query("update sessions set last_active_at = now() - interval '10 minutes' where user_id = $1", [l.id]);
    expect((await l.client.get("/api/me")).json().user?.email).toBe("lea@example.org");
    expect((await l.client.post("/api/auth/activity", { active: false })).json().idleSeconds).toBeGreaterThanOrEqual(600);
    // über 15 Minuten: abgemeldet, Sitzung gelöscht
    await t.services.db.query("update sessions set last_active_at = now() - interval '16 minutes' where user_id = $1", [l.id]);
    expect((await l.client.get("/api/me")).json().user).toBeNull();
    expect((await t.services.db.one<{ n: number }>("select count(*)::int as n from sessions where user_id = $1", [l.id]))?.n).toBe(0);
    expect((await l.client.post("/api/auth/activity", {})).statusCode).toBe(401);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { idleTimeoutMinutes: null });
  });

  it("Teilen wie in Figma: Zugriff mit Herkunft, nur eingeladene Personen, Einladen per E-Mail, Zugriff anfragen", async () => {
    const file = await upload("Geheim.sketch");
    const ed = await member(t.app, ctx.owner, ctx.orgId, "edda@example.org");
    const mo = await member(t.app, ctx.owner, ctx.orgId, "moritz@example.org");
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: ed.id, role: "editor" }] });
    const project = (await ctx.owner.get(`/api/projects/${ctx.projectId}`)).json();
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: "viewer" });

    // Wer hat Zugriff – mit Herkunft
    let g = (await ed.client.get(`/api/files/${file}/grants`)).json();
    expect(g).toMatchObject({ canEdit: true, restricted: false, canInvite: false, links: 0, requests: [] });
    expect(g.inherited).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "user", id: ctx.ownerId, role: "owner", source: "org", active: true }),
      expect.objectContaining({ kind: "user", id: ed.id, role: "editor", source: "project", active: true }),
      expect.objectContaining({ kind: "org", role: "viewer", source: "default", active: true }),
    ]));
    expect((await mo.client.get(`/api/files/${file}`)).statusCode).toBe(200);

    // nur eingeladene Personen: Projekt-Rechte gelten nicht mehr, wer einschränkt, behält den Zugriff
    expect((await mo.client.patch(`/api/files/${file}`, { restricted: true })).statusCode).toBe(403);
    expect((await ed.client.patch(`/api/files/${file}`, { restricted: true })).statusCode).toBe(200);
    expect((await mo.client.get(`/api/files/${file}`)).statusCode).toBe(404);
    expect((await mo.client.get("/api/files")).json().some((f: { id: string }) => f.id === file)).toBe(false);
    expect((await ed.client.get(`/api/files/${file}`)).json()).toMatchObject({ role: "editor", restricted: true });
    expect((await ctx.owner.get(`/api/files/${file}`)).statusCode).toBe(200);
    g = (await ed.client.get(`/api/files/${file}/grants`)).json();
    expect(g.grants).toEqual([expect.objectContaining({ subjectId: ed.id, role: "editor" })]);
    expect(g.inherited.find((x: { source: string }) => x.source === "default")).toMatchObject({ active: false });

    // Zugriff anfragen: Moritz fragt, Edda sieht die Anfrage und nimmt sie an
    expect((await mo.client.get(`/api/files/${file}/access-request`)).json()).toBeNull();
    expect((await mo.client.post(`/api/files/${file}/access-requests`, { role: "commenter", message: "Für das Review" })).statusCode).toBe(202);
    expect((await mo.client.post(`/api/files/${file}/access-requests`, { role: "editor" })).statusCode).toBe(202);
    expect((await mo.client.get(`/api/files/${file}/access-request`)).json()).toMatchObject({ status: "open", role: "editor" });
    expect((await ed.client.get(`/api/files/${file}`)).json().accessRequests).toBe(1);
    g = (await ed.client.get(`/api/files/${file}/grants`)).json();
    expect(g.requests).toEqual([expect.objectContaining({ userId: mo.id, role: "editor", message: "" })]);
    // unbekannte Datei verrät nichts
    expect((await mo.client.post(`/api/files/00000000-0000-4000-8000-000000000000/access-requests`, {})).statusCode).toBe(202);
    expect((await mo.client.post(`/api/files/${file}/access-requests/${g.requests[0].id}`, { decision: "approve" })).statusCode).toBe(404);
    expect((await ed.client.post(`/api/files/${file}/access-requests/${g.requests[0].id}`, { decision: "approve", role: "commenter" })).statusCode).toBe(200);
    expect((await mo.client.get(`/api/files/${file}`)).json().role).toBe("commenter");
    expect((await mo.client.get(`/api/files/${file}/access-request`)).json()).toMatchObject({ status: "approved" });
    expect((await mo.client.post(`/api/files/${file}/access-requests`, { role: "viewer" })).statusCode).toBe(409);

    // Einladen per E-Mail: Mitglied direkt; neue Person nur mit Richtlinie bzw. durch Admins, dann als Gast
    expect((await ed.client.post(`/api/files/${file}/invite`, { email: "Moritz@Example.org", role: "developer" })).json()).toMatchObject({ userId: mo.id, invited: false });
    expect((await ed.client.post(`/api/files/${file}/invite`, { email: "neu@partner.example", role: "viewer" })).statusCode).toBe(403);
    expect((await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { guestInvites: true, guestFileSharing: true })).json()).toMatchObject({ guestInvites: true });
    expect((await ed.client.get(`/api/files/${file}/grants`)).json().canInvite).toBe(true);
    const inv = await ed.client.post(`/api/files/${file}/invite`, { email: "neu@partner.example", role: "commenter" });
    expect(inv.statusCode, inv.body).toBe(201);
    expect(inv.json().invited).toBe(true);
    const members = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/members`)).json() as { email: string; role: string }[];
    expect(members.find((m) => m.email === "neu@partner.example")?.role).toBe("guest");
    // höchstens die eigene Rolle; ungültige Adresse
    expect((await mo.client.post(`/api/files/${file}/invite`, { email: "x@example.org", role: "editor" })).statusCode).toBe(403);
    expect((await ed.client.post(`/api/files/${file}/invite`, { email: "keine-adresse", role: "viewer" })).statusCode).toBe(400);

    // Einschränkung aufheben: Projekt-Rechte gelten wieder
    await ed.client.patch(`/api/files/${file}`, { restricted: false });
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}/policy`, { guestInvites: false });
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: project.defaultRole ?? null });
  });
});
