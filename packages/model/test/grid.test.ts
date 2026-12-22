import { describe, expect, it } from "vitest";
import { buildChildIndex, formatGridTracks, freeGridCell, gridCellAt, gridGeometry, gridPlace, parseGridTracks, reflow, suggestGrid, type GridLayout, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, parentId: string | null, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const grid = (g: Partial<GridLayout> = {}): GridLayout => ({
  rows: [{ sizing: "flex", value: 1 }, { sizing: "flex", value: 1 }], columns: [{ sizing: "flex", value: 1 }, { sizing: "flex", value: 1 }],
  rowGap: 10, columnGap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, ...g,
});

describe("Grid Auto Layout", () => {
  it("teilt freien Platz nach Anteilen, nach festen und inhaltsgroßen Spuren", () => {
    const f = node("f", null, 0, 0, 420, 200, { type: "frame", grid: grid({ columns: [{ sizing: "fixed", value: 100 }, { sizing: "hug", value: 0 }, { sizing: "flex", value: 1 }, { sizing: "flex", value: 2 }] }) });
    const kid = node("k", "f", 0, 0, 50, 30, { gridChild: { row: 0, column: 1 } });
    const geo = gridGeometry(f, [kid])!;
    // innen 400, 3 Lücken à 10 → 370; fest 100, Inhalt 50 → 220 frei: 1fr = 73,33, 2fr = 146,67
    expect(geo.columns.map((v) => Math.round(v * 100) / 100)).toEqual([100, 50, 73.33, 146.67]);
    expect(geo.x[2]).toBeCloseTo(180);
    expect(geo.rows).toEqual([85, 85]);
  });

  it("legt Kinder in ihre Zelle, mit Ausrichtung und Spannweite", () => {
    const f = node("f", null, 0, 0, 230, 230, { type: "frame", grid: grid() });
    const geo = gridGeometry(f, [])!; // Zellen 100 × 100
    expect(gridPlace(f, geo, node("a", "f", 0, 0, 40, 20, { gridChild: { row: 1, column: 1 } }))).toEqual({ x: 120, y: 120 });
    expect(gridPlace(f, geo, node("b", "f", 0, 0, 40, 20, { gridChild: { row: 1, column: 0, horizontalAlign: "center", verticalAlign: "end" } }))).toEqual({ x: 40, y: 200 });
    expect(gridPlace(f, geo, node("c", "f", 0, 0, 40, 20, { gridChild: { row: 0, column: 0, columnSpan: 2, horizontalAlign: "end" } }))).toEqual({ x: 180, y: 10 });
  });

  it("reflow setzt Kinder in ihre Zellen und gibt Neuen die erste freie", () => {
    const f = node("f", "p", 0, 0, 230, 230, { type: "frame", grid: grid() });
    const doc = {
      nodes: { p: node("p", null, 0, 0, 0, 0, { type: "page" }), f, a: node("a", "f", 3, 4, 40, 20, { gridChild: { row: 0, column: 0 } }), b: node("b", "f", 99, 99, 40, 20) },
      paths: {}, variables: {}, styles: {},
    } as unknown as MoqliDocument;
    const out = reflow(doc, ["f"], buildChildIndex(doc));
    expect(out["a"]?.transform?.slice(4)).toEqual([10, 10]);
    expect(out["b"]?.gridChild).toEqual({ row: 0, column: 1 });
    expect(out["b"]?.transform?.slice(4)).toEqual([120, 10]);
  });

  it("freie Zelle und Zelle unter einem Punkt", () => {
    const g = grid();
    expect(freeGridCell(g, [node("a", "f", 0, 0, 1, 1, { gridChild: { row: 0, column: 0, columnSpan: 2 } })])).toEqual({ row: 1, column: 0 });
    const geo = gridGeometry(node("f", null, 0, 0, 230, 230, { grid: g }), [])!;
    expect(gridCellAt(geo, 150, 50)).toEqual({ row: 0, column: 1 });
    expect(gridCellAt(geo, 118, 500)).toEqual({ row: 1, column: 1 });
  });

  it("Spuren als Text lesen und schreiben", () => {
    expect(parseGridTracks("1fr 2fr 120px auto")).toEqual([{ sizing: "flex", value: 1 }, { sizing: "flex", value: 2 }, { sizing: "fixed", value: 120 }, { sizing: "hug", value: 0 }]);
    expect(parseGridTracks("repeat(3, 1fr)")?.length).toBe(3);
    expect(parseGridTracks("1fr quatsch")).toBeUndefined();
    expect(formatGridTracks(parseGridTracks("1,5fr 80")!)).toBe("1.5fr 80px");
  });

  it("schlägt ein Grid aus der Anordnung vor", () => {
    const kids = [node("a", "f", 0, 0, 50, 50), node("b", "f", 60, 2, 50, 50), node("c", "f", 0, 60, 50, 50)];
    const s = suggestGrid(node("f", null, 0, 0, 200, 200), kids);
    expect(s.grid.columns.length).toBe(2);
    expect(s.grid.rows.length).toBe(2);
    expect(s.cells.get("b")).toEqual({ row: 0, column: 1 });
    expect(s.cells.get("c")).toEqual({ row: 1, column: 0 });
  });
});
