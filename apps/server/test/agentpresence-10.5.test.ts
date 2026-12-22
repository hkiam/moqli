import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ServerResponse } from "node:http";
import { fromYDoc } from "@moqli/model";
import { buildSketchFixture } from "../../../packages/io-formats/test/sketch-fixture.ts";
import { EventHub } from "../src/events.ts";
import { agentIdentity, agentTarget } from "../src/agentpresence.ts";
import { mcp, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

/** Antwort-Attrappe für SSE: sammelt die geschriebenen Ereignisse */
function fakeRes() {
  const out: string[] = [];
  const res = { writeHead() { return res; }, write(s: string) { out.push(s); return true; }, end() {}, on() { return res; } } as unknown as ServerResponse;
  return { res, events: (name: string) => out.filter((s) => s.startsWith(`event: ${name}\n`)).map((s) => JSON.parse(s.split("\ndata: ")[1]!)) };
}

describe("Agenten-Präsenz im EventHub", () => {
  it("meldet Agenten an alle, behält die Lage bei Statuswechsel und lässt sie ablaufen", () => {
    vi.useFakeTimers();
    const hub = new EventHub();
    try {
      const a = fakeRes();
      hub.connect("f1", "client-aaaa", { id: "u1", name: "Ina" }, a.res);
      hub.agentActivity("f1", { id: "agent:u9", name: "Claude", status: "baut Screen Anmelden", pageId: "p1", nodeId: "1:2", rect: { x: 10, y: 20, w: 300, h: 600 } }, 30_000);
      expect(a.events("agents").at(-1)).toMatchObject([{ id: "agent:u9", name: "Claude", status: "baut Screen Anmelden", pageId: "p1", rect: { x: 10, y: 20 } }]);
      // neuer Status ohne Lage: Cursor bleibt am Rahmen
      hub.agentActivity("f1", { id: "agent:u9", name: "Claude", status: "prüft Kontraste" });
      expect(hub.agents("f1")[0]).toMatchObject({ status: "prüft Kontraste", nodeId: "1:2", pageId: "p1" });
      // wer später kommt, sieht den Agenten sofort
      const b = fakeRes();
      hub.connect("f1", "client-bbbb", null, b.res);
      expect(b.events("agents")[0]).toHaveLength(1);
      // Ablauf (Standard 60 s nach der letzten Meldung)
      vi.advanceTimersByTime(59_000);
      expect(hub.agents("f1")).toHaveLength(1);
      vi.advanceTimersByTime(2_000);
      expect(hub.agents("f1")).toHaveLength(0);
      expect(a.events("agents").at(-1)).toEqual([]);
      // fertig melden
      hub.agentActivity("f1", { id: "agent:u9", name: "Claude", status: "x" });
      expect(hub.agentDone("f1", "agent:u9")).toBe(true);
      expect(hub.agentDone("f1", "agent:u9")).toBe(false);
    } finally { hub.close(); vi.useRealTimers(); }
  });

  it("Name: eigener oder der des Kontos", () => {
    expect(agentIdentity({ user: { id: "u1", name: "Design-Agent" } as never, via: "token" })).toEqual({ id: "agent:u1", name: "Design-Agent" });
    expect(agentIdentity({ user: { id: "u1", name: "Design-Agent" } as never, via: "token" }, " Claude ").name).toBe("Claude");
  });
});

describe("Agenten-Präsenz über MCP", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;
  let token: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("Agent.sketch", buildSketchFixture());
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
    token = (await ctx.owner.post("/api/me/tokens", { name: "agent", scopes: ["read", "write"] })).json().token as string;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  const call = async (name: string, args: unknown) => (await mcp(t.app, token, "tools/call", { name, arguments: args })).json().result;

  it("set_status zeigt den Agenten am Rahmen, done entfernt ihn", async () => {
    const r = await call("set_status", { fileId: file, status: "baut Screen Knopf", nodeId: "MASTER-1", name: "Claude" });
    expect(r.isError).toBeFalsy();
    const out = JSON.parse(r.content[0].text);
    expect(out).toMatchObject({ name: "Claude", status: "baut Screen Knopf", nodeId: "MASTER-1" });
    const live = t.services.hub.agents(file);
    expect(live).toHaveLength(1);
    const doc = fromYDoc((await t.services.live.snapshot(file)).ydoc);
    expect(live[0]!.rect).toEqual(agentTarget(doc, ["MASTER-1"]).rect);
    expect(live[0]!.pageId).toBe(doc.nodes["MASTER-1"]!.parentId);
    expect((await call("set_status", { fileId: file, nodeId: "gibt-es-nicht", status: "x" })).isError).toBe(true);
    expect(JSON.parse((await call("set_status", { fileId: file, done: true, name: "Claude" })).content[0].text)).toEqual({ removed: true });
    expect(t.services.hub.agents(file)).toHaveLength(0);
  });

  it("propose_changes meldet den Agenten automatisch; der Vorschlag bleibt offen (Review)", async () => {
    const r = await call("propose_changes", { fileId: file, title: "Knopf umbenennen", screenshot: false, ops: [{ op: "update", id: "MASTER-1", props: { name: "Knopf neu" } }] });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(r.content[0].text).status).toBe("open");
    const a = t.services.hub.agents(file);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ name: "Olga Owner", status: "schlägt vor: Knopf umbenennen", nodeId: "MASTER-1" });
  });

  it("Personen im Editor (Sitzung) erscheinen nicht als Agent", async () => {
    t.services.hub.agentDone(file, t.services.hub.agents(file)[0]!.id);
    await ctx.owner.post("/api/q/propose_changes", { fileId: file, title: "Von Hand", screenshot: false, ops: [{ op: "update", id: "MASTER-1", props: { name: "Knopf" } }] });
    expect(t.services.hub.agents(file)).toHaveLength(0);
  });
});
