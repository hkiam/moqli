import { describe, expect, it } from "vitest";
import { applyModes, cleanVariableModes, inheritedModes, modePainter, NO_MODES, colorModeCollections, type Color, type MoqliDocument, type Node, type Paint } from "../src/index.ts";

const col = (r: number): Color => ({ r, g: 0, b: 0, a: 1 });
const fill = (variableId?: string): Paint => ({ type: "solid", color: col(0.5), opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const node = (id: string, fills: Paint[], extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId: "p", position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills, effects: [], clipsContent: false, isMask: false, ...extra,
});

const doc: MoqliDocument = {
  modelVersion: 0, name: "T", rootId: "p", paths: {}, assets: {},
  nodes: {
    a: node("a", [fill("sem")]),
    b: node("b", [fill("prim")]),
    c: node("c", [fill()]),
    i: node("i", [], { type: "instance", component: { componentId: "x", overrides: [{ path: ["k"], props: { fills: [fill("sem")] } }] } }),
  },
  variableCollections: {
    S: { id: "S", name: "Theme", modes: [{ id: "light", name: "Light" }, { id: "dark", name: "Dark" }], defaultModeId: "light" },
    P: { id: "P", name: "Primitives", modes: [{ id: "m", name: "Value" }] },
  },
  variables: {
    sem: { id: "sem", name: "Surface", collectionId: "S", type: "color", valuesByMode: { light: { alias: "white" }, dark: { alias: "black" } } },
    prim: { id: "prim", name: "Red", collectionId: "P", type: "color", valuesByMode: { m: col(1) } },
    white: { id: "white", name: "White", collectionId: "P", type: "color", valuesByMode: { m: col(0.9) } },
    black: { id: "black", name: "Black", collectionId: "P", type: "color", valuesByMode: { m: col(0.1) } },
  },
};

describe("Variablen-Modes", () => {
  it("ersetzt gebundene Farben über Alias-Ketten, lässt den Rest unverändert", () => {
    const d = applyModes(doc, { S: "dark" });
    expect((d.nodes.a!.fills[0] as { color: Color }).color.r).toBe(0.1);
    expect(d.nodes.b).toBe(doc.nodes.b); // Primitive ohne gewählte Collection bleibt
    expect(d.nodes.c).toBe(doc.nodes.c);
    expect((d.nodes.i!.component!.overrides[0]!.props.fills![0] as { color: Color }).color.r).toBe(0.1);
    expect((applyModes(doc, { S: "light" }).nodes.a!.fills[0] as { color: Color }).color.r).toBe(0.9);
  });

  it("nennt nur Collections mit Modes, die Farben steuern", () => {
    expect(colorModeCollections(doc)).toEqual(["S"]);
  });

  it("ohne Auswahl: dasselbe Dokument", () => {
    expect(applyModes(doc, {})).toBe(doc);
  });
});

describe("Variablen-Modes an Ebenen", () => {
  const tree: MoqliDocument = {
    ...doc,
    nodes: {
      ...doc.nodes,
      p: node("p", [], { type: "page", parentId: null as unknown as string, variableModes: { S: "dark" } }),
      f: node("f", [], { type: "frame", parentId: "p", variableModes: { S: "light" } }),
      g: node("g", [fill("sem")], { parentId: "f" }),
      h: node("h", [fill("sem")], { type: "frame", parentId: "p" }),
    },
  };

  it("erbt von Seite und Vorfahren, der nächste gewinnt", () => {
    expect(inheritedModes(tree, "g")).toEqual({ S: "light" });
    expect(inheritedModes(tree, "h")).toEqual({ S: "dark" });
    expect(inheritedModes(tree, "a")).toEqual({ S: "dark" }); // „a“ hängt direkt an der Seite
    expect(inheritedModes(doc, "a")).toBe(NO_MODES);
    expect(inheritedModes(tree, undefined)).toBe(NO_MODES);
  });

  it("färbt einzelne Knoten um und meldet „unverändert“ ohne Bindung", () => {
    const dark = modePainter(tree, { S: "dark" });
    expect((dark(tree.nodes.g!)!.fills[0] as { color: Color }).color.r).toBe(0.1);
    expect(dark(tree.nodes.c!)).toBeUndefined();
    expect(dark(tree.nodes.b!)).toBeUndefined();
  });

  it("bereinigt unbekannte Collections und Modes", () => {
    expect(cleanVariableModes(doc, { S: "dark", X: "y", P: "nope" })).toEqual({ S: "dark" });
    expect(cleanVariableModes(doc, { X: "y" })).toBeUndefined();
    expect(cleanVariableModes(doc, undefined)).toBeUndefined();
  });
});

