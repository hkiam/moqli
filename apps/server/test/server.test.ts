import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { EventHub } from "../src/events.ts";
import { unpackGlyphs } from "@moqli/model";
import { Client, mcp, member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const files = realFigFiles();

describe.skipIf(files.length === 0)("Dateien, Abfragen, MCP, Links, Kommentare", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  let frameId: string;
  let token: string;
  let anna: { client: Client; id: string };

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org");
  });
  afterAll(() => t.close());

  const upload = (c: Client, projectId: string, name: string, bytes: Uint8Array) => {
    const body = multipartBody(name, bytes);
    return t.app.inject({ method: "POST", url: `/api/projects/${projectId}/files`, headers: { cookie: c.cookie, ...body.headers }, payload: body.payload });
  };

  it("importiert eine .fig in ein Projekt", async () => {
    const file = files[0]!;
    const res = await upload(ctx.owner, ctx.projectId, file.split("/").pop()!, readFileSync(file));
    expect(res.statusCode).toBe(201);
    fileId = res.json()[0].id;
    const list = (await ctx.owner.get("/api/files")).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: fileId, projectId: ctx.projectId, project: "Allgemein", createdBy: { name: "Olga Owner" } });
  });

  it("lehnt andere Dateitypen und fremde Projekte ab", async () => {
    expect((await upload(ctx.owner, ctx.projectId, "x.png", new Uint8Array([1]))).statusCode).toBe(415);
    const priv = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Privat", defaultRole: null })).json().id;
    expect((await upload(anna.client, priv, "a.fig", new Uint8Array([1]))).statusCode).toBe(404);
  });

  it("liefert das Dokument für den Browser ohne Figma-Rohdaten", async () => {
    const res = await ctx.owner.get(`/api/files/${fileId}/document`);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-encoding"]).toBe("gzip");
    const doc = JSON.parse(gunzipSync(res.rawPayload).toString("utf8"));
    const sample = Object.values(doc.nodes as Record<string, any>).find((n) => n.ext);
    expect(Object.keys(sample.ext.figma)).toEqual(["overrideKey"]);
    // ohne ?packed=1 das bisherige Format, mit gepackten Glyphen (gleicher Inhalt nach dem Entpacken)
    expect(doc.glyphRuns).toBeUndefined();
    const packedText = gunzipSync((await ctx.owner.get(`/api/files/${fileId}/document?packed=1`)).rawPayload).toString("utf8");
    expect(packedText.startsWith('{"glyphRuns":')).toBe(true);
    expect(unpackGlyphs(JSON.parse(packedText))).toEqual(doc);
    expect((await ctx.owner.get(`/api/files/${fileId}/thumbnail.png`)).headers["content-type"]).toBe("image/png");
    expect((await new Client(t.app).get(`/api/files/${fileId}/document`)).statusCode).toBe(401);
  });

  it("REST-Abfragen: Struktur, Knoten, Code, Bild", async () => {
    const outline = (await ctx.owner.post("/api/q/get_file_outline", { fileId, depth: 1 })).json();
    const frame = outline.pages.flatMap((p: any) => p.children).find((c: any) => c.type === "frame" || c.type === "component");
    frameId = frame.id;
    const node = (await ctx.owner.post("/api/q/get_node", { fileId, nodeId: frameId, depth: 1 })).json();
    expect(node.css).toBeTypeOf("object");
    const code = await ctx.owner.post("/api/q/generate_code", { fileId, nodeId: frameId });
    expect(code.body).toMatch(/export function \w+\(\)/);
    const png = await ctx.owner.post("/api/q/get_screenshot", { fileId, nodeId: frameId, scale: 0.5 });
    expect(png.headers["content-type"]).toBe("image/png");
    expect((await ctx.owner.post("/api/q/get_node", { fileId })).statusCode).toBe(400);
    const contrast = (await ctx.owner.post("/api/q/check_contrast", { fileId, nodeId: frameId })).json();
    expect(contrast.checked).toBe(contrast.results.length);
    for (const r of contrast.results) expect(r.ratio).toBeGreaterThanOrEqual(1);
    const check = (await ctx.owner.post("/api/q/check_accessibility", { fileId, nodeId: frameId })).json();
    expect(check.summary).toMatchObject({ errors: expect.any(Number), focusStops: check.focusOrder.length });
    const strings = (await ctx.owner.post("/api/q/extract_strings", { fileId, nodeId: frameId })).json();
    expect(Array.isArray(strings)).toBe(true);
    expect((await ctx.owner.post("/api/q/check_text_expansion", { fileId, nodeId: frameId, factor: 0.35 })).statusCode).toBe(200);
    const lint = (await ctx.owner.post("/api/q/lint_file", { fileId, rules: { "default-name": "off" } })).json();
    expect(lint.summary).toMatchObject({ errors: expect.any(Number) });
    expect(lint.issues.some((i: { rule: string }) => i.rule === "default-name")).toBe(false);
  });

  it("Rollen wirken auf Abfragen: viewer darf ansehen, aber keinen Code erzeugen", async () => {
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: "viewer" });
    expect((await anna.client.post("/api/q/get_node", { fileId, nodeId: frameId, depth: 0 })).statusCode).toBe(200);
    expect((await anna.client.post("/api/q/generate_code", { fileId, nodeId: frameId })).statusCode).toBe(403);
    expect((await anna.client.del(`/api/files/${fileId}`)).statusCode).toBe(403);
    expect((await anna.client.get(`/api/files/${fileId}`)).json().role).toBe("viewer");
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: "editor" });
  });

  it("MCP mit Zugriffstoken: listet Tools und ruft sie auf", async () => {
    token = (await ctx.owner.post("/api/me/tokens", { name: "Test" })).json().token;
    const tools = (await mcp(t.app, token, "tools/list", {})).json();
    expect(tools.result.tools.map((x: any) => x.name)).toEqual(expect.arrayContaining(["list_files", "get_file_outline", "get_node", "get_screenshot", "get_variables", "generate_code", "search_nodes"]));
    const listed = (await mcp(t.app, token, "tools/call", { name: "list_files", arguments: {} })).json();
    expect(JSON.parse(listed.result.content[0].text)[0]).toMatchObject({ id: fileId, project: "Allgemein" });
    const shot = (await mcp(t.app, token, "tools/call", { name: "get_screenshot", arguments: { fileId, nodeId: frameId, scale: 0.25 } })).json();
    expect(shot.result.content[0].type).toBe("image");
    const missing = (await mcp(t.app, token, "tools/call", { name: "get_node", arguments: { fileId, nodeId: "999:999" } })).json();
    expect(missing.result.isError).toBe(true);
  });

  it("MCP sieht nur Dateien mit Zugriff", async () => {
    const priv = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Nur Owner", defaultRole: null })).json().id;
    await ctx.owner.patch(`/api/files/${fileId}`, { projectId: priv });
    const annaToken = (await anna.client.post("/api/me/tokens", { name: "Anna" })).json().token;
    const listed = (await mcp(t.app, annaToken, "tools/call", { name: "list_files", arguments: {} })).json();
    expect(JSON.parse(listed.result.content[0].text)).toEqual([]);
    const denied = (await mcp(t.app, annaToken, "tools/call", { name: "get_file_outline", arguments: { fileId } })).json();
    expect(denied.result.isError).toBe(true);
    await ctx.owner.patch(`/api/files/${fileId}`, { projectId: ctx.projectId });
  });

  it("Freigabelink: Ansehen ohne Konto, widerrufbar", async () => {
    const link = await ctx.owner.post(`/api/files/${fileId}/links`, { role: "viewer" });
    expect(link.statusCode).toBe(201);
    const shareToken = (link.json().url as string).split("/s/")[1]!;
    const guest = new Client(t.app);
    expect((await guest.get(`/api/files/${fileId}`)).statusCode).toBe(401);
    expect((await guest.post(`/api/share/${shareToken}`)).json()).toMatchObject({ fileId, role: "viewer" });
    const meta = (await guest.get(`/api/files/${fileId}`)).json();
    expect(meta).toMatchObject({ role: "viewer", project: null });
    expect((await guest.get(`/api/files/${fileId}/document`)).statusCode).toBe(200);
    expect((await guest.get("/api/files")).statusCode).toBe(401);
    expect((await guest.post(`/api/files/${fileId}/comments`, { body: "x", pageId: "0:1", x: 0, y: 0 })).statusCode).toBe(403);
    // Organisation schaltet Links ab → Link wirkt nicht mehr
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}`, { allowPublicLinks: false });
    expect((await guest.get(`/api/files/${fileId}/document`)).statusCode).toBe(401);
    await ctx.owner.patch(`/api/orgs/${ctx.orgId}`, { allowPublicLinks: true });
    await ctx.owner.del(`/api/links/${link.json().id}`);
    expect((await guest.get(`/api/files/${fileId}/document`)).statusCode).toBe(401);
  });

  it("Freigabelink mit Passwort: erst nach dem richtigen Passwort, Cookie ohne Nachweis wirkt nicht", async () => {
    const link = await ctx.owner.post(`/api/files/${fileId}/links`, { role: "viewer", password: "geheim123" });
    expect(link.statusCode).toBe(201);
    expect((await ctx.owner.get(`/api/files/${fileId}/links`)).json().find((l: any) => l.id === link.json().id)).toMatchObject({ protected: true });
    const shareToken = (link.json().url as string).split("/s/")[1]!;
    const guest = new Client(t.app);
    expect((await guest.post(`/api/share/${shareToken}`)).statusCode).toBe(401);
    const wrong = await guest.post(`/api/share/${shareToken}`, { password: "falsch" });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error ?? wrong.json().message).toMatch(/stimmt nicht/);
    expect((await guest.get(`/api/files/${fileId}/document`)).statusCode).toBe(401);
    // nur das Token als Cookie (ohne Passwort-Nachweis) reicht nicht
    const forged = await t.app.inject({ method: "GET", url: `/api/files/${fileId}/document`, cookies: { moqli_share: shareToken } });
    expect(forged.statusCode).toBe(401);
    expect((await guest.post(`/api/share/${shareToken}`, { password: "geheim123" })).json()).toMatchObject({ fileId, role: "viewer" });
    expect((await guest.get(`/api/files/${fileId}/document`)).statusCode).toBe(200);
    await ctx.owner.del(`/api/links/${link.json().id}`);
  });

  it("Einbettung: nur Freigabelinks und Dateien mit ?embed=1 dürfen in iframes", async () => {
    const framed = await t.app.inject({ method: "GET", url: "/s/abc?embed=1" });
    expect(framed.headers["x-frame-options"]).toBeUndefined();
    expect(framed.headers["content-security-policy"]).toBe("frame-ancestors *");
    const normal = await t.app.inject({ method: "GET", url: "/s/abc" });
    expect(normal.headers["x-frame-options"]).toBe("DENY");
    const api = await t.app.inject({ method: "GET", url: "/api/me?embed=1" });
    expect(api.headers["x-frame-options"]).toBe("DENY");
  });

  it("Kommentare: Faden, Antwort, Erwähnung, Erledigt", async () => {
    const people = (await ctx.owner.get(`/api/files/${fileId}/people`)).json();
    expect(people.map((p: any) => p.email).sort()).toEqual(["anna@example.org", "owner@example.org"]);
    const root = await ctx.owner.post(`/api/files/${fileId}/comments`, { body: "Abstand prüfen @anna", pageId: "0:1", x: 10, y: 20, nodeAddress: frameId, mentions: [anna.id] });
    expect(root.statusCode).toBe(201);
    const rootId = root.json().id;
    // Ohne Versatz rechnet der Server ihn aus der Position und dem Rahmen der Ebene (Pin wandert mit dem Frame)
    expect(typeof root.json().offsetX).toBe("number");
    expect(typeof root.json().offsetY).toBe("number");
    const anchored = await ctx.owner.post(`/api/files/${fileId}/comments`, { body: "verankert", pageId: "0:1", x: 10, y: 20, nodeAddress: frameId, offsetX: 4, offsetY: 6 });
    expect(anchored.json()).toMatchObject({ x: 10, y: 20, offsetX: 4, offsetY: 6 });
    expect((await ctx.owner.post(`/api/files/${fileId}/comments`, { body: "halb", pageId: "0:1", x: 1, y: 2, nodeAddress: frameId, offsetX: 4 })).statusCode).toBe(400);
    expect((await ctx.owner.del(`/api/comments/${anchored.json().id}`)).statusCode).toBe(204);
    expect((await ctx.owner.post(`/api/files/${fileId}/comments`, { body: "ohne Position" })).statusCode).toBe(400);
    const reply = await anna.client.post(`/api/files/${fileId}/comments`, { body: "Erledigt", threadId: rootId });
    expect(reply.statusCode).toBe(201);
    expect((await anna.client.get("/api/me/mentions")).json()[0]).toMatchObject({ fileId, threadId: rootId, author: "Olga Owner" });
    // Fremden Text ändern geht nicht, Erledigen schon
    expect((await anna.client.patch(`/api/comments/${rootId}`, { body: "geändert" })).statusCode).toBe(403);
    expect((await anna.client.patch(`/api/comments/${rootId}`, { resolved: true })).json().resolved).toBe(true);
    const all = (await ctx.owner.get(`/api/files/${fileId}/comments`)).json();
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ threadId: rootId, author: { name: "anna" } });
    // Löschen des Fadens entfernt die Antworten
    expect((await ctx.owner.del(`/api/comments/${rootId}`)).statusCode).toBe(204);
    expect((await ctx.owner.get(`/api/files/${fileId}/comments`)).json()).toEqual([]);
  });

  it("Datei löschen", async () => {
    expect((await ctx.owner.del(`/api/files/${fileId}`)).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/files/${fileId}`)).statusCode).toBe(404);
  });
});

describe("Live-Ereignisse", () => {
  class FakeRes extends EventEmitter {
    chunks: string[] = [];
    ended = false;
    writeHead() { return this; }
    write(c: string) { this.chunks.push(c); return true; }
    end() { this.ended = true; this.emit("close"); }
    events(name: string) {
      return this.chunks.filter((c) => c.startsWith(`event: ${name}\n`)).map((c) => JSON.parse(c.split("data: ")[1]!));
    }
  }

  it("verteilt Präsenz und Ereignisse an alle Verbindungen einer Datei", () => {
    const hub = new EventHub();
    const a = new FakeRes(), b = new FakeRes(), other = new FakeRes();
    hub.connect("f1", "client-aaaa", { id: "u1", name: "Anna" }, a as unknown as ServerResponse);
    hub.connect("f1", "client-bbbb", { id: "u2", name: "Bob" }, b as unknown as ServerResponse);
    hub.connect("f2", "client-cccc", null, other as unknown as ServerResponse);
    expect(a.events("presence").at(-1).map((p: any) => p.user.name)).toEqual(["Anna", "Bob"]);

    // Nur die eigene Verbindung lässt sich ändern
    expect(hub.updatePresence("f1", "client-aaaa", { pageId: "0:1" }, "u2")).toBe(false);
    expect(hub.updatePresence("f1", "client-aaaa", { pageId: "0:1" }, "u1")).toBe(true);
    expect(b.events("presence").at(-1)[0].pageId).toBe("0:1");

    // Live-Cursor gehen nur an die anderen Verbindungen derselben Datei
    expect(hub.cursor("f1", "client-aaaa", "u2", { pageId: "0:1", x: 1, y: 2 })).toBe(false);
    expect(hub.cursor("f1", "client-aaaa", "u1", { pageId: "0:1", x: 1, y: 2 })).toBe(true);
    expect(b.events("cursor")).toEqual([{ clientId: "client-aaaa", pageId: "0:1", x: 1, y: 2 }]);
    expect(a.events("cursor")).toEqual([]);
    expect(other.events("cursor")).toEqual([]);
    // Cursor-Chat geht mit der Position mit
    hub.cursor("f1", "client-aaaa", "u1", { pageId: "0:1", x: 3, y: 4, chat: "Hier fehlt Abstand" });
    expect(b.events("cursor").at(-1)).toEqual({ clientId: "client-aaaa", pageId: "0:1", x: 3, y: 4, chat: "Hier fehlt Abstand" });

    // Ansicht nur an Folgende; ein neues Spotlight löst das alte ab
    const c = new FakeRes();
    hub.connect("f1", "client-dddd", { id: "u3", name: "Cem" }, c as unknown as ServerResponse);
    const rect = { pageId: "0:1", x: 0, y: 0, w: 800, h: 600 };
    expect(hub.view("f1", "client-aaaa", "u1", rect)).toBe(true);
    expect(b.events("view")).toEqual([]);
    hub.updatePresence("f1", "client-bbbb", { following: "client-aaaa" }, "u2");
    expect(hub.view("f1", "client-aaaa", "u2", rect)).toBe(false);
    hub.view("f1", "client-aaaa", "u1", rect);
    expect(b.events("view")).toEqual([{ clientId: "client-aaaa", ...rect }]);
    expect(c.events("view")).toEqual([]);
    // Wechsel in eine andere Datei: nur an Folgende, nur von der eigenen Verbindung
    const to = { fileId: "f9", nodeId: "1:2", next: "client-next" };
    expect(hub.handoff("f1", "client-aaaa", "u2", to)).toBe(false);
    expect(hub.handoff("f1", "client-aaaa", "u1", to)).toBe(true);
    expect(b.events("handoff")).toEqual([{ clientId: "client-aaaa", ...to }]);
    expect(c.events("handoff")).toEqual([]);
    expect(other.events("handoff")).toEqual([]);
    hub.updatePresence("f1", "client-dddd", { following: "client-dddd" }, "u3");
    expect(hub.presence("f1").find((p) => p.clientId === "client-dddd")?.following).toBeUndefined();
    hub.updatePresence("f1", "client-aaaa", { pageId: "0:1", spotlight: true }, "u1");
    hub.updatePresence("f1", "client-dddd", { spotlight: true }, "u3");
    expect(hub.presence("f1").filter((p) => p.spotlight).map((p) => p.clientId)).toEqual(["client-dddd"]);
    c.end();

    hub.emit("f1", "comment", { type: "created" });
    expect(b.events("comment")).toEqual([{ type: "created" }]);
    expect(other.events("comment")).toEqual([]);

    b.end();
    expect(a.events("presence").at(-1).map((p: any) => p.user.name)).toEqual(["Anna"]);
    hub.close();
    expect(a.ended && other.ended).toBe(true);
  });
});
