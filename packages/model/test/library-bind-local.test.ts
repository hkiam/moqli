import { describe, expect, it } from "vitest";
import { bindLocalVariables, buildLibrary, libraryPrefix, matchLocalVariables, withLibraryImport, type MoqliDocument, type Node, type Paint } from "../src/index.ts";

const solid = (variableId?: string): Paint => ({ type: "solid", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[], extra: Partial<MoqliDocument> = {}): MoqliDocument =>
  ({ modelVersion: 1, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {}, ...extra });
const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 1 });
const WHITE = rgb(1, 1, 1), INK = rgb(0.141, 0.141, 0.141);

// Bibliothek: Grundwerte + Rollen mit Light/Dark
const LIB = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const lib = docOf([node("0:0", "document", null), node("0:1", "page", "0:0")], {
  variableCollections: {
    g: { id: "g", name: "Global", modes: [{ id: "gv", name: "Value" }] },
    m: { id: "m", name: "Mode", modes: [{ id: "L", name: "Light" }, { id: "D", name: "Dark" }], defaultModeId: "L" },
  },
  variables: {
    white: { id: "white", name: "Colors/White", collectionId: "g", type: "color", valuesByMode: { gv: WHITE } },
    ink: { id: "ink", name: "Colors/Grey-14", collectionId: "g", type: "color", valuesByMode: { gv: INK } },
    fg1: { id: "fg1", name: "Neutral/Foreground/1/Rest", collectionId: "m", type: "color", valuesByMode: { L: { alias: "ink" }, D: { alias: "white" } } },
    bg1: { id: "bg1", name: "Neutral/Background/1/Rest", collectionId: "m", type: "color", valuesByMode: { L: { alias: "white" }, D: { alias: "ink" } } },
    gap: { id: "gap", name: "Spacing/M", collectionId: "g", type: "number", valuesByMode: { gv: 12 } },
  },
});
const snap = buildLibrary(lib, LIB, "Basis", 6);

// Datei mit lokalen Kopien aus einem anderen Kit (andere Collection- und Mode-IDs)
const file = () => docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("card", "frame", "0:1", { fills: [solid("x:bg1")], variableModes: { xm: "xD" } }),
  node("title", "text", "card", { fills: [solid("x:fg1")], text: { characters: "Hallo", style: {} as never, autoResize: "none", runs: [{ start: 0, end: 2, fills: [solid("x:fg1")] }] } }),
  node("odd", "rectangle", "card", { fills: [solid("x:odd")] }),
], {
  variableCollections: {
    xm: { id: "xm", name: "Color", modes: [{ id: "xL", name: "Light" }, { id: "xD", name: "Dark" }] },
    xg: { id: "xg", name: "Global tokens", modes: [{ id: "xv", name: "Wert" }] },
  },
  variables: {
    "x:white": { id: "x:white", name: "Colors/White", collectionId: "xg", type: "color", valuesByMode: { xv: WHITE } },
    "x:ink": { id: "x:ink", name: "Colors/Grey-14", collectionId: "xg", type: "color", valuesByMode: { xv: rgb(0.1412, 0.1412, 0.1412) } },
    "x:fg1": { id: "x:fg1", name: "Neutral/Foreground/1/Rest", collectionId: "xm", type: "color", valuesByMode: { xL: { alias: "x:ink" }, xD: { alias: "x:white" } } },
    // gleicher Name, aber im Dunkelmodus anders → bleibt lokal
    "x:bg1": { id: "x:bg1", name: "Neutral/Background/1/Rest", collectionId: "xm", type: "color", valuesByMode: { xL: { alias: "x:white" }, xD: rgb(0, 0, 0) } },
    "x:odd": { id: "x:odd", name: "Eigene/Farbe", collectionId: "xm", type: "color", valuesByMode: { xL: WHITE, xD: WHITE } },
  },
});

describe("Lokale Variablen an eine Bibliothek anbinden", () => {
  it("ordnet nur gleichnamige Variablen mit gleichen Werten in jedem Mode zu", () => {
    const m = matchLocalVariables(file(), snap);
    expect([...m.variables].map(([id, v]) => [id, v.id]).sort()).toEqual([["x:fg1", "fg1"], ["x:ink", "ink"], ["x:white", "white"]]);
    expect(m.mismatched).toEqual([expect.objectContaining({ id: "x:bg1", mode: "Dark" })]);
    expect(m.unmatched.map((u) => u.name)).toEqual(["Eigene/Farbe"]);
  });

  it("hängt Bindungen und Aliase um, entfernt die Kopien und nimmt den Mode je Ebene mit", () => {
    const d = file();
    const r = bindLocalVariables(d, snap);
    const pre = libraryPrefix(LIB);
    const after = withLibraryImport(d, r);
    for (const id of r.dropVariables) delete after.variables[id];
    for (const id of r.dropCollections) delete after.variableCollections[id];
    expect(after.nodes["title"]!.fills[0]).toMatchObject({ variable: { variableId: `${pre}fg1` } });
    expect(after.nodes["title"]!.text!.runs![0]!.fills![0]).toMatchObject({ variable: { variableId: `${pre}fg1` } });
    // nicht zugeordnete bleiben lokal, ihre Aliase zeigen jetzt auf die Bibliothek
    expect(after.nodes["card"]!.fills[0]).toMatchObject({ variable: { variableId: "x:bg1" } });
    expect(after.variables["x:bg1"]!.valuesByMode["xL"]).toEqual({ alias: `${pre}white` });
    expect(after.variables[`${pre}fg1`]).toMatchObject({ library: { id: LIB } });
    expect(r.dropVariables.sort()).toEqual(["x:fg1", "x:ink", "x:white"]);
    // „Global tokens“ ist ganz ersetzt, „Color“ hat noch eigene Variablen
    expect(r.dropCollections).toEqual(["xg"]);
    // „Color“ bleibt (eigene Variablen) → Mode gilt für beide Collections
    expect(after.nodes["card"]!.variableModes).toEqual({ xm: "xD", [`${pre}m`]: "D" });
  });

  it("nimmt den Mode je Ebene mit, wenn die lokale Collection ganz in eine Bibliotheks-Collection geht", () => {
    const d = file();
    delete d.variables["x:bg1"]; delete d.variables["x:odd"];
    d.nodes["card"] = { ...d.nodes["card"]!, fills: [] };
    d.nodes["odd"] = { ...d.nodes["odd"]!, fills: [] };
    const r = bindLocalVariables(d, snap);
    const pre = libraryPrefix(LIB);
    expect(r.nodes.find((n) => n.id === "card")!.variableModes).toEqual({ [`${pre}m`]: "D" });
    expect(r.dropCollections.sort()).toEqual(["xg", "xm"]);
  });
});
