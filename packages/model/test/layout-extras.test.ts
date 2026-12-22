import { describe, expect, it } from "vitest";
import { reflow, type AutoLayout, type MoqliDocument, type Node, type TextStyle } from "../src/index.ts";

const node = (id: string, parentId: string | null, position: string, size: [number, number], extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: size[0], y: size[1] }, fills: [], effects: [], ...extra,
} as Node);
const al = (p: Partial<AutoLayout> = {}): AutoLayout => ({ direction: "horizontal", spacing: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "hug", wrap: false, ...p });
const docOf = (list: Node[]): MoqliDocument => ({ modelVersion: 1, name: "", rootId: "r", nodes: Object.fromEntries([node("r", null, "a", [0, 0], { type: "document" }), ...list].map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {} });
const text = (fontSize: number): Partial<Node> => ({ type: "text", text: { characters: "A", autoResize: "none", style: { fontFamily: "Inter", fontStyle: "Regular", fontSize, lineHeight: { unit: "px", value: fontSize }, letterSpacing: { value: 0, unit: "px" } } as TextStyle } });
const stroke = (weight: number, align: "inside" | "center" | "outside") => ({ stroke: { paints: [{ type: "solid" as const, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const }], weight, align, join: "miter" as const, cap: "none" as const } });

describe("Auto Layout: Basislinie, Konturen", () => {
  it("stellt Texte verschiedener Größe auf eine Grundlinie", () => {
    const d = docOf([node("f", "r", "a", [1, 1], { autoLayout: al({ counterAlign: "baseline" }) }), node("big", "f", "a", [40, 32], text(32)), node("small", "f", "b", [20, 12], text(12))]);
    const ch = reflow(d, ["big"]);
    // Grundlinien bei 0.8 · Schriftgröße: 25.6 bzw. 9.6 → der kleine Text rückt 16 px nach unten
    expect(ch["small"]?.transform?.[5]).toBeCloseTo(16);
    expect(ch["f"]?.size?.y).toBeCloseTo(32);
  });
  it("zählt Konturen außen zur Hülle", () => {
    const d = docOf([node("f", "r", "a", [1, 1], { autoLayout: al({ strokesIncluded: true }) }), node("a", "f", "a", [40, 20], stroke(4, "outside")), node("b", "f", "b", [40, 20], stroke(2, "inside"))]);
    const ch = reflow(d, ["a"]);
    expect(ch["a"]?.transform?.slice(4)).toEqual([4, 4]);
    expect(ch["b"]?.transform?.[4]).toBe(4 + 40 + 4 + 10);
    expect(ch["f"]?.size).toEqual({ x: 48 + 10 + 40, y: 28 });
  });
});
