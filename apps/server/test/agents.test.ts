import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

const apps: TestApp[] = [];
afterEach(async () => { while (apps.length) await apps.pop()!.close(); });

async function fakeFile(t: TestApp, projectId: string, createdBy: string, name: string) {
  const id = randomUUID();
  await t.services.files.create(id, projectId, createdBy, {
    name, source: { format: "figma", originalName: `${name}.fig`, bytes: 4, figVersion: 1 },
    stats: { nodes: 1, pages: 1, variables: 0, images: 0 }, pages: [{ id: "0:1", name: "Seite 1", internal: false, nodeCount: 1 }],
  }, { source: new Uint8Array([1, 2, 3, 4]), report: { ok: true }, clientDocGz: new Uint8Array([31, 139, 8, 0]), thumbnail: new Uint8Array([137, 80, 78, 71]) });
  return id;
}

describe("KI-Agenten", () => {
  it("anlegen, teilen und verwalten je nach Geltungsbereich", async () => {
    const t = await testApp(); apps.push(t);
    const ctx = await setup(t.app);
    const anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org");
    const bob = await member(t.app, ctx.owner, ctx.orgId, "bob@example.org");
    const file = await fakeFile(t, ctx.projectId, ctx.ownerId, "Startseite");
    const other = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Anderes" })).json().id as string;
    const otherFile = await fakeFile(t, other, ctx.ownerId, "Woanders");

    // Organisation: nur Admins
    const org = await ctx.owner.post("/api/agents", { fileId: file, scope: "org", name: "A11y-Prüfer", icon: "♿", instructions: "Prüfe Kontraste.", starters: ["Prüf die Auswahl"], canEdit: false });
    expect(org.statusCode, org.body).toBe(201);
    expect(org.json()).toMatchObject({ scope: "org", projectId: null, canEdit: false, starters: ["Prüf die Auswahl"], mine: true, canManage: true });
    expect((await anna.client.post("/api/agents", { fileId: file, scope: "org", name: "x", instructions: "" })).statusCode).toBe(403);
    // privat und Projekt: Mitglieder (Standardrolle im Projekt darf bearbeiten)
    const mine = (await anna.client.post("/api/agents", { fileId: file, scope: "private", name: "Annas Texte", instructions: "Kurz und freundlich." })).json();
    const proj = await anna.client.post("/api/agents", { fileId: file, scope: "project", name: "Startseiten-Bauer", instructions: "Nutze das Designsystem." });
    expect(proj.statusCode, proj.body).toBe(201);

    const names = async (c: typeof anna.client, f = file) => ((await c.get(`/api/files/${f}/agents`)).json() as { name: string }[]).map((a) => a.name);
    expect(await names(anna.client)).toEqual(["A11y-Prüfer", "Annas Texte", "Startseiten-Bauer"]);
    expect(await names(bob.client)).toEqual(["A11y-Prüfer", "Startseiten-Bauer"]);
    // anderes Projekt: nur der Agent der Organisation
    expect(await names(ctx.owner, otherFile)).toEqual(["A11y-Prüfer"]);

    // verwalten: eigener privater Agent ja, fremder nein (404), Organisation nur Admins
    expect((await anna.client.patch(`/api/agents/${mine.id}`, { name: "Annas Texter", starters: ["Kürzen"] })).json()).toMatchObject({ name: "Annas Texter", starters: ["Kürzen"] });
    expect((await bob.client.patch(`/api/agents/${mine.id}`, { name: "fremd" })).statusCode).toBe(404);
    expect((await anna.client.del(`/api/agents/${org.json().id}`)).statusCode).toBe(404);
    expect((await anna.client.patch(`/api/agents/${mine.id}`, { scope: "org" })).statusCode).toBe(403);
    const bobView = ((await bob.client.get(`/api/files/${file}/agents`)).json() as { name: string; canManage: boolean; mine: boolean }[]);
    expect(bobView.find((a) => a.name === "Startseiten-Bauer")).toMatchObject({ canManage: false, mine: false });
    // Admins verwalten alles; Löschen wird protokolliert
    expect((await ctx.owner.del(`/api/agents/${proj.json().id}`)).statusCode).toBe(200);
    expect(await names(bob.client)).toEqual(["A11y-Prüfer"]);
    const log = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=agent.`)).json() as { items?: { action: string }[] } | { action: string }[];
    const actions = (Array.isArray(log) ? log : log.items ?? []).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["agent.created", "agent.updated", "agent.deleted"]));
    // Prüfung der Eingaben
    expect((await anna.client.post("/api/agents", { fileId: file, scope: "private", name: "", instructions: "" })).statusCode).toBe(400);
    expect((await anna.client.post("/api/agents", { fileId: file, scope: "private", name: "x", instructions: "", starters: Array(7).fill("a") })).statusCode).toBe(400);
  });
});
