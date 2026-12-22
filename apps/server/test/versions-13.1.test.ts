/**
 * Versionsverlauf (Welle 13.1): Version ansehen (Dokument), umbenennen, als Kopie anlegen – mit Rechteprüfung.
 */
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MoqliDocument } from "@moqli/model";
import { versionCopyName } from "../src/routes/versions.ts";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Versionsverlauf", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  let frameId: string;
  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Verlauf" })).json() as { id: string; pages: { id: string }[] };
    fileId = file.id;
    // v2: ein roter Rahmen
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Inhalt", apply: true, ops: [
      { op: "create", ref: "a", type: "frame", parent: file.pages[0]!.id, props: { name: "Erster Stand", width: 200, height: 100, fill: "#FF0000" } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    frameId = r.json().refs.a;
    expect((await ctx.owner.post(`/api/files/${fileId}/versions/live`, { label: "Rot" })).statusCode).toBe(201);
    // v3: umbenannt
    await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Name", apply: true, ops: [{ op: "update", id: frameId, props: { name: "Zweiter Stand" } }] });
    expect((await ctx.owner.post(`/api/files/${fileId}/versions/live`, {})).statusCode).toBe(201);
  }, 60_000);
  afterAll(() => t.close());

  const docOf = async (url: string) => {
    const res = await ctx.owner.get(url);
    expect(res.statusCode, res.body).toBe(200);
    return JSON.parse(gunzipSync(res.rawPayload).toString("utf8")) as MoqliDocument;
  };

  it("liefert das Dokument einer früheren Version schreibgeschützt", async () => {
    const v2 = await docOf(`/api/files/${fileId}/versions/2/document`);
    expect(v2.nodes[frameId]?.name).toBe("Erster Stand");
    const v3 = await docOf(`/api/files/${fileId}/versions/3/document`);
    expect(v3.nodes[frameId]?.name).toBe("Zweiter Stand");
    const v1 = await docOf(`/api/files/${fileId}/versions/1/document`);
    expect(v1.nodes[frameId]).toBeUndefined();
    expect((await ctx.owner.get(`/api/files/${fileId}/versions/9/document`)).statusCode).toBe(404);
  });

  it("benennt Versionen um und entfernt die Bezeichnung", async () => {
    const r = await ctx.owner.patch(`/api/files/${fileId}/versions/2`, { label: "  Freigabe Kunde  " });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ number: 2, label: "Freigabe Kunde" });
    const list = (await ctx.owner.get(`/api/files/${fileId}/versions`)).json() as { number: number; label: string | null }[];
    expect(list.find((v) => v.number === 2)?.label).toBe("Freigabe Kunde");
    expect((await ctx.owner.patch(`/api/files/${fileId}/versions/3`, { label: "" })).json().label).toBeNull();
    expect((await ctx.owner.patch(`/api/files/${fileId}/versions/42`, { label: "x" })).statusCode).toBe(404);
  });

  it("legt eine Version als neue Datei im selben Projekt an", async () => {
    const r = await ctx.owner.post(`/api/files/${fileId}/versions/2/copy`, {});
    expect(r.statusCode, r.body).toBe(201);
    const copy = r.json() as { id: string; name: string; projectId: string; version: number };
    expect(copy.name).toBe("Verlauf (v2 – Freigabe Kunde)");
    expect(copy.projectId).toBe(ctx.projectId);
    expect(copy.version).toBe(1);
    const doc = await docOf(`/api/files/${copy.id}/document`);
    expect(doc.nodes[frameId]?.name).toBe("Erster Stand");
    // Original unverändert
    expect((await ctx.owner.get(`/api/files/${fileId}`)).json().version).toBe(3);
    const named = await ctx.owner.post(`/api/files/${fileId}/versions/1/copy`, { name: "Leerer Anfang" });
    expect(named.json().name).toBe("Leerer Anfang");
  });

  it("prüft die Rechte: Lesende dürfen weder umbenennen noch ohne Projektrecht kopieren", async () => {
    const anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org", "guest");
    // Fremde Gäste sehen die Version nicht
    expect([403, 404]).toContain((await anna.client.get(`/api/files/${fileId}/versions/2/document`)).statusCode);
    // Anna darf im Projekt nur ansehen
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: anna.id, role: "viewer" }] });
    const doc = await anna.client.get(`/api/files/${fileId}/versions/2/document`);
    expect(doc.statusCode).toBe(200);
    expect((await anna.client.patch(`/api/files/${fileId}/versions/2`, { label: "Anna" })).statusCode).toBe(403);
    const copy = await anna.client.post(`/api/files/${fileId}/versions/2/copy`, {});
    expect([403, 404]).toContain(copy.statusCode);
    // ohne Anmeldung gar nichts
    const anon = await t.app.inject({ method: "GET", url: `/api/files/${fileId}/versions/2/document` });
    expect([401, 403, 404]).toContain(anon.statusCode);
  });

  it("baut den Namen der Kopie", () => {
    expect(versionCopyName("App", 4, null)).toBe("App (v4)");
    expect(versionCopyName("App", 4, "Review")).toBe("App (v4 – Review)");
    expect(versionCopyName("x".repeat(250), 1, null)).toHaveLength(200);
  });
});
