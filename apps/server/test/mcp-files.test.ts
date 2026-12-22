/**
 * Ablage über MCP: Projekte auflisten und anlegen, Dateien umbenennen, verschieben und (nur eigene) löschen.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc } from "@moqli/model";
import { mcp, member, setup, testApp, type TestApp } from "./helpers.ts";

describe("MCP: Projekte und Dateien", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let owner: string, mia: string, reader: string, guest: string;

  async function call(token: string, name: string, args: Record<string, unknown> = {}) {
    const r = await mcp(t.app, token, "tools/call", { name, arguments: args });
    expect(r.statusCode).toBe(200);
    const res = r.json().result as { isError?: boolean; content: { type: string; text: string }[] };
    const text = res.content.find((c) => c.type === "text")!.text; // propose_changes liefert vorab ein Bild
    return res.isError ? { error: text } : { json: JSON.parse(text) };
  }

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const token = async (c: typeof ctx.owner, scopes: string[]) => (await c.post("/api/me/tokens", { name: "Agent", scopes })).json().token as string;
    owner = await token(ctx.owner, ["read", "write"]);
    reader = await token(ctx.owner, ["read"]);
    const m = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    mia = await token(m.client, ["read", "write"]);
    const g = await member(t.app, ctx.owner, ctx.orgId, "gast@extern.example", "guest");
    guest = await token(g.client, ["read", "write"]);
  });
  afterAll(() => t.close());

  it("meldet die neuen Werkzeuge mit passenden Hinweisen", async () => {
    const tools = (await mcp(t.app, owner, "tools/list", {})).json().result.tools as { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[];
    const by = (n: string) => tools.find((x) => x.name === n)!;
    expect(by("list_projects").annotations.readOnlyHint).toBe(true);
    expect(by("update_file").annotations.readOnlyHint).toBe(false);
    expect(by("delete_file").annotations.destructiveHint).toBe(true);
    expect(by("delete_project").annotations.destructiveHint).toBe(true);
  });

  it("legt ein Projekt an, verschiebt und benennt Dateien um", async () => {
    const created = await call(mia, "create_project", { name: "Client-App", description: "Übertragene Anwendung" });
    expect(created.json).toMatchObject({ name: "Client-App", orgId: ctx.orgId });
    const projects = (await call(mia, "list_projects")).json as { id: string; name: string; role: string }[];
    expect(projects.find((p) => p.name === "Client-App")).toMatchObject({ id: created.json.id, role: "admin" });

    // Datei im Standardprojekt anlegen, dann ins neue Projekt verschieben und umbenennen
    const file = (await call(mia, "create_file", { name: "Entwurf", projectId: ctx.projectId })).json as { id: string };
    const moved = await call(mia, "update_file", { fileId: file.id, projectId: created.json.id, name: "Client-App – Bildschirme" });
    expect(moved.json).toEqual({ id: file.id, name: "Client-App – Bildschirme", projectId: created.json.id });
    // list_files nach Projekt und Namen filtern
    const inProject = (await call(mia, "list_files", { projectId: created.json.id })).json as { id: string }[];
    expect(inProject.map((f) => f.id)).toEqual([file.id]);
    expect(((await call(mia, "list_files", { query: "bildschirme" })).json as { id: string }[]).map((f) => f.id)).toEqual([file.id]);
    expect((await call(mia, "update_file", { fileId: file.id })).error).toContain("name, projectId oder coverPageId");

    // nur lesen: kein Projekt, Gäste: kein Projekt
    expect((await call(reader, "create_project", { name: "x" })).error).toMatch(/nur zum Lesen|Scope/);
    expect((await call(guest, "create_project", { name: "x" })).error).toContain("Gäste");
  });

  it("link_code braucht die gespeicherte Version: klare Meldung, save_version per MCP", async () => {
    const file = (await call(owner, "create_file", { name: "Verknüpfen", projectId: ctx.projectId })).json as { id: string; pages: { id: string }[] };
    const r = await call(owner, "propose_changes", { fileId: file.id, title: "Frame", apply: true, ops: [{ op: "create", ref: "f", type: "frame", parent: file.pages[0]!.id, props: { name: "05 Aufgaben", width: 390, height: 844 } }] });
    const frame = (r.json as { refs: Record<string, string> }).refs.f!;
    expect((await call(owner, "link_code", { fileId: file.id, nodeId: frame, path: "Sources/UI/TasksView.swift" })).error).toContain("save_version");
    const saved = await call(owner, "save_version", { fileId: file.id, label: "Übertragung" });
    expect(saved.json).toMatchObject({ fileId: file.id, version: 2, label: "Übertragung" });
    expect((await call(owner, "link_code", { fileId: file.id, nodeId: frame, path: "Sources/UI/TasksView.swift", component: "TasksView" })).json).toMatchObject({ nodeId: frame, name: "05 Aufgaben", code: { path: "Sources/UI/TasksView.swift" } });
  });

  it("Ebenen in Instanzen ändern (Overrides) und IDs aller neuen Ebenen", async () => {
    const file = (await call(owner, "create_file", { name: "Instanzen", projectId: ctx.projectId })).json as { id: string; pages: { id: string }[] };
    const page = file.pages[0]!.id;
    const r = await call(owner, "propose_changes", { fileId: file.id, title: "Zelle", apply: true, ops: [
      { op: "create", ref: "c", type: "component", parent: page, props: { name: "Zelle", width: 300, height: 44, autoLayout: { direction: "horizontal", spacing: 8 } } },
      { op: "create", ref: "t", type: "text", parent: "$c", props: { name: "Titel", text: "Alt" } },
      { op: "create", ref: "i", type: "rectangle", parent: "$c", props: { name: "Symbol", width: 20, height: 20, fill: "#FF0000" } },
      { op: "instance", ref: "z", component: "$c", parent: page, props: { x: 0, y: 100, layers: { Titel: { text: "Neu" }, Symbol: { visible: false } } } },
      { op: "clone", ref: "k", id: "$c", parent: page, props: { name: "Zelle 2", y: 200 } },
    ] });
    expect(r.error).toBeUndefined();
    const out = r.json as { refs: Record<string, string>; nodes: { id: string; name: string; parentId: string }[] };
    // Kinder der Kopie mit ID, ohne die alten IDs kennen zu müssen
    expect(out.nodes.filter((n) => n.parentId === out.refs.k).map((n) => n.name)).toEqual(["Titel", "Symbol"]);
    const inst = out.refs.z!;
    const node = async (id: string) => fromYDoc((await t.services.live.snapshot(file.id)).ydoc).nodes[id]!;
    const ov = (await node(inst)).component!.overrides;
    expect(ov.find((o) => o.props.text)?.props.text?.characters).toBe("Neu");
    expect(ov.find((o) => o.props.visible === false)).toBeTruthy();
    // zweiter Weg: update mit „Instanz;Pfad“, Fehler nennt vorhandene Ebenen
    expect((await call(owner, "propose_changes", { fileId: file.id, title: "x", apply: true, ops: [{ op: "update", id: `${inst};Titel`, props: { text: "Noch neuer", fill: "#00AA00" } }] })).error).toBeUndefined();
    expect((await node(inst)).component!.overrides.find((o) => o.props.text)?.props.text?.characters).toBe("Noch neuer");
    expect((await node(inst)).component!.componentId).toBe(out.refs.c);
    const bad = await call(owner, "propose_changes", { fileId: file.id, title: "x", apply: true, ops: [{ op: "update", id: `${inst};Untertitel`, props: { text: "?" } }] });
    expect(bad.error).toContain("vorhanden: Titel, Symbol");
    expect((await call(owner, "propose_changes", { fileId: file.id, title: "x", apply: true, ops: [{ op: "update", id: `${inst};Titel`, props: { x: 5 } }] })).error).toBeTruthy();
  });

  it("Seite auch mit props.name; große Sätze nennen nicht jede Ebene", async () => {
    const file = (await call(owner, "create_file", { name: "Viele", projectId: ctx.projectId })).json as { id: string };
    const rows = Array.from({ length: 60 }, (_, k) => ({ op: "create", type: "rectangle", parent: "$f", props: { name: `R${k}`, width: 10, height: 10 } }));
    const ops = [{ op: "page", ref: "pg", props: { name: "Liste" } }, { op: "create", ref: "f", type: "frame", parent: "$pg", props: { name: "F" } }, ...rows];
    const r = await call(owner, "propose_changes", { fileId: file.id, title: "Viele", apply: true, screenshot: false, ops });
    expect(r.error).toBeUndefined();
    const out = r.json as { refs: Record<string, string>; nodes: unknown[]; nodeCount: number; nodesOmitted: string };
    expect(out.refs.pg).toBeTruthy();
    expect(out.nodes).toHaveLength(40);
    expect(out.nodeCount).toBe(62);
    expect(out.nodesOmitted).toContain("verbose");
    const all = await call(owner, "propose_changes", { fileId: file.id, title: "Mehr", apply: true, screenshot: false, verbose: true, ops: rows.map((o) => ({ ...o, parent: out.refs.f })) });
    expect((all.json as { nodes: unknown[] }).nodes).toHaveLength(60);
  });

  it("löscht nur eigene Dateien und nur mit passendem Namen", async () => {
    const own = (await call(mia, "create_file", { name: "Wegwerf", projectId: ctx.projectId })).json as { id: string };
    const foreign = (await call(owner, "create_file", { name: "Von Olga", projectId: ctx.projectId })).json as { id: string };
    expect((await call(mia, "delete_file", { fileId: own.id, confirmName: "wegwerf" })).error).toContain("confirmName passt nicht");
    expect((await call(mia, "delete_file", { fileId: foreign.id, confirmName: "Von Olga" })).error).toContain("nur eigene Dateien");
    expect((await call(mia, "delete_file", { fileId: own.id, confirmName: "Wegwerf" })).json).toMatchObject({ deleted: own.id, name: "Wegwerf", trash: true });
    // im Papierkorb sichtbar und wiederherstellbar
    const trash = (await call(mia, "list_trash")).json as { files: { id: string }[] };
    expect(trash.files.map((f) => f.id)).toContain(own.id);
    expect((await call(mia, "restore_file", { trashedFileId: own.id })).json).toMatchObject({ id: own.id, name: "Wegwerf" });
    expect((await ctx.owner.get(`/api/files/${own.id}`)).statusCode).toBe(200);
    expect((await call(mia, "delete_file", { fileId: own.id, confirmName: "Wegwerf" })).json).toMatchObject({ trash: true });
    expect((await ctx.owner.get(`/api/files/${own.id}`)).statusCode).toBe(404);
    expect((await ctx.owner.get(`/api/files/${foreign.id}`)).statusCode).toBe(200);
  });

  it("legt Projekte nur mit passendem Namen und Admin-Recht in den Papierkorb", async () => {
    const pr = (await call(mia, "create_project", { name: "Altlast" })).json as { id: string };
    expect((await call(mia, "delete_project", { projectId: pr.id, confirmName: "altlast" })).error).toContain("Name passt nicht");
    expect((await call(reader, "delete_project", { projectId: pr.id, confirmName: "Altlast" })).error).toBeTruthy();
    expect((await call(mia, "delete_project", { projectId: pr.id, confirmName: "Altlast" })).json).toMatchObject({ deleted: pr.id, name: "Altlast", trash: true });
    const projects = (await call(mia, "list_projects")).json as { id: string }[];
    expect(projects.some((p) => p.id === pr.id)).toBe(false);
  });
});
