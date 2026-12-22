import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importFig } from "@moqli/io-figma";
import type { MoqliDocument } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { computeDigest, diffDigests, nodeChanged } from "../src/changes.ts";
import { sign } from "../src/webhooks.ts";
import { teamsMessage } from "../src/integrations/builtin/teams.ts";
import { mcp, member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();

describe.skipIf(figs.length === 0)("Änderungsdiff", () => {
  let doc: MoqliDocument;
  beforeAll(() => { doc = importFig(new Uint8Array(readFileSync(figs[0]!))).document; });

  const clone = () => structuredClone(doc);
  const childOf = (d: MoqliDocument, id: string) => Object.values(d.nodes).find((n) => n.parentId === id);
  /** Oberster Frame mit Enkeln (Frame → Kind → Enkel) */
  const firstTop = (d: MoqliDocument) => Object.values(d.nodes).find((n) => {
    if (n.type !== "frame" || d.nodes[n.parentId ?? ""]?.type !== "page") return false;
    const c = childOf(d, n.id);
    return !!c && !!childOf(d, c.id);
  })!;

  it("gleiches Dokument → keine Änderungen", () => {
    const a = computeDigest(doc);
    const c = diffDigests(a, computeDigest(clone()), 1, 2);
    expect(c.summary).toEqual({ frames: 0, components: 0, variables: 0, prototype: 0, nodesAdded: 0, nodesRemoved: 0, nodesChanged: 0 });
  });

  it("ordnet Änderungen dem obersten Frame und dem Aspekt zu", () => {
    const b = clone();
    const top = firstTop(b);
    const child = childOf(b, top.id)!;
    child.opacity = 0.42;
    child.size = { x: child.size.x + 10, y: child.size.y };
    delete b.nodes[childOf(b, child.id)?.id ?? "x"];
    const a = computeDigest(doc), bd = computeDigest(b);
    const c = diffDigests(a, bd, 1, 2);
    const f = c.frames.find((x) => x.id === top.id)!;
    expect(f.status).toBe("changed");
    expect(f.aspects).toEqual(expect.arrayContaining(["style", "geometry"]));
    expect(f.nodes.find((n) => n.id === child.id)?.aspects).toEqual(expect.arrayContaining(["style", "geometry"]));
    expect(nodeChanged(a, bd, top.id)).toBe(true);
    const other = Object.values(doc.nodes).find((n) => n.type === "frame" && n.id !== top.id && computeDigest(doc).nodes[n.id]?.top === n.id);
    if (other) expect(nodeChanged(a, bd, other.id)).toBe(false);
  });

  it("erkennt geänderte Komponenten und indirekt betroffene Frames", () => {
    const b = clone();
    const inst = Object.values(b.nodes).find((n) => n.type === "instance" && n.component && b.nodes[n.component.componentId]);
    if (!inst) return;
    const comp = b.nodes[inst.component!.componentId]!;
    comp.fills = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }];
    const a = computeDigest(doc), bd = computeDigest(b);
    const c = diffDigests(a, bd, 1, 2);
    const ch = c.components.find((x) => x.id === comp.id)!;
    expect(ch.aspects).toContain("style");
    const instTop = bd.nodes[inst.id]!.top!;
    expect(ch.usedInFrames).toContain(instTop);
    expect(nodeChanged(a, bd, instTop)).toBe(true);
  });

  it("erkennt Variablenänderungen", () => {
    const b = clone();
    const v = Object.values(b.variables)[0];
    if (!v) return;
    v.name = `${v.name} neu`;
    expect(diffDigests(computeDigest(doc), computeDigest(b), 1, 2).variables).toEqual([{ id: v.id, name: v.name, status: "changed" }]);
  });
});

describe.skipIf(figs.length < 2)("Roundtrip über REST, MCP und Webhooks", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const received: { headers: IncomingMessage["headers"]; body: string }[] = [];
  const hook = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c)).on("end", () => { received.push({ headers: req.headers, body }); res.end("ok"); });
  });

  beforeAll(async () => {
    // Der Test-Empfänger läuft lokal – Loopback ausdrücklich erlauben
    t = await testApp({ webhookAllowPrivate: ["127.0.0.1"], smtpUrl: "json:" });
    ctx = await setup(t.app);
    await new Promise<void>((r) => hook.listen(0, "127.0.0.1", r));
  });
  afterAll(async () => { hook.close(); await t.close(); });

  const upload = (url: string, name: string, bytes: Uint8Array, cookie = ctx.owner.cookie) => {
    const body = multipartBody(name, bytes);
    return t.app.inject({ method: "POST", url, headers: { cookie, ...body.headers }, payload: body.payload });
  };
  const tool = async (token: string, name: string, args: Record<string, unknown>) => {
    const r = await mcp(t.app, token, "tools/call", { name, arguments: args });
    const res = r.json().result;
    return { error: res.isError ? res.content[0].text as string : undefined, data: res.isError ? undefined : JSON.parse(res.content[0].text) };
  };

  it("Agent arbeitet ab, Design ändert sich, Agent sieht die Nacharbeit", async () => {
    // Webhook für das Projekt
    const port = (hook.address() as AddressInfo).port;
    const wh = await ctx.owner.post(`/api/projects/${ctx.projectId}/webhooks`, { url: `http://127.0.0.1:${port}/moqli` });
    expect(wh.statusCode).toBe(201);
    const secret = wh.json().secret as string;

    // Design v1
    const v1 = await upload(`/api/projects/${ctx.projectId}/files`, "App.fig", readFileSync(figs[0]!));
    const fileId = v1.json()[0].id as string;
    const outline = (await ctx.owner.post("/api/q/get_file_outline", { fileId, depth: 1 })).json();
    const frameId = (outline.pages ?? outline)[0]?.children?.find((c: { type: string }) => c.type === "frame")?.id
      ?? (await ctx.owner.post("/api/q/search_nodes", { fileId, query: "", type: "frame", limit: 1 })).json()[0].id;

    // Entwicklerin mit Rolle Entwickeln und Token (read+write) für ihren Agenten
    const dev = await member(t.app, ctx.owner, ctx.orgId, "dev@example.org");
    await ctx.owner.patch(`/api/projects/${ctx.projectId}`, { defaultRole: "developer" });
    const readOnly = (await dev.client.post("/api/me/tokens", { name: "nur lesen", scopes: ["read"] })).json().token as string;
    const token = (await dev.client.post("/api/me/tokens", { name: "agent", scopes: ["read", "write"] })).json().token as string;

    // Designer markiert „bereit“ (Owner hat alle Rechte)
    expect((await ctx.owner.put(`/api/files/${fileId}/dev/${encodeURIComponent(frameId)}`, { status: "ready" })).statusCode).toBe(200);

    // Agent: Was ist zu tun?
    const todo = await tool(token, "list_dev_items", { status: "ready" });
    expect(todo.data.map((i: { nodeId: string }) => i.nodeId)).toEqual([frameId]);

    // Nur-Lese-Token darf nicht schreiben
    expect((await tool(readOnly, "set_dev_status", { fileId, nodeId: frameId, status: "done" })).error).toMatch(/nur zum Lesen/);

    // Agent setzt um, verknüpft Code und meldet zurück
    expect((await tool(token, "link_code", { fileId, nodeId: frameId, path: "src/screens/Home.tsx", component: "HomeScreen", repo: "github.com/firma/app" })).error).toBeUndefined();
    // Barrierefreiheit: Annotation fließt in get_node und generate_code
    expect((await tool(readOnly, "set_a11y", { fileId, nodeId: frameId, role: "main" })).error).toMatch(/nur zum Lesen/);
    const ann = await tool(token, "set_a11y", { fileId, nodeId: frameId, role: "main", label: "Start \"Übersicht\"", note: "Esc schließt Menüs" });
    expect(ann.data).toMatchObject({ address: frameId, role: "main", updatedVia: "token" });
    expect((await tool(token, "get_node", { fileId, nodeId: frameId, depth: 0 })).data.a11y).toMatchObject({ role: "main" });
    const code = await ctx.owner.post("/api/q/generate_code", { fileId, nodeId: frameId });
    expect(code.body).toMatch(/<main className="[^"]*" aria-label="Start &quot;Übersicht&quot;"/);
    expect(code.body).toContain("   * A11y: Esc schließt Menüs");
    expect((await ctx.owner.get(`/api/files/${fileId}/a11y`)).json()).toHaveLength(1);
    expect((await ctx.owner.put(`/api/files/${fileId}/a11y`, { address: "999:999", annotation: { role: "button" } })).statusCode).toBe(404);
    expect((await ctx.owner.put(`/api/files/${fileId}/a11y`, { address: frameId, annotation: { role: "quatsch" } })).statusCode).toBe(400);

    // Annotationen und Maße: Notiz mit angehefteten Werten, Maß zwischen zwei Ebenen
    const child = ((outline.pages ?? outline)[0].children as { id: string }[]).find((n) => n.id !== frameId)!.id;
    expect((await tool(readOnly, "add_annotation", { fileId, nodeId: frameId, text: "x" })).error).toMatch(/nur zum Lesen/);
    expect((await ctx.owner.post(`/api/files/${fileId}/annotations`, { address: frameId })).statusCode).toBe(400);
    expect((await ctx.owner.post(`/api/files/${fileId}/annotations`, { address: frameId, measureTo: frameId })).statusCode).toBe(400);
    expect((await ctx.owner.post(`/api/files/${fileId}/annotations`, { address: "999:999", text: "x" })).statusCode).toBe(404);
    const note = await ctx.owner.post(`/api/files/${fileId}/annotations`, { address: frameId, text: "Kopf bleibt */ stehen", properties: ["width", "fill"] });
    expect(note.statusCode).toBe(201);
    expect(note.json()).toMatchObject({ kind: "note", address: frameId, missing: false });
    expect(Object.keys(note.json().properties)).toEqual(["width", "fill"]);
    expect(Number(note.json().properties.width)).toBeGreaterThan(0);
    const m = await tool(token, "add_annotation", { fileId, nodeId: child, measureTo: frameId });
    expect(m.data).toMatchObject({ kind: "measure", measureTo: { address: frameId } });
    expect(Array.isArray(m.data.values)).toBe(true);
    expect((await tool(token, "list_annotations", { fileId })).data).toHaveLength(2);
    expect((await tool(token, "list_annotations", { fileId, nodeId: frameId })).data).toHaveLength(2); // Maß zählt bei beiden Ebenen
    expect((await tool(token, "get_node", { fileId, nodeId: frameId, depth: 0 })).data.annotations).toHaveLength(2);
    const comps = (await tool(token, "list_components", { fileId, limit: 5 })).data as { id: string; name: string; size: string }[];
    expect(Array.isArray(comps)).toBe(true);
    expect(comps.length).toBeLessThanOrEqual(5);
    for (const c of comps) expect(c).toMatchObject({ id: expect.any(String), name: expect.any(String), size: expect.stringMatching(/^\d+x\d+$/) });
    // Hinweis an der obersten Ebene: Blockkommentar über dem return (gültiges TSX)
    const gen = (await ctx.owner.post("/api/q/generate_code", { fileId, nodeId: frameId })).body;
    expect(gen).toMatch(/\{\n  \/\*\n   \* Hinweis: Kopf bleibt \* \/ stehen\n[^]*?   \*\/\n  return \(/);
    expect(gen).not.toContain("{/* Hinweis");
    expect((await ctx.owner.patch(`/api/annotations/${note.json().id}`, { text: "neu", properties: ["height"] })).json()).toMatchObject({ text: "neu", properties: { height: expect.any(String) } });
    expect((await tool(token, "delete_annotation", { fileId: "00000000-0000-0000-0000-000000000000", id: m.data.id })).error).toBeTruthy();
    expect((await tool(token, "delete_annotation", { fileId, id: m.data.id })).data).toEqual({ deleted: true });
    expect((await ctx.owner.del(`/api/annotations/${note.json().id}`)).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/files/${fileId}/annotations`)).json()).toHaveLength(0);

    const done = await tool(token, "set_dev_status", { fileId, nodeId: frameId, status: "done", note: "PR #12" });
    expect(done.data.status).toBe("done");
    expect(done.data.changedSince).toBe(false);
    const comment = await tool(token, "add_comment", { fileId, nodeId: frameId, body: "Umgesetzt in PR #12" });
    expect(comment.data.via).toBe("agent");
    expect(comment.data.pageId).toBeTruthy();
    expect(comment.data).toMatchObject({ offsetX: 0, offsetY: 0 });

    // Freigabe: Designer fordert an, Entwicklerin prüft
    expect((await dev.client.post(`/api/files/${fileId}/reviews`, { title: "x", reviewers: [dev.id] })).statusCode).toBe(403);
    const req = await ctx.owner.post(`/api/files/${fileId}/reviews`, { nodeId: frameId, title: "Startseite freigeben", reviewers: [dev.id], dueAt: "2030-01-01T12:00:00Z" });
    expect(req.statusCode).toBe(201);
    const reviewId = req.json().id as string;
    expect(req.json()).toMatchObject({ status: "open", outdated: false, reviewers: [{ id: dev.id, decision: null }] });
    expect((await dev.client.get("/api/me/reviews")).json().map((r: { id: string }) => r.id)).toEqual([reviewId]);
    expect((await ctx.owner.post(`/api/reviews/${reviewId}/decision`, { decision: "approved" })).statusCode).toBe(403);
    const ok = await dev.client.post(`/api/reviews/${reviewId}/decision`, { decision: "approved", comment: "passt" });
    expect(ok.json()).toMatchObject({ status: "approved", reviewers: [{ decision: "approved", comment: "passt" }] });
    expect((await tool(token, "list_reviews", { fileId, status: "approved" })).data.map((r: { id: string }) => r.id)).toEqual([reviewId]);
    expect((await dev.client.get("/api/me/reviews")).json()).toEqual([]);

    // E-Mails: Anfrage an die Prüferin, Entscheidung an den Anfragenden
    await t.services.mailer.idle();
    const mails = t.services.mailer.sent;
    expect(mails.find((m) => m.to === "dev@example.org")?.subject).toBe("Freigabe angefordert: Startseite freigeben");
    expect(mails.some((m) => m.subject.startsWith("Freigegeben:") && m.text.includes("„passt“"))).toBe(true);

    // Reaktionen auf den Agenten-Kommentar; Abschalten der E-Mails wirkt
    const r1 = await ctx.owner.post(`/api/comments/${comment.data.id}/reactions`, { emoji: "👍" });
    expect(r1.json().reactions).toMatchObject([{ emoji: "👍", users: [{ name: expect.any(String) }] }]);
    expect((await ctx.owner.post(`/api/comments/${comment.data.id}/reactions`, { emoji: "👍" })).json().reactions).toEqual([]);
    expect((await ctx.owner.post(`/api/comments/${comment.data.id}/reactions`, { emoji: "💩" })).statusCode).toBe(400);
    expect((await dev.client.patch("/api/me", { notifyEmail: false })).statusCode).toBe(200);
    expect((await dev.client.get("/api/me")).json()).toMatchObject({ notifyEmail: false, mailEnabled: true });
    const before = mails.length;
    await ctx.owner.post(`/api/files/${fileId}/reviews`, { title: "Noch eine", reviewers: [dev.id] });
    await t.services.mailer.idle();
    expect(mails.length).toBe(before);

    // Neue Design-Version (anderes Dokument → der Frame ist weg oder geändert)
    const v2 = await upload(`/api/files/${fileId}/versions`, "App.fig", readFileSync(figs[1]!));
    expect(v2.statusCode).toBe(201);
    expect(v2.json().file.version).toBe(2);
    expect(v2.json().changes.summary.nodesRemoved + v2.json().changes.summary.nodesChanged).toBeGreaterThan(0);

    const versions = await tool(token, "list_versions", { fileId });
    expect(versions.data.map((v: { number: number }) => v.number)).toEqual([2, 1]);
    const changes = await tool(token, "get_changes", { fileId });
    expect(changes.data.from).toBe(1);
    expect(changes.data.to).toBe(2);

    expect((await tool(token, "list_reviews", { fileId })).data[0].outdated).toBe(true);
    const again = await tool(token, "list_dev_items", { status: "changed" });
    expect(again.data).toHaveLength(1);
    expect(again.data[0].code.component).toBe("HomeScreen");

    // Webhooks: Status, Code-Link, Kommentar, Version – alle signiert
    await t.services.webhooks.idle();
    const events = received.map((r) => r.headers["x-moqli-event"]);
    expect(events).toEqual(expect.arrayContaining(["dev_status.changed", "code.linked", "comment.created", "version.created", "review.requested", "review.decided"]));
    for (const r of received) expect(r.headers["x-moqli-signature"]).toBe(sign(secret, r.body));
    const ver = JSON.parse(received.find((r) => r.headers["x-moqli-event"] === "version.created")!.body);
    expect(ver.file.version).toBe(2);
    expect(ver.data.via).toBe("session");

    const hooks = (await ctx.owner.get(`/api/projects/${ctx.projectId}/webhooks`)).json();
    expect(hooks[0].lastStatus).toBe(200);
    expect(hooks[0].secret).toBeUndefined();
  }, 60_000);

  it("Teams-Format: Adaptive Card mit Fakten und Link", () => {
    const m = teamsMessage({ id: "1", event: "review.decided", at: "", project: { id: "p", name: "App" }, file: { id: "f", name: "Login", version: 2, url: "https://moqli.example/file/f" },
      data: { review: { title: "Login freigeben", status: "approved" }, comment: "passt", by: { name: "Anna" }, via: "session" } });
    const card = m.attachments[0]!.content;
    expect(card.body[0]).toMatchObject({ text: "Freigabe entschieden · Login" });
    expect(card.body[2]!.text).toBe("„Login freigeben“ ist freigegeben (Anna).");
    expect(card.actions?.[0]).toMatchObject({ type: "Action.OpenUrl", url: "https://moqli.example/file/f" });
  });

  it("Webhooks: interne Netze nur mit Freigabe (SSRF-Schutz)", async () => {
    const tries = ["http://169.254.169.254/latest/meta-data/", "http://10.1.2.3/x", "http://[::1]:8080/x", "http://localhost:9/x", "http://192.168.0.10/x", "ftp://example.org/x"];
    for (const url of tries) {
      const r = await ctx.owner.post(`/api/projects/${ctx.projectId}/webhooks`, { url });
      expect(r.statusCode, url).toBe(400);
    }
    // Erlaubtes Loopback-Ziel (127.0.0.1) geht
    expect((await ctx.owner.post(`/api/projects/${ctx.projectId}/webhooks`, { url: "http://127.0.0.1:9/ok" })).statusCode).toBe(201);
    const { checkWebhookTarget } = await import("../src/webhooks.ts");
    await expect(checkWebhookTarget("http://127.0.0.1/x")).rejects.toThrow(/internen Netz/);
    await expect(checkWebhookTarget("http://[::ffff:10.0.0.1]/x")).rejects.toThrow(/internen Netz/);
    await expect(checkWebhookTarget("http://10.20.3.4/x", ["10.20.0.0/16"])).resolves.toBeUndefined();
    await expect(checkWebhookTarget("http://8.8.8.8/x")).resolves.toBeUndefined();
  });

  it("Rechte: Ansehen darf nicht markieren, Webhooks nur mit Verwalten", async () => {
    const viewer = await member(t.app, ctx.owner, ctx.orgId, "view@example.org", "guest");
    expect((await viewer.client.get(`/api/projects/${ctx.projectId}/webhooks`)).statusCode).toBe(404);
    const files = (await ctx.owner.get("/api/files")).json();
    const tok = (await viewer.client.post("/api/me/tokens", { name: "x", scopes: ["read", "write"] })).json().token;
    const r = await mcp(t.app, tok, "tools/call", { name: "set_dev_status", arguments: { fileId: files[0].id, nodeId: "0:1", status: "ready" } });
    expect(r.json().result.isError).toBe(true);
  });
});
