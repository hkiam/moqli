import { describe, expect, it } from "vitest";
import { buildChildIndex, layoutInstance, reflow, resolveTree, setOverride, type AutoLayout, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const al = (direction: AutoLayout["direction"], extra: Partial<AutoLayout> = {}): AutoLayout => ({
  direction, spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "hug", wrap: false, ...extra,
});
const ABS = { grow: 0, alignSelf: "auto" as const, absolute: true };
const STRETCH = { grow: 0, alignSelf: "stretch" as const, absolute: false };

// Eingabefeld wie Fluent „Input“: Inhalt im Fluss, Unterkante absolut an beiden Seiten verankert
const field = (pre: string, parent: string, position: string, extra: Partial<Node> = {}): Node[] => [
  node(`${pre}`, "frame", parent, position, { size: { x: 280, y: 32 }, autoLayout: al("vertical"), ...extra }),
  node(`${pre}c`, "frame", pre, "a", { size: { x: 280, y: 32 }, layoutChild: STRETCH }),
  node(`${pre}u`, "rectangle", pre, "b", { size: { x: 280, y: 1 }, transform: at(0, 31), layoutChild: ABS, constraints: { horizontal: "stretch", vertical: "end" } }),
  node(`${pre}r`, "rectangle", pre, "c", { size: { x: 8, y: 8 }, transform: at(270, 2), layoutChild: ABS, constraints: { horizontal: "end", vertical: "start" } }),
];

const base = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: { d: node("d", "document", null, "!"), p: node("p", "page", "d", "a") },
});

describe("Auto Layout: absolut positionierte Kinder folgen ihren Constraints", () => {
  it("gestrecktes Feld: Unterkante streckt mit, rechts verankertes Symbol wandert mit", () => {
    const doc = base();
    doc.nodes.form = node("form", "frame", "p", "a", { size: { x: 400, y: 32 }, autoLayout: al("vertical", { counterSizing: "fixed" }) });
    for (const n of field("f", "form", "a", { layoutChild: STRETCH })) doc.nodes[n.id] = n;
    const out = reflow(doc, ["form"], buildChildIndex(doc));
    expect(out.f?.size).toEqual({ x: 400, y: 32 });
    expect(out.fu?.size).toEqual({ x: 400, y: 1 });
    expect(out.fr?.transform?.[4]).toBe(390);
  });

  it("verschachtelte Instanz (Dropdown → Input) in breiterem Rahmen: Unterkante in voller Breite", () => {
    const doc = base();
    // Komponente Input und Komponente Dropdown, die eine Input-Instanz gestreckt enthält
    for (const n of field("in", "p", "b")) doc.nodes[n.id] = n;
    doc.nodes.in = { ...doc.nodes.in!, type: "component", transform: at(0, 500) };
    doc.nodes.dd = node("dd", "component", "p", "c", { size: { x: 280, y: 32 }, transform: at(0, 600), autoLayout: al("vertical") });
    doc.nodes.ddi = node("ddi", "instance", "dd", "a", { size: { x: 280, y: 32 }, layoutChild: STRETCH, component: { componentId: "in", overrides: [] }, autoLayout: al("vertical") });
    // Bildschirm: Spalte 400 breit, darin das Dropdown gestreckt
    doc.nodes.col = node("col", "frame", "p", "d", { size: { x: 400, y: 32 }, autoLayout: al("vertical", { counterSizing: "fixed" }) });
    doc.nodes.x = node("x", "instance", "col", "a", { size: { x: 400, y: 32 }, layoutChild: STRETCH, component: { componentId: "dd", overrides: [] }, autoLayout: al("vertical") });
    const patch = layoutInstance(doc, "x");
    const next: MoqliDocument = { ...doc, nodes: { ...doc.nodes, x: { ...doc.nodes.x!, ...patch.x } } };
    const tree = resolveTree(next, "x", { children: buildChildIndex(next), includeHidden: true })!;
    const input = tree.children[0]!;
    expect(input.node.size.x).toBe(400);
    const under = input.children.find((c) => c.node.name === "inu")!;
    expect(under.node.size.x).toBe(400);
    expect(input.children.find((c) => c.node.name === "inr")!.node.transform[4]).toBe(390);

    // veralteter Stand (Unterkante noch in Komponentenbreite, Feld schon breit): neues Legen stellt sie richtig
    const stale = setOverride(next.nodes.x!.derived!.instance, ["ddi", "inu"], { size: { x: 280, y: 1 } });
    const broken: MoqliDocument = { ...next, nodes: { ...next.nodes, x: { ...next.nodes.x!, derived: { ...next.nodes.x!.derived, instance: stale } } } };
    const again = layoutInstance(broken, "x");
    const fixed: MoqliDocument = { ...broken, nodes: { ...broken.nodes, x: { ...broken.nodes.x!, ...again.x } } };
    const t2 = resolveTree(fixed, "x", { children: buildChildIndex(fixed), includeHidden: true })!;
    expect(t2.children[0]!.children.find((c) => c.node.name === "inu")!.node.size.x).toBe(400);
  });
});
