/**
 * Regelwerk beim Anlegen (localComponents): Nachbauten von Mustern des Designsets melden, nur mit Begründung
 * zulassen oder sperren – in propose_changes, nicht erst im Prüfmodus.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Regelwerk beim Anlegen", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const propose = (fileId: string, ops: unknown[], apply = true) => ctx.owner.post("/api/q/propose_changes", { fileId, title: "Test", apply, screenshot: false, ops });

  it("warn, justify und block", async () => {
    const lib = await newFile("Designset");
    expect((await propose(lib.id, [
      { op: "create", type: "component", parent: lib.pages[0]!.id, props: { name: "DataGrid Row", width: 300, height: 32 } },
      { op: "create", type: "component", parent: lib.pages[0]!.id, props: { name: "Page Header", y: 100, width: 300, height: 48 } },
    ])).statusCode).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    const app = await newFile("Anwendung");
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    const page = app.pages[0]!.id;

    // ohne Regel: alles wie bisher
    const free = await propose(app.id, [{ op: "create", type: "component", parent: page, props: { name: "MJ/Zeile", width: 300, height: 32 } }]);
    expect(free.statusCode, free.body).toBe(200);
    expect(free.json().localComponents).toBeUndefined();

    // warn: Hinweis mit Vorschlag aus der Bibliothek
    await ctx.owner.put(`/api/projects/${ctx.projectId}/design-rules`, { libraries: [lib.id], localComponents: "warn" });
    const warn = await propose(app.id, [{ op: "create", type: "component", parent: page, props: { name: "MJ/Tabellenzeile", y: 100, width: 300, height: 32 } }]);
    expect(warn.statusCode, warn.body).toBe(200);
    expect(warn.json().localComponents.findings[0]).toMatchObject({ kind: "component", name: "MJ/Tabellenzeile", similar: [{ name: "DataGrid Row", library: "Designset" }] });

    // justify: ohne Begründung 422 (nichts angelegt), mit Begründung angelegt und protokolliert
    await ctx.owner.put(`/api/projects/${ctx.projectId}/design-rules`, { libraries: [lib.id], localComponents: "justify" });
    const ops = [
      { op: "create", type: "component", parent: page, props: { name: "MJ/Kopfzeile", y: 200, width: 300, height: 32 } },
      { op: "create", type: "frame", parent: page, props: { name: "Seitenkopf", y: 300, width: 300, height: 48 } },
      { op: "create", type: "frame", parent: page, props: { name: "Spalten", y: 400, width: 300, height: 48 } },
    ];
    const no = await propose(app.id, ops);
    expect(no.statusCode).toBe(422);
    expect(no.body).toContain("MJ/Kopfzeile");
    expect(no.body).toContain("Page Header");
    expect(no.body).not.toContain("Spalten");
    const why = "Kopfzeile der Aktentabelle mit Sortierpfeilen, die DataGrid nicht abbildet";
    const yes = await propose(app.id, ops.map((o, i) => (i < 2 ? { ...o, justification: why } : o)));
    expect(yes.statusCode, yes.body).toBe(200);
    expect(yes.json().localComponents.findings.map((f: { justification?: string }) => f.justification)).toEqual([why, why]);
    const audit = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=design_rules.exception`)).json() as { items?: unknown[] } | unknown[];
    expect(JSON.stringify(audit)).toContain(why);

    // block: lokale Komponenten gesperrt, auch mit Begründung; die Designset-Datei selbst ist ausgenommen
    await ctx.owner.put(`/api/projects/${ctx.projectId}/design-rules`, { libraries: [lib.id], localComponents: "block" });
    const blocked = await propose(app.id, [{ op: "create", type: "component", parent: page, props: { name: "MJ/Hinweis", width: 100, height: 32 }, justification: why }]);
    expect(blocked.statusCode).toBe(422);
    expect(blocked.body).toContain("sperrt lokale Komponenten");
    expect((await propose(lib.id, [{ op: "create", type: "component", parent: lib.pages[0]!.id, props: { name: "Tree item", y: 200, width: 300, height: 32 } }])).statusCode).toBe(200);
    // Vorschlag ohne apply wird ebenso geprüft
    expect((await propose(app.id, [{ op: "create", type: "component", parent: page, props: { name: "MJ/Zeile2", width: 100, height: 32 } }], false)).statusCode).toBe(422);
  });
});
