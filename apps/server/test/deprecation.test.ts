/**
 * Veraltete Komponenten über MCP-Abfragen: markieren, Prüfung meldet Verwendungen, Ersetzen stellt Instanzen um.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Veraltete Komponenten", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("markiert, meldet und ersetzt", async () => {
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Veraltet" })).json() as { id: string; pages: { id: string }[] };
    const page = file.pages[0]!.id;
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Aufbau", apply: true, screenshot: false, ops: [
      { op: "create", ref: "old", type: "component", parent: page, props: { name: "Knopf alt", width: 80, height: 30, fill: "#FF0000" } },
      { op: "create", ref: "new", type: "component", parent: page, props: { name: "Knopf neu", x: 200, width: 80, height: 30, fill: "#0000FF" } },
      { op: "create", ref: "screen", type: "frame", parent: page, props: { name: "Bildschirm", y: 200, width: 300, height: 200 } },
      { op: "instance", ref: "use", component: "$old", parent: "$screen" },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const refs = r.json().refs as Record<string, string>;

    // Ersatz muss eine andere Komponente sein
    expect((await ctx.owner.post("/api/q/deprecate", { fileId: file.id, kind: "component", id: refs.old, replacement: refs.old })).statusCode).toBe(400);
    const d = await ctx.owner.post("/api/q/deprecate", { fileId: file.id, kind: "component", id: refs.old, note: "Bitte den neuen Knopf nehmen", replacement: refs.new });
    expect(d.statusCode, d.body).toBe(200);
    expect(d.json()).toMatchObject({ kind: "component", id: refs.old, deprecated: { note: "Bitte den neuen Knopf nehmen", replacement: refs.new } });

    // Prüfung meldet die Instanz
    const lint = await ctx.owner.post("/api/q/lint_file", { fileId: file.id });
    expect(lint.statusCode, lint.body).toBe(200);
    expect(JSON.stringify(lint.json())).toContain("Veraltete Komponente „Knopf alt“");

    // Übersicht
    const dry = await ctx.owner.post("/api/q/replace_deprecated", { fileId: file.id, dryRun: true });
    expect(dry.json()).toEqual([expect.objectContaining({ kind: "component", id: refs.old, uses: 1, nodes: [refs.use] })]);

    // Ersetzen
    const rep = await ctx.owner.post("/api/q/replace_deprecated", { fileId: file.id });
    expect(rep.statusCode, rep.body).toBe(200);
    expect(rep.json()).toMatchObject({ replaced: 1, nodes: [refs.use], missing: [] });
    const node = await ctx.owner.post("/api/q/get_node", { fileId: file.id, nodeId: refs.use });
    expect(JSON.stringify(node.json())).toContain("Knopf neu");
    expect((await ctx.owner.post("/api/q/replace_deprecated", { fileId: file.id, dryRun: true })).json()).toEqual([]);

    // Markierung aufheben
    expect((await ctx.owner.post("/api/q/deprecate", { fileId: file.id, kind: "component", id: refs.old, remove: true })).json().deprecated).toBeNull();
  });
});
