import { describe, expect, it } from "vitest";
import { applyModes, collectionFamily, colorModeCollections, extendCollection, importFromLibrary, modeValue, resolveVariableNumber, resolveVariableValue, selectableModes, setVariableOverride, syncExtensionModes, type LibrarySnapshot, type MoqliDocument, type Node, type VariableCollection } from "../src/index.ts";

const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 }, green = { r: 0, g: 1, b: 0, a: 1 };
const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, ...extra,
}) as Node;

let k = 0;
const ids = () => `m${++k}`;
const sem: VariableCollection = { id: "sem", name: "Semantik", modes: [{ id: "hell", name: "Hell" }, { id: "dunkel", name: "Dunkel" }], defaultModeId: "hell" };
const brandB = setVariableOverride(extendCollection(sem, "b", "Marke B", ids), "accent", "", undefined);
const bHell = brandB.modes.find((m) => m.parentModeId === "hell")!.id;
const bDunkel = brandB.modes.find((m) => m.parentModeId === "dunkel")!.id;

const base = {
  modelVersion: 1, name: "", rootId: "p", paths: {}, styles: {}, assets: {},
  nodes: { n: node("n", { fills: [{ type: "solid", color: red, opacity: 1, visible: true, blendMode: "normal", variable: { variableId: "accent" } }] }) },
  variables: {
    accent: { id: "accent", name: "accent", type: "color", collectionId: "sem", valuesByMode: { hell: red, dunkel: blue } },
    gap: { id: "gap", name: "gap", type: "number", collectionId: "sem", valuesByMode: { hell: 8, dunkel: 8 } },
  },
  variableCollections: { sem, b: setVariableOverride(setVariableOverride(brandB, "accent", bHell, green), "gap", bDunkel, 12) },
} as unknown as MoqliDocument;

describe("Erweiterte Collections", () => {
  it("erbt Modes und überschreibt Werte", () => {
    expect(brandB.extends).toBe("sem");
    expect(brandB.modes.map((m) => m.name)).toEqual(["Hell", "Dunkel"]);
    expect(brandB.defaultModeId).toBe(bHell);
    const v = base.variables.accent!;
    expect(modeValue(base, v, bHell)).toEqual(green);       // überschrieben
    expect(modeValue(base, v, bDunkel)).toEqual(blue);      // geerbt aus Dunkel
    expect(modeValue(base, v, "fremd")).toBeUndefined();
    expect(resolveVariableValue(base, "accent", bHell)).toEqual(green);
    expect(resolveVariableNumber(base, "gap", { sem: bDunkel })).toBe(12);
    expect(resolveVariableNumber(base, "gap", { sem: bHell })).toBe(8);
  });

  it("Marken-Modes sind in der Mode-Auswahl wählbar", () => {
    expect(selectableModes(base, "sem").map((m) => m.name)).toEqual(["Hell", "Dunkel", "Marke B / Hell", "Marke B / Dunkel"]);
    expect(colorModeCollections(base)).toEqual(["sem"]);
    const d = applyModes(base, { sem: bHell });
    expect(d.nodes.n!.fills[0]).toMatchObject({ color: green });
  });

  it("folgt Mode-Änderungen der Eltern und löscht mit", () => {
    const parent = { ...sem, modes: [...sem.modes.filter((m) => m.id !== "dunkel"), { id: "kontrast", name: "Kontrast" }] };
    const synced = syncExtensionModes(parent, base.variableCollections.b!, ids);
    expect(synced.modes.map((m) => [m.name, m.parentModeId])).toEqual([["Hell", "hell"], ["Kontrast", "kontrast"]]);
    expect(synced.modes[0]!.id).toBe(bHell);
    expect(synced.overrides).toEqual({ accent: { [bHell]: green } }); // Überschreibung im entfernten Mode fällt weg
    expect(collectionFamily(base, "sem")).toEqual(["sem", "b"]);
    expect(setVariableOverride(base.variableCollections.b!, "accent", bHell, undefined).overrides).toEqual({ gap: { [bDunkel]: 12 } });
  });

  it("kommt mit aus einer Bibliothek", () => {
    const snap = { libraryId: "lib", name: "Lib", version: 1, components: [], styles: [], variables: Object.values(base.variables), collections: Object.values(base.variableCollections), paths: {}, assets: {} } as unknown as LibrarySnapshot;
    const doc = { ...base, nodes: {}, variables: {}, variableCollections: {} } as unknown as MoqliDocument;
    const imp = importFromLibrary(doc, snap, { components: [], styles: [], variables: ["accent"] });
    const cols = Object.values(imp.collections);
    const ext = cols.find((c) => c.extends)!;
    expect(ext.extends).toBe(cols.find((c) => !c.extends)!.id);
    expect(Object.keys(ext.overrides!)).toEqual([Object.keys(imp.variables)[0]]);
  });
});
