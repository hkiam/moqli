import { describe, expect, it } from "vitest";
import { findByAddress, fixStaleVariablePaints, type Color, type MoqliDocument, type Node, type Paint } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const solid = (r: number, g: number, b: number, a = 1, variableId?: string): Paint => ({ type: "solid", color: { r, g, b, a }, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const doc = (nodes: Node[], extra: Partial<MoqliDocument> = {}): MoqliDocument => ({
  modelVersion: 2, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: Object.fromEntries([node("d", "document", null), node("p", "page", "d"), ...nodes].map((n) => [n.id, n])), ...extra,
} as MoqliDocument);

describe("Darstellungstreue", () => {
  it("getauschte Instanz übernimmt Füllung der neuen Variante, eigene Änderungen bleiben", () => {
    const rest = solid(1, 1, 1, 0), pressed = solid(0.88, 0.88, 0.88);
    const d = doc([
      node("rest", "component", "p", { fills: [rest] }),
      node("press", "component", "p", { fills: [pressed] }),
      node("list", "component", "p"),
      node("a", "instance", "list", { fills: [rest], component: { componentId: "rest", overrides: [] } }),
      node("b", "instance", "list", { fills: [solid(1, 0, 0)], component: { componentId: "rest", overrides: [] } }), // eigene Füllung
      node("i", "instance", "p", { component: { componentId: "list", overrides: [
        { path: ["a"], props: { swapComponentId: "press" } },
        { path: ["b"], props: { swapComponentId: "press" } },
      ] } }),
    ]);
    expect(findByAddress(d, "i;a")!.node.fills).toEqual([pressed]);
    expect(findByAddress(d, "i;b")!.node.fills).toEqual([solid(1, 0, 0)]);
  });

  it("korrigiert veraltete Farben an Variablen, lässt Mode-Werte stehen", () => {
    const white0: Color = { r: 1, g: 1, b: 1, a: 0 }, dark: Color = { r: 0.1, g: 0.1, b: 0.1, a: 1 };
    const d = doc([
      node("x", "rectangle", "p", { fills: [solid(1, 1, 1, 1, "sem")] }),        // veraltet: Weiß statt transparent
      node("y", "rectangle", "p", { fills: [solid(0.1, 0.1, 0.1, 1, "sem")] }),  // Wert des dunklen Modes
      node("z", "rectangle", "p", { fills: [solid(0, 0, 1)] }),                  // ungebunden
    ], {
      variableCollections: {
        g: { id: "g", name: "Global", modes: [{ id: "v", name: "Wert" }] },
        m: { id: "m", name: "Mode", modes: [{ id: "l", name: "Light" }, { id: "k", name: "Dark" }] },
      } as unknown as MoqliDocument["variableCollections"],
      variables: {
        w0: { id: "w0", name: "White/0", type: "color", collectionId: "g", valuesByMode: { v: white0 } },
        sem: { id: "sem", name: "Background/Subtle", type: "color", collectionId: "m", valuesByMode: { l: { alias: "w0" }, k: dark } },
      } as unknown as MoqliDocument["variables"],
    });
    const { doc: out, changed } = fixStaleVariablePaints(d);
    expect(changed).toBe(1);
    expect((out.nodes.x!.fills[0] as Extract<Paint, { type: "solid" }>).color).toEqual(white0);
    expect(out.nodes.y).toBe(d.nodes.y);
    expect(out.nodes.z).toBe(d.nodes.z);
  });
});
