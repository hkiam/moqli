import { describe, expect, it } from "vitest";
import { layoutGridBands, layoutGridSummary, smoothRectPath, type LayoutGrid } from "../src/index.ts";

const RED = { r: 1, g: 0, b: 0, a: 0.1 };
const cols = (p: Partial<LayoutGrid>): LayoutGrid => ({ pattern: "columns", visible: true, color: RED, alignment: "stretch", count: 4, size: 0, gutter: 20, offset: 0, ...p });
const xs = (g: LayoutGrid, w = 400) => layoutGridBands(g, { x: w, y: 100 }).map((b) => [b.x, b.w]);

describe("Layout-Raster", () => {
  it("Strecken: Breite ergibt sich aus Fläche, Rand und Abstand", () => {
    // (400 − 2·20 − 3·20) / 4 = 75
    expect(xs(cols({ offset: 20 }))).toEqual([[20, 75], [115, 75], [210, 75], [305, 75]]);
  });

  it("Links, Rechts, Mitte mit fester Breite; ohne Anzahl so viele, wie passen", () => {
    expect(xs(cols({ alignment: "start", size: 50, count: 2, offset: 10 }))).toEqual([[10, 50], [80, 50]]);
    expect(xs(cols({ alignment: "end", size: 50, count: 2, offset: 10 }))).toEqual([[270, 50], [340, 50]]);
    expect(xs(cols({ alignment: "center", size: 50, count: 2 }))).toEqual([[140, 50], [210, 50]]);
    // (400 − 10 + 20) / (50 + 20) = 5,8 → 5
    expect(xs(cols({ alignment: "start", size: 50, count: undefined, offset: 10 }))).toHaveLength(5);
    expect(xs(cols({ alignment: "start", size: 50, count: 9999, offset: 10 }))).toHaveLength(5);
  });

  it("Zeilen laufen senkrecht, Quadratraster in Zellen", () => {
    expect(layoutGridBands(cols({ pattern: "rows", count: 2, gutter: 0 }), { x: 30, y: 100 })).toEqual([{ x: 0, y: 0, w: 30, h: 50 }, { x: 0, y: 50, w: 30, h: 50 }]);
    expect(layoutGridBands({ ...cols({}), pattern: "grid", size: 8 }, { x: 20, y: 8 })).toEqual([{ x: 0, y: 0, w: 8, h: 8 }, { x: 8, y: 0, w: 8, h: 8 }, { x: 16, y: 0, w: 4, h: 8 }]);
  });

  it("beschreibt Raster kurz", () => {
    expect(layoutGridSummary(cols({ count: 12, offset: 32 }))).toBe("12 Spalten · 20 Abstand · Rand 32");
    expect(layoutGridSummary(cols({ alignment: "start", count: undefined, size: 60 }))).toBe("Auto Spalten · 20 Abstand à 60");
    expect(layoutGridSummary({ ...cols({}), pattern: "grid", size: 8 })).toBe("Raster 8 px");
  });
});

describe("Geglättete Ecken", () => {
  it("ohne Glättung ein normaler Kreisbogen, mit Glättung längerer Übergang", () => {
    expect(smoothRectPath(100, 100, [20, 20, 20, 20], 0).startsWith("M80 0")).toBe(true);
    expect(smoothRectPath(100, 100, [20, 20, 20, 20], 0.6).startsWith("M68 0")).toBe(true);
    expect(smoothRectPath(100, 100, [0, 0, 0, 0], 0.6)).toBe("M100 0L100 100L0 100L0 0L100 0Z");
  });

  it("begrenzt den Übergang auf die halbe kürzere Seite", () => {
    // Radius 20, Glättung 1 → 40, aber höchstens 50/2 = 25
    expect(smoothRectPath(100, 50, [20, 20, 20, 20], 1).startsWith("M75 0")).toBe(true);
  });
});
