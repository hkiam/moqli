import { describe, expect, it } from "vitest";
import type { Color, MoqliDocument, Node, Paint } from "@moqli/model";
import { resolveTree } from "@moqli/model";
import { lintContext, lintDocument, lintFixPatch, lintTree, summarizeLint } from "../src/index.ts";

const c = (r: number, g: number, b: number): Color => ({ r, g, b, a: 1 });
const solid = (color: Color, variableId?: string): Paint => ({ type: "solid", color, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const al = (spacing: number, pad: number): Node["autoLayout"] => ({ direction: "horizontal", spacing, padding: { top: pad, right: pad, bottom: pad, left: pad }, primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "hug", wrap: false });

const nodes = [
  node("0:0", "document", null),
  node("p", "page", "0:0", { name: "Seite" }),
  node("btn", "component", "p", { name: "Button", fills: [solid(c(0, 0.4, 1), "brand")], transform: [1, 0, 0, 1, 500, 0] }), // neben dem Frame, keine Überlappung
  node("f", "frame", "p", { name: "Login" }),
  node("x1", "rectangle", "f", { name: "Box", fills: [solid(c(0, 0.4, 1))] }),           // fester Wert, Token passt
  node("x2", "rectangle", "f", { name: "Box 2", fills: [solid(c(0.5, 0.1, 0.1))] }),     // fester Wert ohne Token
  node("x3", "frame", "f", { name: "Frame 12", fills: [solid(c(0, 0.4, 1), "brand")], autoLayout: al(10, 8) }),
  node("x4", "frame", "f", { name: "Button", fills: [solid(c(0, 0.4, 1), "brand")] }),   // getrennte Instanz
  node("x5", "frame", "f", { name: "Leer" }),
  node("x6", "rectangle", "f", { name: "Alt", visible: false }),
  node("x7", "instance", "f", { name: "Button", component: { componentId: "btn", overrides: [] }, autoLayout: al(10, 8) }), // Abstände der Komponente: nicht hier melden
  node("x8", "instance", "f", { name: "Avatar", component: { componentId: "fehlt", overrides: [] } }),
];
const doc: MoqliDocument = {
  modelVersion: 0, name: "T", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, assets: {},
  variableCollections: { k: { id: "k", name: "Farben", modes: [{ id: "m", name: "Standard" }] } },
  variables: { brand: { id: "brand", name: "Brand/Primary", collectionId: "k", type: "color", valuesByMode: { m: c(0, 0.4, 1) } } },
};

describe("Design-Linter", () => {
  const issues = lintTree(doc, resolveTree(doc, "f", { includeHidden: true })!);
  const by = (rule: string) => issues.filter((i) => i.rule === rule).map((i) => i.address);

  it("findet die Regelverstöße", () => {
    expect(by("hardcoded-color")).toEqual(["x1", "x2"]);
    expect(issues.find((i) => i.address === "x1")!.message).toContain("Brand/Primary");
    expect(by("default-name")).toEqual(["x3"]);
    expect(by("off-grid")).toEqual(["x3"]);
    expect(by("detached-instance")).toEqual(["x4"]);
    expect(by("empty-frame")).toEqual(["x5"]);
    expect(by("hidden-layer")).toEqual(["x6"]);
    expect(by("missing-component")).toEqual(["x8"]);
    expect(summarizeLint(issues)).toMatchObject({ errors: 1, warnings: 3 });
  });

  it("fehlende Bibliotheks-Komponente: nennt Bibliothek und update_library", () => {
    const extra = [
      node("Lbbbbbbbb~page", "page", "0:0", { name: "Bibliothek: Basis-Designsystem", internal: true }),
      node("Lbbbbbbbb~k", "component", "Lbbbbbbbb~page", { library: { id: "bbbbbbbb-1111", key: "bbbbbbbb-1111:k", version: 6 } }),
      node("y1", "instance", "f", { name: "Weglegen", component: { componentId: "Lbbbbbbbb~fehlt", overrides: [] } }),
    ];
    const d: MoqliDocument = { ...doc, nodes: { ...doc.nodes, ...Object.fromEntries(extra.map((n) => [n.id, n])) } };
    const msg = lintTree(d, resolveTree(d, "f", { includeHidden: true })!).find((i) => i.address === "y1")!.message;
    expect(msg).toContain("„Basis-Designsystem“");
    expect(msg).toContain("update_library bbbbbbbb-1111");
  });

  it("Konfiguration: Regeln aus, Schwere ändern, Ebenen ausnehmen", () => {
    const r = lintTree(doc, resolveTree(doc, "f", { includeHidden: true })!, { rules: { "default-name": "off", "hardcoded-color": "error" }, ignore: ["/^box 2$/"], grid: 2 });
    expect(r.some((i) => i.rule === "default-name")).toBe(false);
    expect(r.filter((i) => i.rule === "hardcoded-color").map((i) => [i.address, i.severity])).toEqual([["x1", "error"]]);
    expect(r.some((i) => i.rule === "off-grid")).toBe(false);
  });

  it("ganze Datei mit Seitenangabe", () => {
    const r = lintDocument(doc, (id) => resolveTree(doc, id, { includeHidden: true }), [{ id: "p", name: "Seite" }]);
    expect(r.every((i) => i.page === "Seite")).toBe(true);
    expect(r.length).toBeGreaterThan(issues.length - 1);
  });

  it("schlägt Korrekturen vor und setzt sie um", () => {
    const fix = (addr: string, rule: string) => issues.find((i) => i.address === addr && i.rule === rule)!.fixes!;
    const bind = fix("x1", "hardcoded-color")[0]!;
    expect(bind).toMatchObject({ kind: "bind-variable", variableId: "brand", target: "fill", index: 0 });
    expect(lintFixPatch(doc, "x1", bind, () => "n")!.update["x1"]!.fills![0]).toMatchObject({ variable: { variableId: "brand" } });
    expect(issues.find((i) => i.address === "x2")!.fixes).toBeUndefined();
    const snap = fix("x3", "off-grid")[0]!;
    expect(lintFixPatch(doc, "x3", snap, () => "n")!.update["x3"]!.autoLayout).toMatchObject({ spacing: 12, padding: { top: 8 } });
    expect(fix("x5", "empty-frame")[0]!.kind).toBe("delete");
    const inst = fix("x4", "detached-instance")[0]!;
    const r = lintFixPatch(doc, "x4", inst, () => "neu")!;
    expect(r.remove).toEqual(["x4"]);
    expect(r.insert[0]).toMatchObject({ id: "neu", type: "instance", name: "Button", parentId: "f", position: "x4", component: { componentId: "btn" } });
  });

  it("findet nicht verknüpfte Stile und benennt nach dem Inhalt", () => {
    const text = { characters: "Anmelden", style: { fontFamily: "Inter", fontStyle: "Bold", fontWeight: 700, fontSize: 16, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const }, textAlignHorizontal: "left" as const, textAlignVertical: "top" as const }, autoResize: "width-and-height" as const };
    const d: MoqliDocument = {
      ...doc,
      nodes: { ...doc.nodes, g: node("g", "frame", "p", { name: "Frame 3" }), t: node("t", "text", "g", { text } as Partial<Node>), r: node("r", "rectangle", "g", { fills: [solid(c(1, 0, 0))] }) },
      styles: {
        h: { id: "h", name: "Überschrift", type: "text", text: { fontFamily: "Inter", fontStyle: "Bold", fontWeight: 700, fontSize: 16, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } },
        rot: { id: "rot", name: "Rot", type: "paint", paints: [solid(c(1, 0, 0))] },
      },
    };
    const list = lintTree(d, resolveTree(d, "g")!);
    expect(list.find((i) => i.rule === "default-name")!.fixes![0]).toMatchObject({ kind: "rename", name: "Anmelden" });
    const ts = list.find((i) => i.address === "t" && i.rule === "unlinked-style")!;
    expect(ts.fixes![0]).toMatchObject({ kind: "apply-style", styleKind: "text", styleId: "h" });
    const red = list.find((i) => i.address === "r")!;
    expect(red.rule).toBe("hardcoded-color");
    expect(red.fixes![0]).toMatchObject({ kind: "apply-style", styleKind: "fill", styleId: "rot" });
    expect(lintFixPatch(d, "r", red.fixes![0]!, () => "n")!.update["r"]!.styleRefs).toEqual({ fill: "rot" });
  });

  it("liefert mit vorberechnetem Kontext dieselben Befunde, bei gleichen Werten gewinnt der Stil mit dem kleinsten Namen", () => {
    const d: MoqliDocument = {
      ...doc,
      nodes: { ...doc.nodes, g: node("g", "frame", "p", { name: "Karte" }), r: node("r", "rectangle", "g", { fills: [solid(c(1, 0, 0))] }), s: node("s", "rectangle", "g", { fills: [{ ...solid(c(1, 0, 0)), opacity: 0.5 }] }) },
      styles: {
        z: { id: "z", name: "Zinnober", type: "paint", paints: [solid(c(1, 0, 0))] },
        a: { id: "a", name: "Alarm", type: "paint", paints: [solid(c(1, 0, 0))] },
        h: { id: "h", name: "Halb", type: "paint", paints: [{ ...solid(c(1, 0, 0)), opacity: 0.5 }] },
      },
    };
    const tree = resolveTree(d, "g")!;
    const plain = lintTree(d, tree);
    expect(lintTree(d, tree, {}, lintContext(d))).toEqual(plain);
    expect(plain.find((i) => i.address === "r")!.fixes![0]).toMatchObject({ styleId: "a" });
    expect(plain.find((i) => i.address === "s")!.fixes![0]).toMatchObject({ styleId: "h" });
  });
  it("meldet den gestrichelten Rahmen eines Komponentensets nicht als feste Farbe", () => {
    const stroke = { paints: [solid(c(0.59, 0.28, 1))], weight: 1, align: "inside", dashes: [10, 5] } as unknown as Node["stroke"];
    const set = node("s", "component-set", "p", { name: "Knopf", stroke });
    const v = node("v", "component", "s", { name: "State=Rest", stroke, fills: [solid(c(0, 0.4, 1), "brand")] });
    const d: MoqliDocument = { ...doc, nodes: { ...doc.nodes, s: set, v } };
    const found = lintTree(d, resolveTree(d, "s", { includeHidden: true })!).filter((i) => i.rule === "hardcoded-color").map((i) => i.address);
    expect(found).toEqual(["v"]); // die Variante selbst bleibt geprüft
  });
});
