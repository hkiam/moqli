import { describe, expect, it } from "vitest";
import { buildFigmaBundle } from "@moqli/io-code";
import type { MoqliDocument, Node } from "@moqli/model";
import { importBundle } from "../src/importer.ts";
import { FakeFigma } from "./fake-figma.ts";

const RED = { r: 1, g: 0, b: 0, a: 1 }, BLUE = { r: 0, g: 0, b: 1, a: 1 };
const solid = (color = RED) => ({ type: "solid" as const, color, opacity: 1, visible: true, blendMode: "normal" as const });
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);

/** Komponente „Knopf“ mit Text und Symbol, Eigenschaften für Text, Sichtbarkeit und Austausch; Instanz mit Overrides */
function doc(): MoqliDocument {
  const nodes: Record<string, Node> = {
    root: node("root", "document", null),
    page: node("page", "page", "root"),
    icon: node("icon", "component", "page", { name: "Symbol", size: { x: 16, y: 16 }, position: "a" }),
    icon2: node("icon2", "component", "page", { name: "Symbol 2", size: { x: 16, y: 16 }, position: "b" }),
    btn: node("btn", "component", "page", {
      name: "Knopf", position: "c", fills: [solid()], cornerRadius: 8, cornerSmoothing: 0.6, constrainProportions: true,
      layoutGrids: [{ pattern: "columns", visible: true, color: { r: 1, g: 0, b: 0, a: 0.1 }, alignment: "stretch", count: 4, size: 0, gutter: 8, offset: 4 }, { pattern: "rows", visible: false, color: { r: 0, g: 0, b: 1, a: 0.1 }, alignment: "start", size: 10, gutter: 2, offset: 0 }],
      autoLayout: { direction: "horizontal", spacing: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "center", primarySizing: "hug", counterSizing: "fixed" } as Node["autoLayout"],
      componentProps: [
        { id: "p-label", name: "Beschriftung", type: "text", default: "OK" },
        { id: "p-icon", name: "Mit Symbol", type: "boolean", default: true },
        { id: "p-swap", name: "Symbol", type: "instance-swap", default: "icon", preferred: ["icon", "icon2"] },
        { id: "p-slot", name: "Inhalt", type: "slot", default: "" },
      ],
    }),
    label: node("label", "text", "btn", {
      name: "Label", position: "a", propRefs: { characters: "p-label" },
      text: { characters: "OK", autoResize: "none", style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, lineHeight: { unit: "auto", value: 0 }, letterSpacing: { unit: "px", value: 0 } } } as Node["text"],
    }),
    sym: node("sym", "instance", "btn", { name: "Icon", position: "b", size: { x: 16, y: 16 }, propRefs: { visible: "p-icon", swap: "p-swap" }, component: { componentId: "icon", overrides: [] } }),
    box: node("box", "frame", "btn", {
      name: "Box", position: "c", sizeLimits: { minWidth: 50, maxWidth: 400 },
      autoLayout: { direction: "horizontal", spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "fixed" } as Node["autoLayout"],
    }),
    inst: node("inst", "instance", "page", {
      name: "Knopf groß", position: "d", transform: [1, 0, 0, 1, 0, 100],
      component: {
        componentId: "btn",
        props: { "p-label": "Speichern", "p-icon": false, "p-swap": "icon2", "unbekannt": true },
        overrides: [
          { path: ["label"], props: { size: { x: 80, y: 20 }, effects: [{ type: "layer-blur", radius: 2, visible: true }], text: { characters: "Speichern", style: { fontFamily: "Inter", fontStyle: "Bold", fontSize: 16 } } as never } },
          { path: ["sym"], props: { stroke: { paints: [solid(BLUE)], weight: 2, align: "center", join: "round", cap: "round" } as Node["stroke"], layoutChild: { grow: 1 }, name: "Symbol neu" } },
          { path: [], props: { opacity: 0.5 } },
          { path: ["box"], props: { size: { x: 300, y: 50 }, layoutGrids: [{ pattern: "grid", visible: true, color: { r: 0, g: 0, b: 0, a: 0.2 }, alignment: "stretch", size: 8, gutter: 0, offset: 0 }] } },
        ],
      },
    }),
    vec: node("vec", "vector", "page", {
      name: "Linie", position: "e", stroke: { paints: [solid()], weight: 1, align: "center", join: "miter", cap: "none" } as Node["stroke"],
      ext: { figma: { vectorData: { paths: [{ windingRule: "NONE", d: "M0 0L10 10" }] } } },
    }),
  };
  return { modelVersion: 3, name: "T", rootId: "root", nodes, paths: {}, variables: {}, variableCollections: {}, styles: {}, assets: {} };
}

describe("Export nach Figma: Overrides und Eigenschaften", () => {
  const bundle = buildFigmaBundle(doc(), new Map());
  const f = (name: string) => {
    const walk = (list: typeof bundle.pages[number]["nodes"]): typeof list[number] | undefined => {
      for (const n of list) { if (n.name === name) return n; const r = n.children && walk(n.children); if (r) return r; }
      return undefined;
    };
    return walk(bundle.pages[0]!.nodes)!;
  };

  it("schreibt Overrides für Größe, Effekte, Kontur, Layout, Name und Wurzel ins Paket", () => {
    expect(f("Knopf groß").overrides).toEqual([
      { path: ["label"], characters: "Speichern", fontName: { family: "Inter", style: "Bold" }, fontSize: 16, width: 80, height: 20, effects: [{ type: "LAYER_BLUR", radius: 2, visible: true }] },
      { path: ["sym"], name: "Symbol neu", strokes: [{ type: "SOLID", color: { r: 0, g: 0, b: 1 }, opacity: 1, visible: true, blendMode: "NORMAL" }], strokeWeight: 2, strokeAlign: "CENTER", strokeJoin: "ROUND", strokeCap: "ROUND", child: { layoutGrow: 1 } },
      { path: [], opacity: 0.5 },
      { path: ["box"], width: 300, height: 50, layoutGrids: [{ pattern: "GRID", sectionSize: 8, visible: true, color: { r: 0, g: 0, b: 0, a: 0.2 } }] },
    ]);
    expect(bundle.warnings.join()).not.toMatch(/Overrides|Eigenschaften/);
    expect(bundle.warnings).toContain("Slots werden als normale Rahmen übertragen");
  });

  it("schreibt Eigenschaften, Bindungen und Werte ins Paket", () => {
    expect(f("Knopf").propertyDefs!.map((d) => [d.name, d.type, d.default])).toEqual([["Beschriftung", "TEXT", "OK"], ["Mit Symbol", "BOOLEAN", true], ["Symbol", "INSTANCE_SWAP", "icon"]]);
    expect(f("Label").propertyRefs).toEqual({ characters: "p-label" });
    expect(f("Icon").propertyRefs).toEqual({ visible: "p-icon", mainComponent: "p-swap" });
    expect(f("Knopf groß").properties).toEqual({ "p-label": "Speichern", "p-icon": false, "p-swap": "icon2" });
  });

  it("überträgt Layout-Raster, Eckenglättung und Seitenverhältnis", () => {
    expect(f("Knopf")).toMatchObject({
      cornerRadius: 8, cornerSmoothing: 0.6, lockAspectRatio: true,
      layoutGrids: [
        { pattern: "COLUMNS", alignment: "STRETCH", gutterSize: 8, count: 4, offset: 4, visible: true, color: { r: 1, g: 0, b: 0, a: 0.1 } },
        { pattern: "ROWS", alignment: "MIN", gutterSize: 2, sectionSize: 10, offset: 0, visible: false },
      ],
    });
    expect(f("Knopf").layoutGrids![1]).not.toHaveProperty("count");
    expect(f("Box").sizeLimits).toEqual({ minWidth: 50, maxWidth: 400 });
  });

  it("überträgt offene Linien aus Figmas Vektornetz", () => {
    expect(f("Linie").vectorPaths).toEqual([{ windingRule: "NONE", data: "M 0 0 L 10 10" }]);
  });

  it("wendet alles im Plugin an", async () => {
    const api = new FakeFigma();
    const report = await importBundle(api as never, JSON.parse(JSON.stringify(bundle)));
    expect(report.warnings.filter((w) => !/Slots/.test(w))).toEqual([]);
    const comp = api.find("Knopf")!, icon2 = api.find("Symbol 2")!;
    const defs = comp.componentPropertyDefinitions as Record<string, { type: string; defaultValue: unknown; preferredValues?: unknown[] }>;
    const key = (name: string) => Object.keys(defs).find((k) => k.startsWith(`${name}#`))!;
    expect(defs[key("Symbol")]).toMatchObject({ type: "INSTANCE_SWAP", defaultValue: api.find("Symbol")!.id, preferredValues: [{ type: "COMPONENT", key: api.find("Symbol")!.key }, { type: "COMPONENT", key: icon2.key }] });
    expect(api.find("Label", comp)!.componentPropertyReferences).toEqual({ characters: key("Beschriftung") });
    expect(api.find("Icon", comp)!.componentPropertyReferences).toEqual({ visible: key("Mit Symbol"), mainComponent: key("Symbol") });
    const inst = api.find("Knopf groß")!;
    expect(inst.componentProperties).toEqual({ [key("Beschriftung")]: "Speichern", [key("Mit Symbol")]: false, [key("Symbol")]: icon2.id });
    expect(inst.opacity).toBe(0.5);
    const label = inst.children.find((c) => c.type === "TEXT")!;
    expect(label).toMatchObject({ characters: "Speichern", fontName: { family: "Inter", style: "Bold" }, fontSize: 16, width: 80, height: 20 });
    expect(label.effects).toEqual([{ type: "LAYER_BLUR", radius: 2, visible: true, blurType: "NORMAL" }]);
    const sym = inst.children.find((c) => c.type === "INSTANCE")!;
    expect(sym).toMatchObject({ name: "Symbol neu", strokeWeight: 2, strokeAlign: "CENTER", strokeJoin: "ROUND", layoutGrow: 1 });
    expect(api.loadedFonts).toContain("Inter Bold");
    // „Hug“ bleibt „Hug“: nur die feste Höhe wird übernommen
    expect(inst.children.find((c) => c.name === "Box")).toMatchObject({ width: 100, height: 50, primaryAxisSizingMode: "AUTO" });
    expect(comp).toMatchObject({ cornerSmoothing: 0.6, targetAspectRatio: { x: 100, y: 40 } });
    expect(comp.layoutGrids[1]).toMatchObject({ pattern: "ROWS", count: Infinity, sectionSize: 10 });
    expect(inst.children.find((c) => c.name === "Box")!.layoutGrids).toEqual([{ pattern: "GRID", sectionSize: 8, visible: true, color: { r: 0, g: 0, b: 0, a: 0.2 } }]);
    expect(api.find("Box", comp)).toMatchObject({ minWidth: 50, maxWidth: 400, maxHeight: null });
    expect(api.find("Linie")!.vectorPaths).toEqual([{ windingRule: "NONE", data: "M 0 0 L 10 10" }]);
  });
});
