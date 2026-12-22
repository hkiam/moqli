/**
 * get_variable_usage (Aufräumen unbenutzter Variablen, Designsystem): Zählung über Ebenen, Textabschnitte, Stile, Aliase und
 * nutzende Dateien einer Bibliothek; unbenutzt ist nur, was auch über Aliase benutzter Variablen nicht erreichbar ist.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { updateNodes, type MoqliDocument } from "@moqli/model";
import { countNodeVariableUses, unusedVariables, variableUsage, variableUses } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

type Row = { name: string; unused: boolean; nodes: number; consumerUses?: number; referencedBy?: { count: number }; styles?: { count: number } };

describe("Verwendung von Variablen", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "on" } }); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const q = async (tool: string, body: object) => { const r = await ctx.owner.post(`/api/q/${tool}`, body); expect(r.statusCode, r.body).toBe(200); return r.json(); };

  it("zählt Ebenen, Textabschnitte, Aliase und nutzende Dateien", async () => {
    const lib = await newFile("Tokens V");
    const c = (hex: string) => ({ type: "color", values: { Light: hex } });
    const made = await q("propose_changes", { fileId: lib.id, title: "V", apply: true, screenshot: false, ops: [
      { op: "variables", collection: "Farben", modes: ["Light"], variables: {
        Basis: c("#111111"), Akzent: { type: "color", alias: "Farben/Basis" }, Fläche: c("#222222"), Lauf: c("#333333"),
        Frei: c("#444444"), Kette: { type: "color", alias: "Farben/Frei" }, Extern: c("#555555"),
      } },
      { op: "create", ref: "f", type: "frame", parent: lib.pages[0]!.id, props: { name: "Karte", width: 100, height: 50, fillVariable: "Farben/Fläche" } },
      { op: "page", ref: "p2", name: "Zweite" },
      { op: "create", ref: "a", type: "rectangle", parent: "$p2", props: { name: "Akzent", width: 10, height: 10, fillVariable: "Farben/Akzent" } },
      { op: "create", ref: "t", type: "text", parent: "$p2", props: { name: "Text", text: "Hallo" } },
    ] });
    const vars = (await q("get_variables", { fileId: lib.id }))[0].variables as { id: string; name: string }[];
    const id = (n: string) => vars.find((v) => v.name === n)!.id;
    // Farbe nur in einem Textabschnitt
    await t.services.live.change({ via: "test" } as never, lib.id, (yd) => updateNodes(yd, { [made.refs.t]: { text: { ...(made.doc?.nodes?.[made.refs.t]?.text ?? {}), content: "Hallo", runs: [{ start: 0, end: 2, fills: [{ type: "solid", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal", variable: { variableId: id("Lauf") } }] }] } as never } }, "agent"));
    await t.services.live.settle(lib.id);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);

    // nutzende Datei: Ebene an die Bibliotheksvariable gebunden (propose_changes findet sie in der Bibliothek)
    const use = await newFile("Nutzer V");
    expect((await ctx.owner.put(`/api/files/${use.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    await q("propose_changes", { fileId: use.id, title: "N", apply: true, screenshot: false, ops: [
      { op: "create", type: "frame", parent: use.pages[0]!.id, props: { name: "Nutzt", width: 10, height: 10, fillVariable: "Farben/Extern" } },
    ] });

    const r = await q("get_variable_usage", { fileId: lib.id });
    expect(r.consumers).toMatchObject({ files: 1, complete: true });
    const rows = r.collections[0].variables as Row[];
    const row = (n: string) => rows.find((x) => x.name === n)!;
    expect(row("Fläche")).toMatchObject({ unused: false, nodes: 1 });
    expect(row("Lauf"), "Textabschnitt zählt").toMatchObject({ unused: false, nodes: 1 });
    expect(row("Akzent")).toMatchObject({ unused: false, nodes: 1 });
    expect(row("Basis"), "über Alias einer benutzten Variable").toMatchObject({ unused: false, nodes: 0, referencedBy: { count: 1 } });
    expect(row("Extern"), "nur in der nutzenden Datei").toMatchObject({ unused: false, nodes: 0, consumerUses: 1 });
    expect(row("Kette")).toMatchObject({ unused: true });
    expect(row("Frei"), "nur von einer unbenutzten Variable referenziert").toMatchObject({ unused: true, referencedBy: { count: 1 } });
    expect(r.unused).toBe(2);
    const only = await q("get_variable_usage", { fileId: lib.id, onlyUnused: true, collection: "Farben" });
    expect((only.collections[0].variables as Row[]).map((x) => x.name).sort()).toEqual(["Frei", "Kette"]);
  });

  it("Stile und veraltete Variablen halten ihre Ziele", () => {
    const v = (id: string, extra: object = {}) => ({ id, name: id, collectionId: "c", type: "color" as const, valuesByMode: { m: { r: 0, g: 0, b: 0, a: 1 } }, ...extra });
    const head = {
      variables: { a: v("a"), b: v("b"), alt: v("alt", { deprecated: { replacement: "neu" } }), neu: v("neu"), x: v("x", { valuesByMode: { m: { expr: { op: "+", args: [{ var: "y" }, { lit: 1 }] } } } }), y: v("y") },
      styles: { s: { id: "s", name: "Stil", type: "paint" as const, paints: [{ type: "solid" as const, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const, variable: { variableId: "a" } }] } },
    } as unknown as Pick<MoqliDocument, "variables" | "styles">;
    const counts = countNodeVariableUses([{ id: "n", fills: [], prototype: { interactions: [{ trigger: { type: "click" }, actions: [{ type: "set-variable", variableId: "alt" }, { type: "set-variable", variableId: "b", value: { var: "x" } }] }] } } as never]);
    const u = variableUsage(head, counts);
    expect(u.get("a")!.styles).toEqual(["s"]);
    expect([...unusedVariables(head, u)]).toEqual([]);
    expect(u.get("y")!.referencedBy).toEqual(["x"]);
    expect(u.get("neu")!.replacementFor).toEqual(["alt"]);
    // Löschsperre (propose_changes, Variablen-Dialog) kennt Stile, Ausdrücke und Prototyp-Aktionen
    const doc = { ...head, nodes: { n: { id: "n", fills: [], prototype: { interactions: [{ trigger: { type: "click" }, actions: [{ type: "set-variable", variableId: "b" }] }] } } } } as unknown as MoqliDocument;
    expect(variableUses(doc, "a")).toMatchObject({ styles: 1 });
    expect(variableUses(doc, "y")).toMatchObject({ aliases: 1 });
    expect(variableUses(doc, "b")).toMatchObject({ numbers: 1 });
  });
});
