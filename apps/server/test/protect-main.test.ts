/**
 * Geschützter Hauptstand: Bearbeitende ändern die Hauptdatei nur über Branches; Zusammenführen erst nach Freigabe.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeUpdate } from "@moqli/model";
import * as Y from "yjs";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Geschützter Hauptstand", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("Bearbeitende arbeiten in Branches, Zusammenführen nach Freigabe", async () => {
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Haupt" })).json() as { id: string; pages: { id: string }[] };
    const page = file.pages[0]!.id;
    const ed = await member(t.app, ctx.owner, ctx.orgId, "ed-schutz@example.com");
    expect((await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: ed.id, role: "editor" }] })).statusCode).toBeLessThan(300);
    const frame = (c = ed.client, fileId = file.id, name = "Neu") => c.post("/api/q/propose_changes", { fileId, title: name, apply: true, screenshot: false, ops: [{ op: "create", type: "frame", parent: page, props: { name, width: 40, height: 40 } }] });

    // ohne Schutz darf die Person direkt ändern
    expect((await frame()).statusCode).toBe(200);

    expect((await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { protectMain: true })).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/projects/${ctx.projectId}`)).json().protectMain).toBe(true);

    // Hauptdatei: nur noch Entwickeln, mit Hinweis
    const meta = (await ed.client.get(`/api/files/${file.id}`)).json();
    expect(meta).toMatchObject({ role: "developer", protectedMain: true, canBranch: true });
    const denied = await frame();
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe("protected-main");
    // auch der Live-Abgleich
    const yd = new Y.Doc(); yd.getMap("x").set("a", 1);
    expect((await ed.client.post(`/api/files/${file.id}/sync`, { update: encodeUpdate(Y.encodeStateAsUpdate(yd)) })).statusCode).toBe(403);
    // Admins dürfen weiter
    expect((await frame(ctx.owner, file.id, "Admin")).statusCode).toBe(200);

    // Branch anlegen und darin arbeiten
    const br = await ed.client.post("/api/q/create_branch", { fileId: file.id, title: "Vorschlag" });
    expect(br.statusCode, br.body).toBe(200);
    const branchId = br.json().branch.id as string;
    expect((await ed.client.get(`/api/files/${branchId}`)).json().role).toBe("editor");
    expect((await frame(ed.client, branchId, "Im Branch")).statusCode).toBe(200);

    // ohne Freigabe kein Zusammenführen
    const early = await ed.client.post("/api/q/merge_branch", { branchId });
    expect(early.statusCode).toBe(409);
    expect(early.json().code).toBe("protected-main");
    expect((await ed.client.post("/api/q/review_branch", { branchId, verdict: "approve" })).statusCode).toBe(400);

    // Freigabe durch jemand anderen, dann darf die Bearbeitende zusammenführen
    expect((await ctx.owner.post("/api/q/review_branch", { branchId, verdict: "approve", comment: "passt" })).statusCode).toBe(200);
    const merged = await ed.client.post("/api/q/merge_branch", { branchId });
    expect(merged.statusCode, merged.body).toBe(200);
    const outline = await ctx.owner.post("/api/q/get_file_outline", { fileId: file.id });
    expect(JSON.stringify(outline.json())).toContain("Im Branch");

    // Schutz wieder aus → direkt bearbeiten
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { protectMain: false });
    expect((await ed.client.get(`/api/files/${file.id}`)).json().role).toBe("editor");
  });
});
