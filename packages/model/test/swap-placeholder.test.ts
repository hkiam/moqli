import { describe, expect, it } from "vitest";
import { resolveTree, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

/** Instanz I von A; in A steckt „inner“ (Instanz von B1, per Eigenschaft „s“ tauschbar) */
const make = (swap: string): MoqliDocument => {
  const nodes = [
    node("0:0", "document", null), node("p", "page", "0:0"),
    node("B1", "component", "p"), node("eins", "rectangle", "B1"),
    node("B2", "component", "p"), node("zwei", "rectangle", "B2"),
    node("A", "component", "p"), node("inner", "instance", "A", { component: { componentId: "B1", overrides: [] }, propRefs: { swap: "s" } }),
    node("I", "instance", "p", { component: { componentId: "A", props: { s: "B2" }, overrides: [{ path: ["inner"], props: { swapComponentId: swap } }] } }),
  ];
  return { modelVersion: 3, name: "T", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, assets: {}, variableCollections: {}, variables: {} };
};
const innerKids = (doc: MoqliDocument) => resolveTree(doc, "I")!.children[0]!.children.map((c) => c.node.name);

describe("Tausch auf fehlende Komponente", () => {
  it("Figmas Platzhalter „keine“ überschreibt den Tausch per Eigenschaft nicht", () => {
    expect(innerKids(make("4294967295:4294967295"))).toEqual(["zwei"]);
  });
  it("ein echter Tausch gilt weiter", () => {
    expect(innerKids(make("B1"))).toEqual(["eins"]);
  });
});
