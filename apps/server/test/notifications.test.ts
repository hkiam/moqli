/**
 * Glocke (Welle 11.5): Benachrichtigungen für Erwähnungen, Antworten, Freigaben und Bibliotheks-Updates,
 * gelesen/ungelesen, nur eigene, nur zu lesbaren Dateien, live per SSE.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, member, setup, testApp, type TestApp } from "./helpers.ts";

interface Item { id: string; kind: string; title: string; body: string; link: string; read: boolean; file: { id: string } | null; actor: { name: string } | null }

describe("Glocke (Welle 11.5)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let mia: Awaited<ReturnType<typeof member>>;
  let otto: Awaited<ReturnType<typeof member>>;
  let fileId: string;
  let pageId: string;

  const inbox = async (c: Client, q = "") => (await c.get(`/api/me/notifications${q}`)).json() as { items: Item[]; unread: number };

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    mia = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    otto = await member(t.app, ctx.owner, ctx.orgId, "otto@example.org");
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: mia.id, role: "editor" }, { subjectType: "user", subjectId: otto.id, role: "editor" }] });
    const f = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Shop" })).json();
    fileId = f.id; pageId = f.pages[0].id;
  });
  afterAll(() => t.close());

  it("Erwähnung und Antwort landen bei den Richtigen, nicht beim Absender", async () => {
    const c = (await ctx.owner.post(`/api/files/${fileId}/comments`, { body: "@Mia bitte prüfen", pageId, x: 1, y: 2, mentions: [mia.id] })).json();
    const m = await inbox(mia.client);
    expect(m.unread).toBe(1);
    expect(m.items[0]).toMatchObject({ kind: "mention", read: false, link: `/file/${fileId}?comment=${c.id}`, file: { id: fileId }, actor: { name: "Olga Owner" }, body: "@Mia bitte prüfen" });
    expect((await inbox(ctx.owner)).items).toEqual([]);
    // Antwort von Mia: Olga (Faden) bekommt „Antwort“, Mia selbst nichts Neues
    await mia.client.post(`/api/files/${fileId}/comments`, { body: "Erledigt", threadId: c.id });
    expect((await inbox(ctx.owner)).items.map((i) => i.kind)).toEqual(["reply"]);
    expect((await inbox(mia.client)).unread).toBe(1);
  });

  it("Freigaben: angefordert und entschieden", async () => {
    const r = (await ctx.owner.post(`/api/files/${fileId}/reviews`, { title: "Startseite", reviewers: [otto.id] })).json();
    expect((await inbox(otto.client)).items[0]).toMatchObject({ kind: "review", title: "Olga Owner bittet um Freigabe: Startseite" });
    await otto.client.post(`/api/reviews/${r.id}/decision`, { decision: "approved" });
    expect((await inbox(ctx.owner)).items[0]).toMatchObject({ kind: "review", title: expect.stringContaining("freigegeben") });
  });

  it("gelesen/ungelesen: einzeln, alle, nur eigene", async () => {
    const mine = await inbox(otto.client);
    expect(mine.unread).toBe(1);
    // fremde IDs ändern nichts
    expect((await mia.client.post("/api/me/notifications/read", { ids: [mine.items[0]!.id] })).json().unread).toBe(1);
    expect((await inbox(otto.client)).unread).toBe(1);
    expect((await otto.client.post("/api/me/notifications/read", { ids: [mine.items[0]!.id] })).json()).toEqual({ unread: 0 });
    expect((await inbox(otto.client)).items[0]!.read).toBe(true);
    expect((await inbox(otto.client, "?unread=1")).items).toEqual([]);
    expect((await otto.client.post("/api/me/notifications/read", { ids: [mine.items[0]!.id], read: false })).json()).toEqual({ unread: 1 });
    expect((await ctx.owner.post("/api/me/notifications/read", { all: true })).json()).toEqual({ unread: 0 });
    expect((await new Client(t.app).get("/api/me/notifications")).statusCode).toBe(401);
    expect((await new Client(t.app).post("/api/me/notifications/read", { all: true })).statusCode).toBe(401);
    expect((await new Client(t.app).get("/api/me/events")).statusCode).toBe(401);
  });

  it("ohne Zugriff auf die Datei verschwindet der Eintrag aus Liste und Zähler", async () => {
    const before = await inbox(mia.client);
    expect(before.unread).toBe(1);
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: otto.id, role: "editor" }] });
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: null });
    const after = await inbox(mia.client);
    expect(after).toEqual({ items: [], unread: 0 });
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: mia.id, role: "editor" }, { subjectType: "user", subjectId: otto.id, role: "editor" }] });
  });

  it("Bibliotheks-Update: wer eine verwendende Datei angelegt hat und sie bearbeiten darf", async () => {
    const lib = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Kit" })).json().id;
    expect((await ctx.owner.post(`/api/files/${lib}/ui-kit`, { platform: "ios" })).statusCode).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib}/library`, {})).statusCode).toBe(200);
    const app = (await mia.client.post(`/api/projects/${ctx.projectId}/files/new`, { name: "App" })).json().id;
    expect((await mia.client.put(`/api/files/${app}/libraries/${lib}`, {})).statusCode).toBe(204);
    await mia.client.post("/api/me/notifications/read", { all: true });
    expect((await ctx.owner.post(`/api/files/${lib}/library`, { description: "Neue Farben" })).statusCode).toBe(200);
    const m = await inbox(mia.client);
    expect(m.unread).toBe(1);
    expect(m.items[0]).toMatchObject({ kind: "library", title: "Update für „Kit“ (Version 2)", link: `/file/${app}`, body: expect.stringContaining("„App“") });
    // wer veröffentlicht, bekommt nichts
    expect((await inbox(ctx.owner, "?unread=1")).items.filter((i) => i.kind === "library")).toEqual([]);
  });

  it("live: neue Benachrichtigung und Zähler per SSE", async () => {
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = t.app.server.address() as { port: number };
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/me/events`, { headers: { cookie: otto.client.cookie }, signal: ctrl.signal });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const until = async (needle: string) => {
      while (!buf.includes(needle)) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); }
      return buf;
    };
    expect(await until("event: hello")).toContain("unread");
    await ctx.owner.post(`/api/files/${fileId}/comments`, { body: "@Otto schau mal", pageId, x: 0, y: 0, mentions: [otto.id] });
    const got = await until("event: notification");
    expect(got).toContain("@Otto schau mal");
    ctrl.abort();
  });
  it("live über den Live-Strom der Datei (?bell=1, Strang AB): bell.hello, bell.notification; ohne bell=1 nichts", async () => {
    if (!t.app.server.listening) await t.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = t.app.server.address() as { port: number };
    const open = async (q: string) => {
      const ctrl = new AbortController();
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/files/${fileId}/live?clientId=abcdefgh-${q ? "bell" : "plain"}${q}`, { headers: { cookie: otto.client.cookie }, signal: ctrl.signal });
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      const s = { buf: "", ctrl };
      const until = async (needle: string) => {
        while (!s.buf.includes(needle)) { const { value, done } = await reader.read(); if (done) break; s.buf += dec.decode(value); }
        return s.buf;
      };
      return { s, until };
    };
    const withBell = await open("&bell=1");
    const plain = await open("");
    expect(await withBell.until("event: bell.hello")).toMatch(/event: bell\.hello\ndata: \{"unread":\d+\}/);
    await plain.until("event: hello");
    await ctx.owner.post(`/api/files/${fileId}/comments`, { body: "@Otto noch einmal", pageId, x: 0, y: 0, mentions: [otto.id] });
    expect(await withBell.until("event: bell.notification")).toContain("@Otto noch einmal");
    // der Kommentar selbst kommt auf beiden Verbindungen an – die ohne bell=1 sieht keine Glocken-Ereignisse
    expect(await plain.until("@Otto noch einmal")).toContain("event: comment");
    expect(plain.s.buf).not.toContain("bell.");
    withBell.s.ctrl.abort(); plain.s.ctrl.abort();
  });
});
