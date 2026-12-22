import { describe, expect, it } from "vitest";
import type { MoqliDocument, Variable } from "@moqli/model";
import { calcOf, exportTokens } from "../src/index.ts";

const v = (id: string, name: string, type: Variable["type"], valuesByMode: Record<string, unknown>, collectionId = "c"): Variable => ({ id, name, type, collectionId, valuesByMode });
const doc = {
  modelVersion: 1, name: "T", rootId: "0", paths: {}, assets: {}, nodes: {},
  variableCollections: { c: { id: "c", name: "Maße", modes: [{ id: "k", name: "Klein" }, { id: "g", name: "Groß" }], defaultModeId: "k" } },
  variables: {
    base: v("base", "Abstand/Basis", "number", { k: 4, g: 8 }),
    op: v("op", "Opacity", "number", { k: 0.5, g: 0.5 }),
    gap: v("gap", "Abstand/Doppelt", "number", { k: { expr: { op: "*", args: [{ var: "base" }, { lit: 2 }] } }, g: { expr: { op: "+", args: [{ var: "base" }, { lit: 2 }] } } }),
    half: v("half", "Opacity/Halb", "number", { k: { expr: { op: "/", args: [{ var: "op" }, { lit: 2 }] } }, g: 0.25 }),
    label: v("label", "Titel", "string", { k: { expr: { op: "+", args: [{ lit: "Größe " }, { var: "base" }] } }, g: "fest" }),
  },
} as unknown as MoqliDocument;

describe("Berechnete Werte in Tokens", () => {
  it("CSS: Zahlen als calc() mit var(), Einheiten passend; Texte ausgerechnet", () => {
    const css = exportTokens(doc, "css").text;
    expect(css).toContain("--abstand-doppelt: calc(var(--abstand-basis) * 2);");
    expect(css).toContain("--abstand-doppelt: calc(var(--abstand-basis) + 2px);");
    expect(css).toContain("--opacity-halb: calc(var(--opacity) / 2);");
    expect(css).toContain('--titel: "Größe 4";');
  });

  it("calc: unpassende Einheiten ergeben keinen Ausdruck", () => {
    const gap = doc.variables.gap!;
    expect(calcOf(doc, gap, { op: "*", args: [{ var: "base" }, { var: "base" }] })).toBeUndefined();
    expect(calcOf(doc, gap, { op: "+", args: [{ var: "base" }, { var: "op" }] })).toBe("calc(var(--abstand-basis) + (var(--opacity) * 1px))");
    expect(calcOf(doc, gap, { op: "*", args: [{ var: "op" }, { lit: 10 }] })).toBe("calc((var(--opacity) * 10) * 1px)");
  });

  it("JSON: ausgerechneter Wert, Ausdruck in $extensions", () => {
    const json = JSON.parse(exportTokens(doc, "json").text);
    const t = json["Maße"]?.["Abstand"]?.["Doppelt"] ?? json["Abstand"]?.["Doppelt"];
    expect(t.$value).toBe("8px");
    expect(t.$extensions["app.moqli"].expression).toBe("{Abstand/Basis} * 2");
    expect(t.$extensions["app.moqli"].modes["Groß"]).toBe("10px");
  });
});

describe("Berechnete Werte im React-Export", () => {
  it("Formel und ihre Bausteine landen in prototype.json", async () => {
    const { buildReactProject } = await import("../src/index.ts");
    const n = (id: string, type: string, parentId: string | null, extra: Record<string, unknown> = {}) => ({
      id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
      transform: [1, 0, 0, 1, 0, 0], size: { x: 393, y: 852 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
    });
    const d = {
      ...doc, rootId: "d", styles: {},
      variableCollections: { ...doc.variableCollections, p: { id: "p", name: "Person", modes: [{ id: "x", name: "Standard" }] } },
      variables: {
        ...doc.variables,
        first: v("first", "Vorname", "string", { x: "Ada" }, "p"),
        hello: v("hello", "Gruß", "string", { x: { expr: { op: "+", args: [{ lit: "Hallo " }, { var: "first" }] } } }, "p"),
      },
      nodes: {
        d: n("d", "document", null), p: n("p", "page", "d"),
        s: n("s", "frame", "p", { name: "Start" }),
        t: n("t", "text", "s", { size: { x: 100, y: 20 }, text: { characters: "Hallo Ada", style: { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 14, lineHeight: { unit: "auto" }, letterSpacing: { unit: "px", value: 0 }, textAlign: "left", verticalAlign: "top" } }, textVariable: "hello" }),
      },
    } as unknown as MoqliDocument;
    const p = buildReactProject(d, { pageId: "p", name: "App" });
    const data = JSON.parse(p.files["src/prototype.json"]!);
    expect(data.variables.hello).toMatchObject({ value: "Hallo Ada", expr: { op: "+", args: [{ lit: "Hallo " }, { var: "first" }] } });
    expect(data.variables.first).toMatchObject({ value: "Ada" });
  });
});
