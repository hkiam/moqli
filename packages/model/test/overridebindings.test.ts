/**
 * Variablen-Bindungen in Instanz-Overrides: Auflösen, Nachziehen bei Variablenänderung, Texte in Instanzen finden;
 * Konturstärke je Seite als bindbares Feld.
 */
import { describe, expect, it } from "vitest";
import { defaultModes, instanceTextAddresses, staleBindingVariables, syncBindingPatch, numberFieldPatch, responsivePatch, numberFieldValue, overrideBindingChanges, resolveTree, type MoqliDocument, type Node } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;

const al = { direction: "horizontal", spacing: 4, padding: { top: 2, right: 8, bottom: 2, left: 8 }, primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "hug", wrap: false } as Node["autoLayout"];
const style = { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, lineHeight: { value: 20, unit: "px" as const }, letterSpacing: { value: 0, unit: "px" as const } };

function doc(overrides: NonNullable<Node["component"]>["overrides"]): MoqliDocument {
  const nodes: Record<string, Node> = {
    "0:0": base("0:0", "document", ""),
    p: base("p", "page", "0:0"),
    comp: base("comp", "component", "p"),
    box: base("box", "frame", "comp", { autoLayout: al, bindings: { paddingLeft: "s8" } }),
    label: base("label", "text", "box", { text: { characters: "OK", autoResize: "width-and-height", style }, bindings: { fontFamily: "fam" } }),
    inst: base("inst", "instance", "p", {
      component: { componentId: "comp", overrides },
      derived: { instance: [{ path: ["box", "label"], props: { derived: { text: { layoutSize: { x: 10, y: 10 }, glyphs: [] } } } }] },
    }),
  };
  return {
    modelVersion: 1, name: "", rootId: "0:0", nodes, paths: {}, assets: {},
    variableCollections: { c: { id: "c", name: "Tokens", modes: [{ id: "m", name: "Wert" }] } },
    variables: {
      s8: { id: "s8", name: "Spacing/8", collectionId: "c", type: "number", valuesByMode: { m: 8 } },
      s12: { id: "s12", name: "Spacing/12", collectionId: "c", type: "number", valuesByMode: { m: 12 } },
      fam: { id: "fam", name: "Font family/Base", collectionId: "c", type: "string", valuesByMode: { m: "Segoe UI" } },
      show: { id: "show", name: "Show", collectionId: "c", type: "boolean", valuesByMode: { m: false } },
    },
  };
}

describe("Bindungen in Instanz-Overrides", () => {
  it("Prüfregel stale-binding: Zahlen- und Sichtbarkeitsbindungen in Overrides (Strang AC)", () => {
    // Zahl: Override gebunden an Spacing/12, gespeichert 8 – veraltet
    const num = doc([{ path: ["box"], props: { bindings: { paddingRight: "s12" }, autoLayout: { padding: { top: 2, right: 8, bottom: 2, left: 8 } } } }]);
    expect(staleBindingVariables(num, num.nodes["inst"]!)).toEqual(["s12"]);
    // Sichtbarkeit: an „Show“ (false) gebunden, aber sichtbar
    const vis = doc([{ path: ["box"], props: { visibleVariable: "show", visible: true } }]);
    expect(staleBindingVariables(vis, vis.nodes["inst"]!)).toEqual(["show"]);
    // Abgleich (Korrektur „Mit den Variablen abgleichen“) bringt beide auf den Wert der Variable – danach nichts mehr
    for (const d of [num, vis]) {
      const p = syncBindingPatch(d, d.nodes["inst"]!);
      expect(p?.component, "Overrides abgeglichen").toBeDefined();
      const fixed = { ...d, nodes: { ...d.nodes, inst: { ...d.nodes["inst"]!, ...p } } };
      expect(staleBindingVariables(fixed, fixed.nodes["inst"]!)).toEqual([]);
      expect(syncBindingPatch(fixed, fixed.nodes["inst"]!)).toBeUndefined();
    }
    // passende Werte: kein Befund
    const ok = doc([{ path: ["box"], props: { bindings: { paddingRight: "s12" }, autoLayout: { padding: { top: 2, right: 12, bottom: 2, left: 8 } } } }, { path: ["box", "label"], props: { visibleVariable: "show", visible: false } }]);
    expect(staleBindingVariables(ok, ok.nodes["inst"]!)).toEqual([]);
    expect(syncBindingPatch(ok, ok.nodes["inst"]!)).toBeUndefined();
  });

  it("ergänzen beim Auflösen die Bindungen der Komponente", () => {
    const d = doc([{ path: ["box"], props: { bindings: { paddingRight: "s12" } } }]);
    const tree = resolveTree(d, "inst")!;
    expect(tree.children[0]!.node.bindings).toEqual({ paddingLeft: "s8", paddingRight: "s12" });
  });

  it("ziehen Werte als Override nach (Zahl, Schrift, Sichtbarkeit), Texte zum Neusatz", () => {
    const d = doc([
      { path: ["box"], props: { bindings: { paddingRight: "s12" } } },
      { path: ["box", "label"], props: { bindings: { fontFamily: "fam" }, visibleVariable: "show" } },
    ]);
    const r = overrideBindingChanges(d);
    const ov = r.nodes["inst"]!.component!.overrides;
    expect(ov.find((o) => o.path.join("/") === "box")!.props.autoLayout).toEqual({ padding: { top: 2, right: 12, bottom: 2, left: 8 } });
    const lbl = ov.find((o) => o.path.join("/") === "box/label")!.props;
    expect(lbl.textStyle).toMatchObject({ fontFamily: "Segoe UI" });
    expect(lbl.visible).toBe(false);
    expect(r.texts).toEqual(["inst;box/label"]);
    expect(r.layout).toBe(true);
    // stimmt alles, gibt es nichts zu tun
    const again = { ...d, nodes: { ...d.nodes, inst: { ...d.nodes["inst"]!, ...r.nodes["inst"] } } };
    expect(overrideBindingChanges(again).nodes).toEqual({});
  });

  it("folgen getauschten Instanzen auf dem Pfad", () => {
    const d = doc([]);
    d.nodes["comp2"] = base("comp2", "component", "p");
    d.nodes["label2"] = base("label2", "text", "comp2", { text: { characters: "B", autoResize: "width-and-height", style } });
    d.nodes["outer"] = base("outer", "component", "p");
    d.nodes["inner"] = base("inner", "instance", "outer", { component: { componentId: "comp", overrides: [] } });
    d.nodes["inst2"] = base("inst2", "instance", "p", {
      component: { componentId: "outer", overrides: [
        { path: ["inner"], props: { swapComponentId: "comp2" } },
        { path: ["inner", "label2"], props: { bindings: { fontFamily: "fam" } } },
      ] },
    });
    const r = overrideBindingChanges(d);
    const lbl = r.nodes["inst2"]!.component!.overrides.find((o) => o.path.join("/") === "inner/label2" && o.props.textStyle)!;
    expect(lbl.props.textStyle).toMatchObject({ fontFamily: "Segoe UI" });
  });

  it("findet Texte in Instanzen, deren Glyphen von geänderten Ebenen stammen", () => {
    expect(instanceTextAddresses(doc([]), new Set(["label"]))).toEqual(["inst;box/label"]);
    expect(instanceTextAddresses(doc([]), new Set(["box"]))).toEqual([]);
  });
});

describe("Konturstärke je Seite", () => {
  it("liest und setzt eine Seite, die Gesamtstärke folgt dem Maximum", () => {
    const n = base("r", "rectangle", "p", { stroke: { paints: [], weight: 1, align: "inside", join: "miter", cap: "none" } });
    expect(numberFieldValue(n, "strokeBottom")).toBe(1);
    const p = numberFieldPatch(n, "strokeBottom", 3)!;
    expect(p.stroke).toMatchObject({ weight: 3, sides: { top: 1, right: 1, bottom: 3, left: 1 } });
    expect(numberFieldValue({ ...n, ...p }, "strokeBottom")).toBe(3);
  });

  it("bleibt erhalten, wenn sich zugleich die Konturfarbe ändert", () => {
    const d = doc([]);
    d.variables["w"] = { id: "w", name: "Stroke/2", collectionId: "c", type: "number", valuesByMode: { m: 2 } };
    d.variables["col"] = { id: "col", name: "Line", collectionId: "c", type: "color", valuesByMode: { m: { r: 1, g: 0, b: 0, a: 1 } } };
    const paint = { type: "solid", visible: true, opacity: 1, blendMode: "normal", color: { r: 0, g: 0, b: 0, a: 1 }, variable: { variableId: "col" } } as const;
    const n = base("r", "rectangle", "p", { stroke: { paints: [paint], weight: 1, align: "inside", join: "miter", cap: "none" }, bindings: { strokeBottom: "w" } });
    const r = responsivePatch(d, n, defaultModes(d))!;
    expect(r.patch.stroke).toMatchObject({ weight: 2, sides: { bottom: 2 }, paints: [{ color: { r: 1 } }] });
    expect(r.layout).toBe(false);
  });
});
