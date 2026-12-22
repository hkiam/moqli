/**
 * Instanzen, die erst das Auto Layout des Elternrahmens vergrößert (Füllen bzw. Strecken), legen ihr Innenleben neu:
 * Die Beschriftung eines gestreckten Knopfes steht danach mittig statt links abgeschnitten.
 */
import { describe, expect, it } from "vitest";
import { applyPlan, findByAddress, planOps, type MoqliDocument, type Node } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const hug = { direction: "horizontal" as const, spacing: 0, padding: { top: 8, right: 16, bottom: 8, left: 16 }, primaryAlign: "center" as const, counterAlign: "center" as const, primarySizing: "hug" as const, counterSizing: "hug" as const, wrap: false };
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    "0:0": base("0:0", "document", null), "0:1": base("0:1", "page", "0:0"),
    btn: base("btn", "component", "0:1", { name: "Knopf", size: { x: 64, y: 28 }, autoLayout: hug, componentProps: [{ id: "lbl", name: "Text", type: "text", default: "OK" }] }),
    t: base("t", "text", "btn", { size: { x: 16, y: 12 }, transform: [1, 0, 0, 1, 16, 8], propRefs: { characters: "lbl" }, text: { characters: "OK", autoResize: "width-and-height", style: { fontFamily: "Roboto", fontStyle: "Regular", fontSize: 10, textAlign: "left", verticalAlign: "top", lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } } }),
    row: base("row", "frame", "0:1", { size: { x: 300, y: 60 }, autoLayout: { ...hug, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", primarySizing: "fixed", counterSizing: "hug" } }),
  },
});
let n = 0;
const newId = () => `g${++n}`;
const fakeText = (node: Node) => ({ size: { x: node.text!.characters.length * 8, y: 12 }, derived: { glyphs: [], layoutSize: { x: 0, y: 0 } }, paths: {} });

describe("Instanz wächst mit dem Elternrahmen", () => {
  it("legt die Beschriftung eines gestreckten Knopfes neu (mittig)", () => {
    const plan = planOps(doc(), [{ op: "instance", ref: "b", component: "Knopf", parent: "row", props: { properties: { Text: "Mitzeichnen und absenden" }, layoutChild: { grow: 1 } } }], { newId, layoutText: fakeText });
    const d = applyPlan(doc(), plan);
    const id = plan.refs["b"]!;
    expect(d.nodes[id]!.size.x).toBe(300);
    const label = findByAddress(d, `${id};t`)!;
    // 24 Zeichen · 8 px = 192 px, mittig in 300 px
    expect(label.node.size.x).toBe(192);
    expect(label.node.transform[4]).toBe((300 - 192) / 2);
  });

  it("auch nachträglich: grow per update", () => {
    const first = planOps(doc(), [{ op: "instance", ref: "b", component: "Knopf", parent: "row", props: { properties: { Text: "Absenden" } } }], { newId, layoutText: fakeText });
    const d1 = applyPlan(doc(), first);
    const id = first.refs["b"]!;
    expect(d1.nodes[id]!.size.x).toBe(64 + 32);
    const second = planOps(d1, [{ op: "update", id, props: { layoutChild: { grow: 1 } } }], { newId, layoutText: fakeText });
    const d2 = applyPlan(d1, second);
    expect(d2.nodes[id]!.size.x).toBe(300);
    expect(findByAddress(d2, `${id};t`)!.node.transform[4]).toBe((300 - 64) / 2);
  });
});
