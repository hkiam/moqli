/**
 * Kommentare (Welle 13.3): Gelesen-Status je Person und Faden, Anhänge mit Größenlimit und Rechteprüfung.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe("Kommentare: gelesen und Anhänge", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string, pageId: string;
  let anna: { client: Client; id: string };
  let gast: { client: Client; id: string };
  beforeAll(async () => {
    t = await testApp(); ctx = await setup(t.app);
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Kommentare" })).json() as { id: string; pages: { id: string }[] };
    fileId = file.id; pageId = file.pages[0]!.id;
    anna = await member(t.app, ctx.owner, ctx.orgId, "anna-13@example.org", "guest");
    gast = await member(t.app, ctx.owner, ctx.orgId, "gast-13@example.org", "guest");
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [
      { subjectType: "user", subjectId: anna.id, role: "commenter" },
      { subjectType: "user", subjectId: gast.id, role: "viewer" },
    ] });
  });
  afterAll(() => t.close());

  const upload = (c: Client, bytes: Uint8Array, name: string, type = "application/octet-stream") =>
    t.app.inject({ method: "POST", url: `/api/files/${fileId}/comment-attachments?name=${encodeURIComponent(name)}`, payload: Buffer.from(bytes), headers: { cookie: c.cookie, "content-type": type } });

  it("Gelesen-Status je Person: Stichtag, einzelne Fäden und alle", async () => {
    const root = (await ctx.owner.post(`/api/files/${fileId}/comments`, { body: "Bitte prüfen", pageId, x: 1, y: 2 })).json();
    const r0 = (await anna.client.get(`/api/files/${fileId}/comment-reads`)).json();
    expect(typeof r0.since).toBe("string");
    expect(r0.reads).toEqual({});
    // lesen
    const marked = await anna.client.post(`/api/files/${fileId}/comment-reads`, { threadIds: [root.id] });
    expect(marked.statusCode).toBe(200);
    expect(Object.keys(marked.json().reads)).toEqual([root.id]);
    const r1 = (await anna.client.get(`/api/files/${fileId}/comment-reads`)).json();
    expect(r1.reads[root.id]).toBeTruthy();
    // jede Person hat ihren eigenen Stand
    expect((await ctx.owner.get(`/api/files/${fileId}/comment-reads`)).json().reads).toEqual({});
    // Antworten zählen nicht als eigener Faden
    const reply = (await anna.client.post(`/api/files/${fileId}/comments`, { body: "ok", threadId: root.id })).json();
    const all = await ctx.owner.post(`/api/files/${fileId}/comment-reads`, { all: true });
    expect(Object.keys(all.json().reads)).toEqual([root.id]);
    expect(all.json().reads[reply.id]).toBeUndefined();
    // ohne Leserecht nicht
    const fremd = new Client(t.app);
    expect((await fremd.get(`/api/files/${fileId}/comment-reads`)).statusCode).toBe(401);
  });

  it("Anhänge: hochladen, zuordnen, ausliefern, Rechte und Limit", async () => {
    const img = await upload(anna.client, PNG, "bild.png", "image/png");
    expect(img.statusCode, img.body).toBe(201);
    expect(img.json()).toMatchObject({ name: "bild.png", mime: "image/png", size: PNG.length });
    const doc = await upload(anna.client, new TextEncoder().encode("<script>alert(1)</script>"), "../../böse.html", "text/html");
    expect(doc.statusCode).toBe(201);
    // Pfad entfernt, nie als HTML ausgeliefert
    expect(doc.json()).toMatchObject({ name: "böse.html", mime: "application/octet-stream" });

    // Nur Lesende dürfen nichts hochladen
    expect((await upload(gast.client, PNG, "x.png")).statusCode).toBe(403);
    // vor dem Absenden sieht nur die hochladende Person den Anhang
    expect((await ctx.owner.get(`/api/comment-attachments/${img.json().id}`)).statusCode).toBe(404);
    expect((await anna.client.get(`/api/comment-attachments/${img.json().id}`)).statusCode).toBe(200);
    // fremde Anhänge lassen sich nicht verwenden
    expect((await ctx.owner.post(`/api/files/${fileId}/comments`, { body: "", attachments: [img.json().id], pageId, x: 0, y: 0 })).statusCode).toBe(400);
    // ohne Text und ohne Anhang geht nicht
    expect((await anna.client.post(`/api/files/${fileId}/comments`, { body: " ", pageId, x: 0, y: 0 })).statusCode).toBe(400);

    const c = await anna.client.post(`/api/files/${fileId}/comments`, { body: "", attachments: [img.json().id, doc.json().id], pageId, x: 5, y: 5 });
    expect(c.statusCode, c.body).toBe(201);
    expect(c.json().attachments.map((a: { name: string }) => a.name)).toEqual(["bild.png", "böse.html"]);
    // ein zweites Mal zuordnen geht nicht
    expect((await anna.client.post(`/api/files/${fileId}/comments`, { body: "nochmal", attachments: [img.json().id], pageId, x: 0, y: 0 })).statusCode).toBe(400);
    // Verwerfen nur vor dem Absenden
    expect((await anna.client.del(`/api/comment-attachments/${img.json().id}`)).statusCode).toBe(409);

    // alle mit Leserecht sehen sie, mit passenden Kopfzeilen
    const got = await gast.client.get(`/api/comment-attachments/${img.json().id}`);
    expect(got.statusCode).toBe(200);
    expect(got.headers["content-type"]).toBe("image/png");
    expect(got.rawPayload.length).toBe(PNG.length);
    const file = await gast.client.get(`/api/comment-attachments/${doc.json().id}`);
    expect(file.headers["content-type"]).toBe("application/octet-stream");
    expect(String(file.headers["content-disposition"])).toMatch(/^attachment;/);
    expect(file.headers["x-content-type-options"]).toBe("nosniff");
    expect((await new Client(t.app).get(`/api/comment-attachments/${img.json().id}`)).statusCode).toBe(401);
    expect((await ctx.owner.get(`/api/files/${fileId}/comments`)).json().find((x: { id: string }) => x.id === c.json().id).attachments).toHaveLength(2);

    // Größenlimit
    const big = await upload(anna.client, new Uint8Array(10 * 1024 * 1024 + 1), "gross.bin");
    expect(big.statusCode).toBe(413);

    // Löschen des Kommentars entfernt die Anhänge
    expect((await anna.client.del(`/api/comments/${c.json().id}`)).statusCode).toBe(204);
    expect((await anna.client.get(`/api/comment-attachments/${img.json().id}`)).statusCode).toBe(404);
    expect(await t.services.blobs.get(`files/${fileId}/comments/${img.json().id}`)).toBeUndefined();

    // nicht abgeschickten Anhang verwerfen
    const tmp = await upload(anna.client, PNG, "weg.png");
    expect((await ctx.owner.del(`/api/comment-attachments/${tmp.json().id}`)).statusCode).toBe(404);
    expect((await anna.client.del(`/api/comment-attachments/${tmp.json().id}`)).statusCode).toBe(204);
  });
});
