import { describe, expect, it } from "vitest";
import { recolorPatches, resolveTree, selectionColors, type MoqliDocument, type Node, type Paint } from "../src/index.ts";

const solid = (r: number, extra: Partial<Extract<Paint, { type: "solid" }>> = {}): Paint => ({ type: "solid", color: { r, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal", ...extra });
const node = (id: string, parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = { characters: "ab", autoResize: "none" as const, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 12, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } }, runs: [{ start: 0, end: 1, fills: [solid(1)] }] };
const doc = {
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: {
    d: node("d", null, { type: "document" }), p: node("p", "d", { type: "page" }),
    f: node("f", "p", { fills: [solid(1), solid(0, { variable: { variableId: "v" } })] }),
    a: node("a", "f", { fills: [solid(1)], stroke: { paints: [solid(1), solid(0.5, { opacity: 0.5 })], weight: 1, align: "inside" } as Node["stroke"] }),
    t: node("t", "f", { type: "text", fills: [solid(0.5, { opacity: 0.5 })], text } as Partial<Node>),
    h: node("h", "f", { fills: [solid(0.2, { visible: false })] }),
    c: node("c", "p", { type: "component" }),
    c1: node("c1", "c", { fills: [solid(1)] }),
    i: node("i", "f", { type: "instance", component: { componentId: "c", overrides: [] } }),
  },
} as unknown as MoqliDocument;

describe("Farben der Auswahl", () => {
  it("sammelt Füllungen, Konturen und Textabschnitte samt Instanzen, nach Farbe/Deckkraft bzw. Variable", () => {
    const list = selectionColors([resolveTree(doc, "f")!]);
    expect(list.map((c) => [c.key, c.refs.length])).toEqual([["#ff0000/100", 5], ["#800000/50", 2], ["var:v", 1]]);
    expect(list[0]!.refs).toContainEqual({ address: "i;c1", field: "fills", index: 0 });
    expect(list[0]!.refs).toContainEqual({ address: "t", field: "runs", index: 0, run: 0 });
  });

  it("ersetzt alle Fundstellen; Sichtbarkeit und Mischmodus bleiben, Variable wird gesetzt bzw. gelöst", () => {
    const roots = [resolveTree(doc, "f")!];
    const red = selectionColors(roots)[0]!;
    const nodes = new Map<string, Node>();
    const walk = (r: ReturnType<typeof resolveTree>) => { if (!r) return; nodes.set(r.address, r.node); r.children.forEach(walk); };
    walk(roots[0]);
    const out = recolorPatches(red.refs, { color: { r: 0, g: 0, b: 1, a: 1 }, opacity: 1, variable: { variableId: "w" } }, (x) => nodes.get(x));
    const by = Object.fromEntries(out.map((c) => [c.address, c.patch]));
    expect(Object.keys(by).sort()).toEqual(["a", "f", "i;c1", "t"]);
    expect(by["f"]!.fills![0]).toEqual({ type: "solid", color: { r: 0, g: 0, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal", variable: { variableId: "w" } });
    expect(by["f"]!.fills![1]).toBe(doc.nodes["f"]!.fills[1]);
    expect(by["a"]!.stroke!.paints[1]).toBe(doc.nodes["a"]!.stroke!.paints[1]);
    expect(by["t"]!.text!.runs![0]!.fills![0]).toMatchObject({ color: { b: 1 } });
    const bound = selectionColors(roots).find((c) => c.variableId)!;
    const loose = recolorPatches(bound.refs, { color: { r: 0, g: 1, b: 0, a: 1 }, opacity: 1 }, (x) => nodes.get(x));
    expect(loose[0]!.patch.fills![1]).not.toHaveProperty("variable");
  });
});
