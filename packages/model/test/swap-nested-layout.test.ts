import { describe, expect, it } from "vitest";
import { applyPlan, planOps, resolveTree, type AutoLayout, type MoqliDocument, type Node, type ResolvedNode } from "../src/index.ts";

// App Shell mit Kopfleiste: die innere Kopfleiste wird gegen eine andere Komponente getauscht (Variante A statt Variante B).
// Die neue Kopfleiste ist gestreckt (Breite der Shell) – auch verschachtelte Instanzen darin (Suchfeld) müssen
// der neuen Breite folgen, nicht der Breite ihrer Komponente.
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const al = (direction: "horizontal" | "vertical"): AutoLayout => ({
  direction, spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false,
});
const fill = { grow: 1, alignSelf: "stretch" as const, absolute: false };
const doc = (): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("search", "component", "0:1", { name: "Search", size: { x: 400, y: 32 }, autoLayout: al("horizontal") }),
    node("search-in", "frame", "search", { name: "Input", size: { x: 400, y: 32 }, layoutChild: fill }),
    node("barA", "component", "0:1", { name: "Bar A", position: "b", size: { x: 1000, y: 40 }, autoLayout: al("horizontal") }),
    node("barA-x", "frame", "barA", { name: "Logo", size: { x: 1000, y: 40 }, layoutChild: fill }),
    node("barB", "component", "0:1", { name: "Bar B", position: "c", size: { x: 1000, y: 40 }, autoLayout: al("horizontal"),
      componentProps: [{ id: "u#1", name: "Show User", type: "boolean", default: false }] }),
    node("barB-c", "frame", "barB", { name: "Center", size: { x: 1000, y: 40 }, autoLayout: al("horizontal"), layoutChild: fill }),
    node("barB-u", "frame", "barB", { name: "Persona", position: "b", size: { x: 100, y: 40 }, propRefs: { visible: "u#1" } }),
    node("barB-s", "instance", "barB-c", { name: "Search", size: { x: 1000, y: 32 }, autoLayout: al("horizontal"), layoutChild: fill, component: { componentId: "search", overrides: [] } }),
    node("shell", "component", "0:1", { name: "Shell", position: "d", size: { x: 2000, y: 100 }, autoLayout: al("vertical") }),
    node("shell-top", "instance", "shell", { name: "Top Bar", size: { x: 2000, y: 40 }, autoLayout: al("horizontal"), layoutChild: { grow: 0, alignSelf: "stretch", absolute: false }, component: { componentId: "barA", overrides: [] } }),
    node("f", "frame", "0:1", { position: "e", size: { x: 2000, y: 100 } }),
  ].map((n) => [n.id, n])),
});
const find = (r: ResolvedNode, name: string): ResolvedNode | undefined => r.node.name === name ? r : r.children.map((c) => find(c, name)).find(Boolean);

describe("Tausch einer inneren Instanz: verschachtelte Instanzen folgen der gestreckten Breite", () => {
  it("Suchfeld in der getauschten Kopfleiste ist so breit wie die Shell", () => {
    let n = 0;
    const d = doc();
    const p1 = planOps(d, [{ op: "instance", ref: "s", component: "Shell", parent: "f" }], { newId: () => `x${++n}` });
    const d1 = applyPlan(d, p1);
    const s = p1.refs.s!;
    const d2 = applyPlan(d1, planOps(d1, [{ op: "update", id: `${s};shell-top`, props: { swap: "barB" } }], { newId: () => `y${++n}` }));
    const tree = resolveTree(d2, s)!;
    expect(find(tree, "Top Bar")!.node.size.x).toBe(2000);
    expect(find(tree, "Center")!.node.size.x).toBe(2000);
    expect(find(tree, "Search")!.node.size.x).toBe(2000);
    expect(find(tree, "Input")!.node.size.x).toBe(2000);
  });
  it("Eigenschaft der getauschten inneren Instanz (Sichtbarkeit) wirkt", () => {
    let n = 0;
    const d = doc();
    const p1 = planOps(d, [{ op: "instance", ref: "s", component: "Shell", parent: "f" }], { newId: () => `x${++n}` });
    const d1 = applyPlan(d, p1);
    const s = p1.refs.s!;
    const d2 = applyPlan(d1, planOps(d1, [{ op: "update", id: `${s};shell-top`, props: { swap: "barB" } }], { newId: () => `y${++n}` }));
    const d3 = applyPlan(d2, planOps(d2, [{ op: "update", id: `${s};shell-top`, props: { properties: { "Show User": true } } }], { newId: () => `z${++n}` }));
    const persona = find(resolveTree(d3, s, { includeHidden: true })!, "Persona")!;
    expect(persona.node.visible).toBe(true);
    expect(find(resolveTree(d3, s)!, "Persona")).toBeDefined();
  });
});
