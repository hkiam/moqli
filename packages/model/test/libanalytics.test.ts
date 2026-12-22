import { describe, expect, it } from "vitest";
import { buildChildIndex, buildLibrary, detachInstance, importFromLibrary, libraryDocStats, libraryPrefix, withLibraryImport, type MoqliDocument, type Node, type Paint } from "../src/index.ts";

const solid = (variableId?: string): Paint => ({ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[], extra: Partial<MoqliDocument> = {}): MoqliDocument =>
  ({ modelVersion: 1, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {}, ...extra });

const LIB = "11111111-2222-3333-4444-555555555555";
const pre = libraryPrefix(LIB);
const lib = docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("btn", "component", "0:1", { name: "Button", fills: [solid("brand")], styleRefs: { fill: "s" } }),
  node("btn-t", "text", "btn"),
], {
  variables: { brand: { id: "brand", name: "Marke", collectionId: "c", type: "color", valuesByMode: { m: { r: 1, g: 0, b: 0, a: 1 } } }, gap: { id: "gap", name: "Abstand", collectionId: "c", type: "number", valuesByMode: { m: 8 } } },
  variableCollections: { c: { id: "c", name: "Tokens", modes: [{ id: "m", name: "Standard" }] } },
  styles: { s: { id: "s", name: "Fläche", type: "paint", paints: [solid()] }, t: { id: "t", name: "Rand", type: "paint", paints: [solid()] } },
});
const snap = buildLibrary(lib, LIB, "Kit", 1);

function file(): MoqliDocument {
  const base = docOf([node("0:0", "document", null), node("0:1", "page", "0:0")]);
  const d = withLibraryImport(base, importFromLibrary(base, snap, { components: [`${LIB}:btn`], styles: ["s", "t"], variables: ["brand", "gap"] }));
  d.nodes["i1"] = node("i1", "instance", "0:1", { component: { componentId: `${pre}btn`, overrides: [] } });
  d.nodes["i2"] = node("i2", "instance", "0:1", { component: { componentId: `${pre}btn`, overrides: [] } });
  d.nodes["box"] = node("box", "frame", "0:1", { fills: [solid(`${pre}brand`)], styleRefs: { fill: `${pre}s` }, bindings: { itemSpacing: `${pre}gap` } as Node["bindings"] });
  d.nodes["box2"] = node("box2", "rectangle", "0:1", { fills: [solid(`${pre}brand`)] });
  return d;
}

describe("Bibliotheksanalyse je Datei (Welle 9.4)", () => {
  it("zählt Instanzen, Stil- und Variablenverweise außerhalb der Bibliothekskopien", () => {
    const s = libraryDocStats(file(), LIB);
    expect(s.components).toEqual([{ key: `${LIB}:btn`, name: "Button", uses: 2 }]);
    // Kopie des Buttons verweist selbst auf Stil und Variable – zählt nicht
    expect(s.styles).toEqual([{ key: "s", name: "Fläche", uses: 1 }, { key: "t", name: "Rand", uses: 0 }]);
    expect(s.variables).toEqual([{ key: "brand", name: "Marke", uses: 2 }, { key: "gap", name: "Abstand", uses: 1 }]);
    expect(s.detached).toEqual([]);
  });

  it("merkt sich beim Ablösen die Bibliothekskomponente und zählt die Abkopplung", () => {
    const d = file();
    let n = 0;
    const e = detachInstance(d, "i1", buildChildIndex(d), () => `new${n++}`);
    if (typeof e === "string") throw new Error(e);
    expect(e.updated["i1"]!.detachedFrom).toMatchObject({ componentId: `${pre}btn`, name: "Button", library: { id: LIB, key: `${LIB}:btn` } });
    const after: MoqliDocument = { ...d, nodes: { ...d.nodes, i1: { ...d.nodes["i1"]!, ...e.updated["i1"] } as Node } };
    for (const c of e.created) after.nodes[c.id] = c;
    const s = libraryDocStats(after, LIB);
    expect(s.components[0]!.uses).toBe(1);
    expect(s.detached).toMatchObject([{ nodeId: "i1", component: "Button", key: `${LIB}:btn` }]);
    // andere Bibliothek: nichts
    expect(libraryDocStats(after, "andere").detached).toEqual([]);
  });

  it("lokale Komponenten bekommen keine Herkunft beim Ablösen", () => {
    const d = docOf([node("0:0", "document", null), node("0:1", "page", "0:0"), node("c", "component", "0:1"), node("i", "instance", "0:1", { component: { componentId: "c", overrides: [] } })]);
    const e = detachInstance(d, "i", buildChildIndex(d), () => "x");
    if (typeof e === "string") throw new Error(e);
    expect("detachedFrom" in e.updated["i"]!).toBe(false);
  });
});
