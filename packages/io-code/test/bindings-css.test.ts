import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { nodeToCss } from "../src/index.ts";

describe("gebundene Zahlen im CSS", () => {
  it("schreibt var(--name, Wert)", () => {
    const n = {
      id: "a", type: "frame", name: "a", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
      transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, cornerRadius: 8,
      autoLayout: { direction: "horizontal", spacing: 6, padding: { top: 4, right: 4, bottom: 4, left: 4 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed" },
      bindings: { radius: "r", spacing: "g", paddingTop: "g" },
    } as unknown as Node;
    const doc = {
      nodes: { a: n }, variables: {
        r: { id: "r", name: "radius/md", type: "number", collectionId: "c", valuesByMode: { m: 8 } },
        g: { id: "g", name: "space/sm", type: "number", collectionId: "c", valuesByMode: { m: 6 } },
      }, variableCollections: {}, styles: {}, paths: {}, assets: {},
    } as unknown as MoqliDocument;
    const css = nodeToCss(doc, n, { isRoot: true });
    expect(css["border-radius"]).toBe("var(--radius-md, 8px)");
    expect(css["gap"]).toBe("var(--space-sm, 6px)");
    expect(css["padding"]).toBe("var(--space-sm, 4px) 4px 4px 4px");
  });
});

describe("gebundene Schrift im CSS", () => {
  it("schreibt font-family als var(--name, Familie)", () => {
    const n = {
      id: "t", type: "text", name: "t", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
      transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false,
      text: { characters: "x", autoResize: "width-and-height", style: { fontFamily: "Segoe UI", fontStyle: "Regular", fontSize: 14, lineHeight: { value: 20, unit: "px" }, letterSpacing: { value: 0, unit: "px" } } },
      bindings: { fontFamily: "f" },
    } as unknown as Node;
    const doc = { nodes: { t: n }, variables: { f: { id: "f", name: "font/base", type: "string", collectionId: "c", valuesByMode: { m: "Segoe UI" } } }, variableCollections: {}, styles: {}, paths: {}, assets: {} } as unknown as MoqliDocument;
    expect(nodeToCss(doc, n, { isRoot: true })["font-family"]).toBe('var(--font-base, "Segoe UI", sans-serif)');
  });
});

describe("gebundene Konturstärke je Seite im CSS", () => {
  it("schreibt border-width mit var() je Seite", () => {
    const n = {
      id: "b", type: "frame", name: "b", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
      transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false,
      stroke: { paints: [{ type: "solid", visible: true, opacity: 1, blendMode: "normal", color: { r: 0, g: 0, b: 0, a: 1 } }], weight: 2, align: "center", join: "miter", cap: "none", sides: { top: 0, right: 0, bottom: 2, left: 0 } },
      bindings: { strokeBottom: "w" },
    } as unknown as Node;
    const doc = { nodes: { b: n }, variables: { w: { id: "w", name: "stroke/thick", type: "number", collectionId: "c", valuesByMode: { m: 2 } } }, variableCollections: {}, styles: {}, paths: {}, assets: {} } as unknown as MoqliDocument;
    expect(nodeToCss(doc, n, { isRoot: true })["border-width"]).toBe("0px 0px var(--stroke-thick, 2px) 0px");
  });
});

describe("gleichmäßige Kontur mit einzeln gebundener Seite", () => {
  it("schreibt die Variable nur für die gebundene Seite", () => {
    const n = {
      id: "c", type: "frame", name: "c", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
      transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false,
      stroke: { paints: [{ type: "solid", visible: true, opacity: 1, blendMode: "normal", color: { r: 0, g: 0, b: 0, a: 1 } }], weight: 1, align: "center", join: "miter", cap: "none", sides: { top: 1, right: 1, bottom: 1, left: 1 } },
      bindings: { strokeTop: "w" },
    } as unknown as Node;
    const doc = { nodes: { c: n }, variables: { w: { id: "w", name: "stroke/thick", type: "number", collectionId: "c", valuesByMode: { m: 1 } } }, variableCollections: {}, styles: {}, paths: {}, assets: {} } as unknown as MoqliDocument;
    const css = nodeToCss(doc, n, { isRoot: true });
    expect(css["border-width"]).toBe("var(--stroke-thick, 1px) 1px 1px 1px");
    expect(css["border"]).toBeUndefined();
  });
});
