/**
 * Regelwerk für einheitliche Designs: Organisation als Grundlage, Projekt verschärft; wirkt in lint_file und
 * sperrt bzw. warnt bei „Bereit für Entwicklung“.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Regelwerk", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("führt Organisation und Projekt zusammen, prüft und sperrt die Freigabe", async () => {
    const lib = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Designset" })).json() as { id: string };
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Anwendung" })).json() as { id: string; pages: { id: string }[] };
    const page = file.pages[0]!.id;
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Aufbau", apply: true, screenshot: false, ops: [
      { op: "create", ref: "btn", type: "component", parent: page, props: { name: "Knopf", width: 80, height: 30 } },
      { op: "create", ref: "screen", type: "frame", parent: page, props: { name: "Start", y: 200, width: 300, height: 200 } },
      { op: "instance", ref: "use", component: "$btn", parent: "$screen" },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const refs = r.json().refs as Record<string, string>;

    // leer zu Beginn; nur Admins schreiben
    expect((await ctx.owner.get(`/api/projects/${ctx.projectId}/design-rules`)).json()).toMatchObject({ org: {}, project: {}, effective: {} });
    const m = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    expect((await m.client.put(`/api/orgs/${ctx.orgId}/design-rules`, { fonts: ["Inter"] })).statusCode).toBe(403);

    const org = await ctx.owner.put(`/api/orgs/${ctx.orgId}/design-rules`, { libraries: [lib.id], readyGate: "block", lint: { rules: { "foreign-component": "error", unbekannt: "error" } }, guidelines: "Nur das Designset verwenden." });
    expect(org.statusCode, org.body).toBe(200);
    expect(org.json().org).toEqual({ libraries: [lib.id], readyGate: "block", lint: { rules: { "foreign-component": "error" } }, guidelines: "Nur das Designset verwenden." });
    const prj = await ctx.owner.put(`/api/projects/${ctx.projectId}/design-rules`, { fonts: ["Inter"], lint: { grid: 8 }, guidelines: "Primäraktion einmal je Bildschirm." });
    expect(prj.statusCode, prj.body).toBe(200);
    expect(prj.json().effective).toEqual({
      lint: { rules: { "foreign-component": "error" }, grid: 8 }, fonts: ["Inter"], libraries: [lib.id], readyGate: "block",
      guidelines: "Nur das Designset verwenden.\n\nPrimäraktion einmal je Bildschirm.",
    });
    expect(prj.json().libraryNames).toEqual({ [lib.id]: "Designset" });

    // Datei: wirksames Regelwerk samt Lint-Konfiguration; Agenten lesen es per MCP-Abfrage
    const fr = (await ctx.owner.get(`/api/files/${file.id}/design-rules`)).json();
    expect(fr.lint).toEqual({ rules: { "foreign-component": "error" }, grid: 8, fonts: ["Inter"], libraries: [lib.id], isLibrary: false });
    expect((await ctx.owner.get(`/api/files/${lib.id}/design-rules`)).json().lint.isLibrary).toBe(true);
    expect((await ctx.owner.post("/api/q/get_design_rules", { fileId: file.id })).json().effective.guidelines).toContain("Designset");

    // lint_file prüft mit dem Regelwerk; ausdrückliche Angaben gehen vor
    const lint = (await ctx.owner.post("/api/q/lint_file", { fileId: file.id })).json();
    expect(lint.issues).toContainEqual(expect.objectContaining({ rule: "foreign-component", severity: "error", address: refs.use }));
    const off = (await ctx.owner.post("/api/q/lint_file", { fileId: file.id, rules: { "foreign-component": "off" } })).json();
    expect(off.issues.some((i: { rule: string }) => i.rule === "foreign-component")).toBe(false);

    // Vorschläge von Agenten bringen die Befunde an ihren eigenen Ebenen mit
    const prop = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Zweiter Knopf", screenshot: false, ops: [
      { op: "instance", ref: "two", component: refs.btn, parent: refs.screen },
      { op: "create", ref: "t", type: "text", parent: refs.screen, props: { text: "Hallo", fontFamily: "Comic Sans MS" } },
    ] });
    expect(prop.statusCode, prop.body).toBe(200);
    const pr = prop.json().rules;
    expect(pr).toMatchObject({ errors: 1, warnings: 1 });
    expect(pr.issues.map((i: { rule: string }) => i.rule).sort()).toEqual(["font-not-allowed", "foreign-component"]);
    expect(pr.issues.some((i: { address: string }) => i.address === refs.use)).toBe(false); // bestehende Instanz gehört nicht dazu
    expect((await ctx.owner.post(`/api/q/discard_change_set`, { fileId: file.id, id: prop.json().id })).statusCode).toBe(200);

    // Freigabe: gesperrt bei Fehlern, mit „warn“ markiert und Befunde in der Antwort
    expect((await ctx.owner.post("/api/q/save_version", { fileId: file.id })).statusCode).toBe(200);
    const blocked = await ctx.owner.put(`/api/files/${file.id}/dev/${refs.screen}`, { status: "ready" });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toContain("Regelwerk sperrt");
    expect((await ctx.owner.put(`/api/files/${file.id}/dev/${refs.screen}`, { note: "Notiz geht" })).statusCode).toBe(200);
    await ctx.owner.put(`/api/projects/${ctx.projectId}/design-rules`, { readyGate: "warn" });
    const warned = await ctx.owner.put(`/api/files/${file.id}/dev/${refs.screen}`, { status: "ready" });
    expect(warned.statusCode, warned.body).toBe(200);
    expect(warned.json()).toMatchObject({ status: "ready", rules: { gate: "warn", errors: 1 } });

    // Abdeckung: Datei (Live-Stand) und Projekt; die Designset-Datei selbst zählt nicht in den Projektwert
    const cov = (await ctx.owner.get(`/api/files/${file.id}/coverage`)).json();
    expect(cov.components).toMatchObject({ total: 1, ok: 0, local: 1 });
    expect(cov.components.topForeign).toEqual([{ name: "Knopf", count: 1 }]);
    const pc = await ctx.owner.post("/api/q/get_design_coverage", { projectId: ctx.projectId });
    expect(pc.statusCode, pc.body).toBe(200);
    expect(pc.json().files.find((f: { fileId: string }) => f.fileId === lib.id).isLibrary).toBe(true);
    expect(pc.json().files.find((f: { fileId: string }) => f.fileId === file.id).components.total).toBe(1);
    expect((await ctx.owner.post("/api/q/get_design_coverage", {})).statusCode).toBe(400);

    // Protokoll
    const audit = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=design_rules.updated`)).json();
    expect(JSON.stringify(audit)).toContain("design_rules.updated");
  });
});

describe("Regelwerk: Code-Ziel und Mindestabdeckung", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("generate_code nutzt das Code-Ziel des Regelwerks, die Freigabe prüft die Abdeckung", async () => {
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "App" })).json() as { id: string; pages: { id: string }[] };
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Aufbau", apply: true, screenshot: false, ops: [
      { op: "create", ref: "screen", type: "frame", parent: file.pages[0]!.id, props: { name: "Start", width: 300, height: 200, fill: "#ffffff" } },
      { op: "create", ref: "txt", type: "text", parent: "$screen", props: { text: "Hallo" } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const screen = (r.json().refs as Record<string, string>).screen!;

    // ungültige Werte fallen weg; Projekt erbt
    const org = await ctx.owner.put(`/api/orgs/${ctx.orgId}/design-rules`, { codeTarget: "Fluent UI", minCoverage: 500 });
    expect(org.json().org).toEqual({});
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/design-rules`, { codeTarget: "fluent-ui", minCoverage: 80.4 });
    const eff = (await ctx.owner.get(`/api/projects/${ctx.projectId}/design-rules`)).json().effective;
    expect(eff).toMatchObject({ codeTarget: "fluent-ui", minCoverage: 80 });

    // Code-Ziel nicht aktiviert → React mit Hinweis; aktiviert → Fluent; ausdrücklich react bleibt react
    const gen = (target?: string) => ctx.owner.post("/api/q/generate_code", { fileId: file.id, nodeId: screen, ...(target ? { target } : {}) });
    const plain = (await gen()).body;
    expect(plain).toContain("nicht aktiviert – React erzeugt");
    expect(plain).not.toContain("@fluentui");
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/fluent-ui`, { enabled: true });
    expect((await gen()).body).toContain("@fluentui/react-components");
    const react = (await gen("react")).body;
    expect(react).not.toContain("@fluentui");
    expect(react).not.toContain("Hinweis: Das Regelwerk");

    // Freigabe: ohne Gate keine Prüfung; warn → Abdeckung in der Antwort; block → 409
    expect((await ctx.owner.post("/api/q/save_version", { fileId: file.id })).statusCode).toBe(200);
    await ctx.owner.put(`/api/projects/${ctx.projectId}/design-rules`, { readyGate: "warn" });
    const warned = await ctx.owner.put(`/api/files/${file.id}/dev/${screen}`, { status: "ready" });
    expect(warned.statusCode, warned.body).toBe(200);
    expect(warned.json().rules.coverage).toMatchObject({ min: 80 });
    expect(warned.json().rules.coverage.score).toBeLessThan(80);
    await ctx.owner.put(`/api/files/${file.id}/dev/${screen}`, { status: "none" });
    await ctx.owner.put(`/api/projects/${ctx.projectId}/design-rules`, { readyGate: "block" });
    const blocked = await ctx.owner.put(`/api/files/${file.id}/dev/${screen}`, { status: "ready" });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toContain("Designset-Abdeckung");
  });
});

describe("Regelwerk: Pattern-Regeln (M1)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("Agenten sehen Verstöße gegen Pattern-Regeln nach propose_changes und in lint_file", async () => {
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "App" })).json() as { id: string; pages: { id: string }[] };
    const put = await ctx.owner.put(`/api/projects/${ctx.projectId}/design-rules`, { patterns: [{ component: "Primäraktion", maxPerScreen: 1, note: "Weitere Aktionen als Secondary" }, { component: "" }] });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json().effective.patterns).toEqual([{ component: "Primäraktion", maxPerScreen: 1, note: "Weitere Aktionen als Secondary" }]);
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Aufbau", apply: true, screenshot: false, ops: [
      { op: "create", ref: "comp", type: "component", parent: file.pages[0]!.id, props: { name: "Primäraktion", width: 80, height: 32 } },
      { op: "create", ref: "screen", type: "frame", parent: file.pages[0]!.id, props: { name: "Start", width: 300, height: 200 } },
      { op: "instance", ref: "a", component: "$comp", parent: "$screen" },
      { op: "instance", ref: "b", component: "$comp", parent: "$screen" },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const msgs = JSON.stringify(r.json().rules ?? {});
    expect(msgs).toContain("höchstens 1× je Bildschirm");
    expect(msgs).toContain("Weitere Aktionen als Secondary");
    const lint = (await ctx.owner.post("/api/q/lint_file", { fileId: file.id })).json() as { issues: { rule: string }[] };
    expect(lint.issues.filter((i) => i.rule === "pattern").length).toBe(1);
    // M8: list_components nennt die Regeln je Komponente
    const comps = (await ctx.owner.post("/api/q/list_components", { fileId: file.id })).json() as { name: string; rules?: string[] }[];
    expect(comps.find((c) => c.name === "Primäraktion")?.rules).toEqual(["Primäraktion: höchstens 1× je Bildschirm – Weitere Aktionen als Secondary"]);
  });
});
