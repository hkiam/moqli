/**
 * Projekt-Releases: benannter Stand über alle Dateien, Live-Stände vorher sichern, Stand seither, Git-Tag, MCP.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Projekt-Releases", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const draw = async (fileId: string, page: string, name: string) => {
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId, title: name, apply: true, screenshot: false, ops: [{ op: "create", type: "frame", parent: page, props: { name, width: 50, height: 50 } }] });
    expect(r.statusCode, r.body).toBe(200);
  };

  it("legt an, sichert Live-Stände und zeigt den Stand seither", async () => {
    const a = await newFile("A"), b = await newFile("B");
    await draw(a.id, a.pages[0]!.id, "Eins");
    const before = (await ctx.owner.get(`/api/files/${a.id}`)).json().version as number;

    const res = await ctx.owner.post(`/api/projects/${ctx.projectId}/releases`, { name: "2026.1", description: "Erster Stand", gitTag: "v2026.1", saveLive: true });
    expect(res.statusCode, res.body).toBe(201);
    const rel = res.json();
    expect(rel).toMatchObject({ name: "2026.1", description: "Erster Stand", gitTag: "v2026.1" });
    const fa = rel.files.find((f: { fileId: string }) => f.fileId === a.id);
    expect(fa.version).toBeGreaterThan(before);
    expect(rel.files.map((f: { fileId: string }) => f.fileId)).toEqual(expect.arrayContaining([a.id, b.id]));

    // gleicher Name (ohne Groß/Klein) → 409
    expect((await ctx.owner.post(`/api/projects/${ctx.projectId}/releases`, { name: "2026.1".toUpperCase() })).statusCode).toBe(409);

    // unverändert
    let status = (await ctx.owner.get(`/api/releases/${rel.id}`)).json();
    expect(status.current.every((c: { changed: boolean }) => !c.changed)).toBe(true);

    // B ändern und speichern → „geändert seither“
    await draw(b.id, b.pages[0]!.id, "Zwei");
    expect((await ctx.owner.post(`/api/files/${b.id}/versions/live`, {})).statusCode).toBeLessThan(300);
    status = (await ctx.owner.get(`/api/releases/${rel.id}`)).json();
    expect(status.current.find((c: { fileId: string }) => c.fileId === b.id).changed).toBe(true);
    expect(status.current.find((c: { fileId: string }) => c.fileId === a.id).changed).toBe(false);

    // Git-Tag nachtragen
    expect((await ctx.owner.patch(`/api/releases/${rel.id}`, { gitTag: "v2026.1.0" })).json().gitTag).toBe("v2026.1.0");

    // nur gewählte Dateien; fremde Datei-ID → 400
    const only = await ctx.owner.post(`/api/projects/${ctx.projectId}/releases`, { name: "nur A", fileIds: [a.id] });
    expect(only.json().files.map((f: { fileId: string }) => f.fileId)).toEqual([a.id]);
    expect((await ctx.owner.post(`/api/projects/${ctx.projectId}/releases`, { name: "x", fileIds: ["00000000-0000-4000-8000-000000000000"] })).statusCode).toBe(400);

    // Liste, neueste zuerst
    expect((await ctx.owner.get(`/api/projects/${ctx.projectId}/releases`)).json().map((r: { name: string }) => r.name)).toEqual(["nur A", "2026.1"]);

    // MCP
    const q = await ctx.owner.post("/api/q/list_releases", { projectId: ctx.projectId });
    expect(q.statusCode, q.body).toBe(200);
    expect(JSON.stringify(q.json())).toContain("2026.1");
    const one = await ctx.owner.post("/api/q/list_releases", { releaseId: rel.id });
    expect(JSON.stringify(one.json())).toContain("v2026.1.0");
    const made = await ctx.owner.post("/api/q/create_release", { projectId: ctx.projectId, name: "per MCP" });
    expect(made.statusCode, made.body).toBe(200);

    // Mitglieder sehen Releases, löschen dürfen nur Verwaltende
    const other = await member(t.app, ctx.owner, ctx.orgId, "gast-release@example.com");
    expect((await other.client.get(`/api/releases/${rel.id}`)).statusCode).toBe(200);
    expect((await other.client.del(`/api/releases/${rel.id}`)).statusCode).toBe(403);

    // löschen
    expect((await ctx.owner.del(`/api/releases/${rel.id}`)).statusCode).toBe(204);
    expect((await ctx.owner.get(`/api/releases/${rel.id}`)).statusCode).toBe(404);
  });
});
