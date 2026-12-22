import { describe, expect, it } from "vitest";
import { buildChildIndex, instanceInPlace, resolveTree, type MoqliDocument, type Node } from "@moqli/model";
import { beside } from "../src/editing.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const doc = (nodes: Node[]): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: Object.fromEntries([node("d", "document", null, "!"), node("p", "page", "d", "a"), ...nodes].map((n) => [n.id, n])),
});

describe("Duplizieren wie in Figma (Welle 6.8)", () => {
  it("⌘D legt oberste Frames rechts daneben an die nächste freie Stelle", () => {
    const d = doc([
      node("a", "frame", "p", "a", { transform: at(0, 0), size: { x: 100, y: 100 } }),
      node("b", "frame", "p", "b", { transform: at(140, 20), size: { x: 50, y: 50 } }),
      node("r", "rectangle", "a", "a"),
    ]);
    const idx = buildChildIndex(d);
    // rechts von a liegt b im Weg (140–190): also hinter b
    expect(beside(d, ["a"], idx)).toEqual({ x: 230, y: 0 });
    expect(beside(d, ["b"], idx)).toEqual({ x: 90, y: 0 });
    // verschachtelte Ebenen und gemischte Auswahl: deckungsgleich wie bisher
    expect(beside(d, ["r"], idx)).toBeUndefined();
  });

  it("⌥-Ziehen einer Hauptkomponente: Instanz an gleicher Stelle, direkt über ihr", () => {
    const d = doc([
      node("c", "component", "p", "a", { transform: at(10, 20), size: { x: 80, y: 30 }, fills: [{ type: "solid", visible: true, opacity: 1, blendMode: "normal", color: { r: 1, g: 0, b: 0, a: 1 } }] as Node["fills"] }),
      node("t", "text", "c", "a"),
      node("z", "frame", "p", "b"),
      node("s", "component-set", "p", "c"),
      node("v", "component", "s", "a"),
    ]);
    const idx = buildChildIndex(d);
    const inst = instanceInPlace(d, "c", idx, "i")!;
    expect(inst.type).toBe("instance");
    expect(inst.component).toEqual({ componentId: "c", overrides: [] });
    expect(inst.transform).toEqual(at(10, 20));
    expect(inst.position > "a" && inst.position < "b").toBe(true);
    expect(inst.fills).toEqual(d.nodes.c!.fills);
    const withInst = { ...d, nodes: { ...d.nodes, i: inst } };
    expect(resolveTree(withInst, "i", { children: buildChildIndex(withInst) })!.children.map((k) => k.node.name)).toEqual(["t"]);
    // Variante im Set: kein Instanz-Ersatz
    expect(instanceInPlace(d, "v", idx, "j")).toBeUndefined();
  });
});
