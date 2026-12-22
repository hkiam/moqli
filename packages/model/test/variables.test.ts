import { describe, expect, it } from "vitest";
import { colorBindingChanges, defaultModes, fromYDoc, resolveVariableValue, setTableEntries, toYDoc, variableUses, type MoqliDocument, type Node } from "../src/index.ts";

const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 };
const node = (id: string, extra: Partial<Node>): Node => ({
  id, type: "rectangle", name: id, parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 1, y: 1 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc: MoqliDocument = {
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {},
  variableCollections: {
    prim: { id: "prim", name: "Primitive", modes: [{ id: "pm", name: "Wert" }] },
    sem: { id: "sem", name: "Semantik", modes: [{ id: "light", name: "Hell" }, { id: "dark", name: "Dunkel" }], defaultModeId: "light" },
  },
  variables: {
    r: { id: "r", name: "rot", collectionId: "prim", type: "color", valuesByMode: { pm: red } },
    b: { id: "b", name: "blau", collectionId: "prim", type: "color", valuesByMode: { pm: blue } },
    accent: { id: "accent", name: "akzent", collectionId: "sem", type: "color", valuesByMode: { light: { alias: "r" }, dark: { alias: "b" } } },
    gap: { id: "gap", name: "abstand", collectionId: "prim", type: "number", valuesByMode: { pm: 8 } },
  },
  nodes: {
    n: node("n", { fills: [{ type: "solid", color: blue, opacity: 1, visible: true, blendMode: "normal", variable: { variableId: "accent" } }] }),
  },
};

describe("Variablen bearbeiten", () => {
  it("löst Werte in Modes und über Aliase auf", () => {
    expect(defaultModes(doc)).toEqual({ prim: "pm", sem: "light" });
    expect(resolveVariableValue(doc, "accent")).toEqual(red);
    expect(resolveVariableValue(doc, "accent", "dark")).toEqual(blue);
    expect(resolveVariableValue(doc, "gap")).toBe(8);
  });

  it("zieht gebundene Farben nach und zählt Verwendungen", () => {
    expect(colorBindingChanges(doc)).toEqual({ n: { fills: [{ ...doc.nodes.n!.fills[0]!, color: red }] } });
    const fixed = { ...doc, nodes: { n: { ...doc.nodes.n!, fills: [{ ...doc.nodes.n!.fills[0]!, color: red }] as Node["fills"] } } };
    expect(colorBindingChanges(fixed)).toEqual({});
    expect(variableUses(doc, "accent")).toEqual({ paints: 1, aliases: 0, numbers: 0, styles: 0 });
    expect(variableUses(doc, "r")).toEqual({ paints: 0, aliases: 1, numbers: 0, styles: 0 });
  });

  it("schreibt Tabelleneinträge ins Live-Dokument", () => {
    const yd = toYDoc(doc);
    setTableEntries(yd, "variables", { gap: { ...doc.variables.gap!, valuesByMode: { pm: 12 } }, b: undefined });
    const d = fromYDoc(yd);
    expect(d.variables.gap!.valuesByMode.pm).toBe(12);
    expect(d.variables.b).toBeUndefined();
  });
});

describe("Reihenfolge und Gruppen von Variablen", () => {
  it("sortiert nach Position, sonst natürlich nach Name", async () => {
    const { compareByPosition } = await import("../src/index.ts");
    const names = (l: { name: string; position?: string }[]) => [...l].sort(compareByPosition).map((x) => x.name);
    expect(names([{ name: "Black/10" }, { name: "Black/5" }, { name: "Black/50" }])).toEqual(["Black/5", "Black/10", "Black/50"]);
    expect(names([{ name: "b", position: "!" }, { name: "a" }, { name: "c", position: " " }])).toEqual(["c", "b", "a"]);
  });

  it("baut den Gruppenbaum in der Folge des ersten Vorkommens", async () => {
    const { variableGroups } = await import("../src/index.ts");
    const groups = variableGroups([{ name: "Colors/Alpha/Black/0" }, { name: "Colors/Neutral/White" }, { name: "Colors/Alpha/White/0" }, { name: "Size/20" }, { name: "Einzeln" }]);
    expect(groups.map((x) => `${"  ".repeat(x.depth)}${x.name} ${x.count}`)).toEqual([
      "Colors 3", "  Alpha 2", "    Black 1", "    White 1", "  Neutral 1", "Size 1",
    ]);
  });
});

describe("Gruppierte Reihenfolge", () => {
  it("hält Gruppen zusammen, ungruppierte zuerst", async () => {
    const { groupedVariables } = await import("../src/index.ts");
    const list = ["A/500", "B/50", "A/50", "Solo", "B/40"].map((name) => ({ name }));
    expect(groupedVariables(list).map((x) => x.name)).toEqual(["Solo", "A/500", "A/50", "B/50", "B/40"]);
  });
});
