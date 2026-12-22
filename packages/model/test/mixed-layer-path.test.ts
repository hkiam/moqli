import { describe, expect, it } from "vitest";
import { applyPlan, planOps, resolveTree, type MoqliDocument, type Node } from "../src/index.ts";

// Ebenen in Instanzen: Pfade dürfen IDs (Override-Schlüssel) und Namen mischen – „<Instanz>;3589:11780/Text container/Label“

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 68, y: 56 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[]): MoqliDocument =>
  ({ modelVersion: 5, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {} });

const kit = () => docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("tile", "component", "0:1", { name: "Nav tile" }),
  node("box", "frame", "tile", { name: "Icon+Label" }),
  node("tc", "frame", "box", { name: "Text container" }),
  node("lbl", "rectangle", "tc", { name: "Label" }),
  node("nav", "component", "0:1", { name: "Sidenav", position: "b" }),
  node("t1", "instance", "nav", { name: "Start", component: { componentId: "tile", overrides: [] } }),
  node("f", "frame", "0:1", { position: "c" }),
  node("i", "instance", "f", { component: { componentId: "nav", overrides: [] } }),
]);
let n = 0;
const newId = () => `x${++n}`;

describe("gemischte Pfade in Instanzen", () => {
  it.each([["t1/box/Text container/Label"], ["Start/Icon+Label/tc/lbl"], ["t1/Icon+Label/tc/Label"]])("%s", (path) => {
    const d = kit();
    const out = applyPlan(d, planOps(d, [{ op: "update", id: `i;${path}`, props: { visible: false } }], { newId }));
    expect(out.nodes["i"]!.component!.overrides).toEqual([{ path: ["t1", "box", "tc", "lbl"], props: { visible: false } }]);
    expect(resolveTree(out, "i", { includeHidden: true })!.children[0]!.children[0]!.children[0]!.children[0]!.node.visible).toBe(false);
  });

  it("unbekanntes Segment nennt die vorhandenen Ebenen", () => {
    const d = kit();
    expect(() => planOps(d, [{ op: "update", id: "i;t1/gibtsnicht", props: { visible: false } }], { newId })).toThrow(/vorhanden/);
  });
});
