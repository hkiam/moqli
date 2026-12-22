import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, ResolvedNode } from "@moqli/model";
import { exportSvg, nodeToCss, vectorToSvg } from "../src/index.ts";

const paint = { type: "solid" as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const };
const node = (extra: Partial<Node>): Node => ({
  id: "n", type: "ellipse", name: "Form", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 40 }, fills: [paint], effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);
const doc = (n: Node) => ({ nodes: { n }, paths: {}, variables: {}, variableCollections: {}, styles: {}, assets: {} }) as unknown as MoqliDocument;

describe("Eigene Formen im Export", () => {
  it("Stern und Bogen ohne Figma-Geometrie erscheinen als Pfad im React-SVG", () => {
    const star = node({ type: "star", polygon: { points: 5, innerRadius: 0.4 } });
    expect(vectorToSvg(doc(star), star)).toMatch(/<path d="M[\d.]+ [\d.]+ L/);
    const arc = node({ arc: { start: 0, end: Math.PI, inner: 0.5 } });
    expect(vectorToSvg(doc(arc), arc)).toContain('<path d="M40 20A20 20 0 0 1 0 20L10 20A10 10 0 0 0 30 20Z"');
  });

  it("SVG-Export eines Rings: zwei gegenläufige Ellipsen", () => {
    const ring = node({ arc: { start: 0, end: Math.PI * 2, inner: 0.5 } });
    const r: ResolvedNode = { node: ring, address: "n", children: [] };
    const { svg } = exportSvg(doc(ring), r);
    expect(svg).toMatch(/d="M40 20A20 20 0 0 1 0 20A20 20 0 0 1 40 20ZM30 20A10 10 0 0 0 10 20A10 10 0 0 0 30 20Z"/);
  });

  it("Achsen variabler Schriften als font-weight und font-variation-settings", () => {
    const t = node({ type: "text", text: { characters: "A", autoResize: "width-and-height", style: { fontFamily: "Roboto Flex", fontStyle: "Regular", fontSize: 16, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" }, fontVariations: { wght: 650, wdth: 85.5, opsz: 24 } } } });
    const css = nodeToCss(doc(t), t);
    expect(css["font-weight"]).toBe("650");
    expect(css["font-variation-settings"]).toBe('"wdth" 85.5, "opsz" 24');
  });
});
