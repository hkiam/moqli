import { describe, expect, it } from "vitest";
import { buildChildIndex, constrain, layoutInstance, resizeInstance, resolveTree, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const doc = (nodes: Node[]): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: Object.fromEntries([node("d", "document", null, "!"), node("p", "page", "d", "a"), ...nodes].map((n) => [n.id, n])),
});
const apply = (d: MoqliDocument, patch: Record<string, Partial<Node>>): MoqliDocument =>
  ({ ...d, nodes: Object.fromEntries(Object.entries(d.nodes).map(([k, n]) => [k, { ...n, ...patch[k] }])) });

describe("Größe von Gruppen, booleschen Formen und Instanzen (Welle 6.1)", () => {
  it("Gruppe: Kinder skalieren mit, unabhängig von ihren eigenen Constraints", () => {
    const d = doc([
      node("g", "group", "p", "a", { size: { x: 100, y: 50 } }),
      node("a", "rectangle", "g", "a", { size: { x: 50, y: 50 } }),
      node("b", "rectangle", "g", "b", { size: { x: 50, y: 25 }, transform: at(50, 25), constraints: { horizontal: "start", vertical: "start" } }),
    ]);
    const r = constrain(d, "g", { x: 100, y: 50 }, { x: 200, y: 100 });
    expect(r.updated.a!.size).toEqual({ x: 100, y: 100 });
    expect(r.updated.b!.size).toEqual({ x: 100, y: 50 });
    expect(r.updated.b!.transform!.slice(4)).toEqual([100, 50]);
  });

  it("boolesche Form: Operanden skalieren mit", () => {
    const d = doc([
      node("u", "boolean", "p", "a", { size: { x: 40, y: 40 } }),
      node("a", "ellipse", "u", "a", { size: { x: 40, y: 40 } }),
    ]);
    expect(constrain(d, "u", { x: 40, y: 40 }, { x: 80, y: 20 }).updated.a!.size).toEqual({ x: 80, y: 20 });
  });

  it("Instanz ohne Auto Layout: Ebenen der Komponente folgen ihren Constraints", () => {
    const d = doc([
      node("c", "component", "p", "a", { size: { x: 200, y: 100 } }),
      node("bg", "rectangle", "c", "a", { size: { x: 200, y: 100 }, constraints: { horizontal: "stretch", vertical: "stretch" } }),
      node("x", "rectangle", "c", "b", { size: { x: 20, y: 20 }, transform: at(170, 10), constraints: { horizontal: "end", vertical: "start" } }),
      node("m", "rectangle", "c", "c", { size: { x: 20, y: 20 }, transform: at(90, 40), constraints: { horizontal: "center", vertical: "center" } }),
      node("i", "instance", "p", "b", { size: { x: 200, y: 100 }, transform: at(0, 300), component: { componentId: "c", overrides: [] } }),
    ]);
    const r = resizeInstance(d, "i", { x: 300, y: 200 });
    const next = apply(d, { i: { size: { x: 300, y: 200 }, ...r.patch } });
    const tree = resolveTree(next, "i", { children: buildChildIndex(next), includeHidden: true })!;
    const by = (name: string) => tree.children.find((c) => c.node.name === name)!.node;
    expect(by("bg").size).toEqual({ x: 300, y: 200 });
    expect(by("x").transform.slice(4)).toEqual([270, 10]);
    expect(by("m").transform.slice(4)).toEqual([140, 90]);
    // Neu-Layout danach (ohne Auto Layout) lässt die Lagen stehen
    expect(layoutInstance(next, "i")).toEqual({});
    // schrittweise weiter: vom aktuellen Stand aus
    const r2 = resizeInstance(next, "i", { x: 200, y: 100 });
    const back = apply(next, { i: { size: { x: 200, y: 100 }, ...r2.patch } });
    const t2 = resolveTree(back, "i", { children: buildChildIndex(back), includeHidden: true })!;
    expect(t2.children.find((c) => c.node.name === "x")!.node.transform.slice(4)).toEqual([170, 10]);
  });

  it("Gruppe skaliert nur, wenn sie selbst skaliert wird, nicht wenn ein Rahmen sie streckt", () => {
    const d = doc([
      node("f", "frame", "p", "a", { size: { x: 100, y: 100 } }),
      node("g", "group", "f", "a", { size: { x: 100, y: 100 }, constraints: { horizontal: "stretch", vertical: "start" } }),
      node("a", "rectangle", "g", "a", { size: { x: 50, y: 100 }, transform: at(50, 0) }),
      node("h", "group", "f", "b", { size: { x: 100, y: 100 }, constraints: { horizontal: "scale", vertical: "scale" } }),
      node("b", "rectangle", "h", "a", { size: { x: 50, y: 100 }, transform: at(50, 0) }),
    ]);
    const r = constrain(d, "f", { x: 100, y: 100 }, { x: 200, y: 100 });
    expect(r.updated.g!.size).toEqual({ x: 200, y: 100 });
    expect(r.updated.a).toBeUndefined();
    expect(r.updated.b!.size).toEqual({ x: 100, y: 100 });
    expect(r.updated.b!.transform!.slice(4)).toEqual([100, 0]);
  });
});
