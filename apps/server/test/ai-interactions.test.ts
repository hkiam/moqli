/**
 * Welle 10.2/10.3: Interaktionen vorschlagen (Kontext, Anfrage, Prüfung der Antwort mit Schein-Modell),
 * Schalter „KI aus“ in der Verwaltung und Abbruch eines Laufs bis zum Anbieter.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { interactionContext, interactionMessages, validateInteractions } from "../src/aiinteractions.ts";
import type { ChatMessage, ChatOptions } from "../src/ai.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (id: string, parentId: string, characters: string): Node => node(id, "text", parentId, { text: { characters, style: {} } as unknown as Node["text"] });
const solid = [{ type: "solid", color: { r: 0, g: 0.4, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];

/** Login → Start (mit Tabs) → Profil; Profil hat schon einen Zurück-Link */
function sample(): MoqliDocument {
  const nodes: Node[] = [
    node("doc", "document", null), node("page", "page", "doc"),
    node("login", "frame", "page", { name: "Login", position: "a", size: { x: 390, y: 844 } }),
    node("btn", "frame", "login", { name: "Frame 12", fills: solid }), text("btnText", "btn", "Anmelden"),
    text("forgot", "login", "Passwort vergessen?"),
    text("headline", "login", "Willkommen zurück bei unserer wunderbaren App für alle Lebenslagen"),
    node("start", "frame", "page", { name: "Startseite", position: "m", size: { x: 390, y: 844 } }),
    node("tabs", "frame", "start", { name: "Tab Bar" }), text("tabText", "tabs", "Profil"),
    node("hidden", "frame", "start", { name: "Button versteckt", visible: false }),
    node("profil", "frame", "page", { name: "Profil", position: "p", size: { x: 390, y: 844 } }),
    node("back", "frame", "profil", { name: "Back Button", prototype: { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "start" }] }] } }),
    node("rect", "rectangle", "page"),
  ];
  return { modelVersion: 1, name: "", rootId: "doc", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes: Object.fromEntries(nodes.map((n) => [n.id, n])) } as MoqliDocument;
}

describe("Interaktionen vorschlagen: Kontext und Prüfung", () => {
  const doc = sample();
  const ctx = interactionContext(doc, buildChildIndex(doc), "page");

  it("sammelt Bildschirme und klickbare Elemente, ohne vorhandene Links und Verstecktes", () => {
    expect(ctx.screens.map((s) => s.name)).toEqual(["Login", "Startseite", "Profil"]);
    const login = ctx.screens[0]!.candidates;
    // knopfartiger Rahmen (Füllung, ein Text) statt des Texts darin; kurzer Text als Link; lange Überschrift nicht
    expect(login.map((c) => [c.id, c.text])).toEqual([["btn", "Anmelden"], ["forgot", "Passwort vergessen?"]]);
    expect(ctx.candidates.get("tabs")).toMatchObject({ frame: "start", text: "Profil" });
    expect(ctx.candidates.has("hidden")).toBe(false);
    expect(ctx.candidates.has("back")).toBe(false);
    expect(ctx.existing).toEqual([{ from: "back", to: "start" }]);
  });

  it("Anfrage nennt Bildschirme, Elemente, vorhandene Verbindungen und die Anweisung", () => {
    const m = interactionMessages(ctx, "Nur die Tab Bar");
    expect(m.map((x) => x.role)).toEqual(["system", "user"]);
    const user = String(m[1]!.content);
    expect(user).toContain("\"Anmelden\"");
    expect(user).toContain("\"Startseite\"");
    expect(user).toContain("{\"from\":\"back\",\"to\":\"start\"}");
    expect(user).toContain("Zusätzliche Anweisung: Nur die Tab Bar");
    expect(String(m[0]!.content)).toContain("\"links\"");
  });

  it("verwirft Unbekanntes, Links in den eigenen Bildschirm und doppelte Quellen", () => {
    const r = validateInteractions(ctx, {
      links: [
        { from: "btn", to: "start", reason: "Nach dem Anmelden zur Startseite" },
        { from: "btn", to: "profil" },
        { from: "tabs", to: "start" },
        { from: "tabs", to: "profil", reason: "Tab „Profil“" },
        { from: "back", to: "login" },
        { from: "gibt-es-nicht", to: "start" },
        { from: "forgot", to: "rect" },
        "Unsinn",
      ],
      summary: "Zwei Verbindungen.",
    });
    expect(r.links).toEqual([
      { from: "btn", to: "start", fromFrame: "login", label: "Anmelden", target: "Startseite", reason: "Nach dem Anmelden zur Startseite" },
      { from: "tabs", to: "profil", fromFrame: "start", label: "Profil", target: "Profil", reason: "Tab „Profil“" },
    ]);
    expect(r.dropped).toBe(6);
    expect(r.summary).toBe("Zwei Verbindungen.");
    expect(validateInteractions(ctx, { nope: 1 })).toEqual({ links: [], summary: "Keine passenden Verbindungen gefunden", dropped: 0 });
  });
});

describe("KI-Aktionen über den Server", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  let pageId: string;
  let refs: Record<string, string>;
  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Ablauf" })).json() as { id: string; pages: { id: string }[] };
    fileId = file.id; pageId = file.pages[0]!.id;
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Bildschirme", apply: true, ops: [
      { op: "create", ref: "login", type: "frame", parent: pageId, props: { name: "Login", width: 390, height: 844 } },
      { op: "create", ref: "btn", type: "frame", parent: "$login", props: { name: "Button", width: 200, height: 48, fill: "#0066ff" } },
      { op: "create", type: "text", parent: "$btn", props: { text: "Anmelden" } },
      { op: "create", ref: "start", type: "frame", parent: pageId, props: { name: "Startseite", x: 500, width: 390, height: 844 } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    refs = r.json().refs as Record<string, string>;
  }, 60_000);
  afterAll(async () => { await t.close(); });

  it("Interaktionen vorschlagen: geprüfte Verbindungen, ohne Änderung am Dokument", async () => {
    const seen: ChatMessage[][] = [];
    t.services.ai.chat = async (m) => { seen.push(m); return { content: JSON.stringify({ links: [{ from: refs.btn, to: refs.start, reason: "Anmelden führt zur Startseite" }, { from: refs.btn, to: refs.login }], summary: "Eine Verbindung." }), usage: { prompt: 50, completion: 10 } }; };
    const r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "interactions", targets: [], pageId });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ ops: [], summary: "Eine Verbindung.", links: [{ from: refs.btn, to: refs.start, fromFrame: refs.login, label: "Anmelden", target: "Startseite" }] });
    expect(r.json().links).toHaveLength(1);
    expect(String(seen[0]![1]!.content)).toContain("Anmelden");
    // ohne Seite 400
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "interactions", targets: [] })).statusCode).toBe(400);
  });

  it("Abbrechen: das Signal des Stroms erreicht den Anbieter", async () => {
    let got: ChatOptions | undefined;
    t.services.ai.chat = async (_m, o) => { got = o; return { content: JSON.stringify({ names: {} }) }; };
    const r = await t.app.inject({ method: "POST", url: `/api/files/${fileId}/ai/stream`, headers: { cookie: ctx.owner.cookie, "content-type": "application/json" }, payload: { task: "rename", targets: [refs.login!] } });
    expect(r.body).toContain("\"type\":\"done\"");
    expect(r.body).toContain("Anfrage an das Modell");
    expect(got?.signal).toBeInstanceOf(AbortSignal);
  });

  it("Schalter „KI aus“: Status, 403 für alle KI-Aufrufe, wieder an", async () => {
    t.services.ai.chat = async () => ({ content: JSON.stringify({ names: {} }) });
    expect((await ctx.owner.get(`/api/ai?file=${fileId}`)).json()).toMatchObject({ enabled: true, disabled: false });
    const off = await ctx.owner.put(`/api/orgs/${ctx.orgId}/ai`, { disabled: true });
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json().disabled).toBe(true);
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/ai`)).json().disabled).toBe(true);
    expect((await ctx.owner.get(`/api/ai?file=${fileId}`)).json()).toEqual({ enabled: false, model: null, disabled: true });
    const run = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [refs.login] });
    expect(run.statusCode).toBe(403);
    expect(run.json().error).toContain("abgeschaltet");
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "chat", targets: [], prompt: "Hallo" })).statusCode).toBe(403);
    expect((await ctx.owner.post(`/api/files/${fileId}/a11y/suggest`, { nodeId: refs.login, ai: true })).statusCode).toBe(403);
    // ohne Datei (Server-Status) unberührt
    expect((await ctx.owner.get("/api/ai")).json()).toMatchObject({ enabled: true, disabled: false });
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/ai`, { disabled: false });
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [refs.login] })).statusCode).toBe(200);
  });
});
