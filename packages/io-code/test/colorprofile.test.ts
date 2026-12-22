import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, Variable } from "@moqli/model";
import { colorToCss, exportTokens, nodeToCss } from "../src/index.ts";

const node: Node = {
  id: "n", type: "rectangle", name: "n", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 50 }, clipsContent: false, isMask: false,
  fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }],
  effects: [{ type: "drop-shadow", color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 2 }, radius: 4, spread: 0, visible: true, blendMode: "normal" }],
} as Node;
const base = { nodes: {}, paths: {}, variables: {}, styles: {} } as unknown as MoqliDocument;

describe("Farbprofil Display P3 im Code", () => {
  it("colorToCss: sRGB bleibt Hex/rgba, P3 wird color(display-p3 …)", () => {
    expect(colorToCss({ r: 1, g: 0, b: 0, a: 1 })).toBe("#ff0000");
    expect(colorToCss({ r: 1, g: 0, b: 0, a: 1 }, 1, "display-p3")).toBe("color(display-p3 1 0 0)");
    expect(colorToCss({ r: 0.2, g: 0.4, b: 0.6, a: 1 }, 0.5, "display-p3")).toBe("color(display-p3 0.2 0.4 0.6 / 0.5)");
  });

  it("Knoten-CSS folgt dem Profil der Datei (Füllung und Schatten)", () => {
    const srgb = nodeToCss(base, node);
    expect(srgb["background"] ?? srgb["background-color"]).toBe("#ff0000");
    const p3 = nodeToCss({ ...base, colorProfile: "display-p3" }, node);
    expect(p3["background"] ?? p3["background-color"]).toBe("color(display-p3 1 0 0)");
    expect(p3["box-shadow"]).toContain("color(display-p3 0 0 0 / 0.25)");
  });

  it("Tokens in P3", () => {
    const v: Variable = { id: "a", name: "Brand", type: "color", collectionId: "c", valuesByMode: { m: { r: 0, g: 0.5, b: 1, a: 1 } } } as Variable;
    const doc = { modelVersion: 1, name: "T", rootId: "0", nodes: {}, paths: {}, assets: {}, colorProfile: "display-p3",
      variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "m", name: "Standard" }] } }, variables: { a: v } } as MoqliDocument;
    expect(exportTokens(doc, "css").text).toContain("--brand: color(display-p3 0 0.5 1);");
  });
});
