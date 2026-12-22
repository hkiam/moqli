import { describe, expect, it } from "vitest";
import { alignDeltas, distributeDeltas, reorderDeltas, smartSpacing, tidyDeltas } from "../src/align.ts";

const boxes = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 50, y: 20, w: 20, h: 40 }, { x: 20, y: 100, w: 10, h: 10 }];

describe("Ausrichten", () => {
  it("richtet an der gemeinsamen Box aus", () => {
    expect(alignDeltas(boxes, "left").map((d) => d.dx)).toEqual([0, -50, -20]);
    expect(alignDeltas(boxes, "right").map((d) => d.dx)).toEqual([60, 0, 40]);
    expect(alignDeltas(boxes, "vcenter").map((d) => d.dy)).toEqual([50, 15, -50]);
  });
  it("richtet eine Ebene am Elternrahmen aus", () => {
    expect(alignDeltas([{ x: 10, y: 10, w: 20, h: 20 }], "hcenter", { x: 0, y: 0, w: 100, h: 100 })).toEqual([{ dx: 30, dy: 0 }]);
  });
});

describe("Verteilen", () => {
  it("setzt gleiche Abstände und hält die äußeren Ebenen", () => {
    const d = distributeDeltas(boxes, "horizontal");
    // Reihenfolge nach Mitte: 0 (5), 2 (25), 1 (60); Spanne 70, Breiten 40 → Abstand 15
    expect(d).toEqual([{ dx: 0, dy: 0 }, { dx: 0, dy: 0 }, { dx: 5, dy: 0 }]);
  });
  it("tut unter drei Ebenen nichts", () => {
    expect(distributeDeltas(boxes.slice(0, 2), "vertical")).toEqual([{ dx: 0, dy: 0 }, { dx: 0, dy: 0 }]);
  });
});

describe("Aufräumen", () => {
  const move = (bs: { x: number; y: number; w: number; h: number }[], ds: { dx: number; dy: number }[]) => bs.map((b, i) => ({ x: b.x + ds[i]!.dx, y: b.y + ds[i]!.dy }));
  it("ordnet eine Reihe mit gemitteltem Abstand, oben bündig", () => {
    const bs = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 30, y: 4, w: 20, h: 10 }, { x: 14, y: 2, w: 10, h: 10 }];
    const p = tidyDeltas(bs)!;
    expect(p.kind).toBe("row");
    // Lücken 4 und 6 → 5
    expect(p.gap.x).toBe(5);
    expect(move(bs, p.deltas)).toEqual([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 15, y: 0 }]);
  });
  it("erkennt Spalten und Raster, Abstand vorgebbar", () => {
    const col = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 3, y: 30, w: 10, h: 10 }];
    const c = tidyDeltas(col, { y: 8 })!;
    expect(c.kind).toBe("column");
    expect(move(col, c.deltas)).toEqual([{ x: 0, y: 0 }, { x: 0, y: 18 }]);
    const grid = [
      { x: 0, y: 0, w: 10, h: 10 }, { x: 22, y: 1, w: 20, h: 10 },
      { x: 1, y: 25, w: 10, h: 10 }, { x: 19, y: 24, w: 10, h: 12 },
    ];
    const g = tidyDeltas(grid)!;
    expect(g).toMatchObject({ kind: "grid", rows: 2, cols: 2 });
    // Lücken waren 12 und 8 → 10; Zeilenlücke 24 − 11 = 13
    expect(g.gap).toEqual({ x: 10, y: 13 });
    expect(move(grid, g.deltas)).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 0, y: 23 }, { x: 20, y: 23 }]);
  });
  it("braucht mindestens zwei Ebenen", () => {
    expect(tidyDeltas([{ x: 0, y: 0, w: 1, h: 1 }])).toBeUndefined();
  });
});

describe("Intelligente Auswahl: Abstandsgriffe", () => {
  it("zeigt Griffe nur bei aufgeräumter Reihe und ändert mit tidyDeltas alle Abstände", () => {
    const row = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }, { x: 40, y: 0, w: 10, h: 10 }];
    const s = smartSpacing(row)!;
    expect(s.kind).toBe("row");
    expect(s.gap.x).toBe(10);
    expect(s.handles).toEqual([{ axis: "x", x: 15, y: 5, len: 10 }, { axis: "x", x: 35, y: 5, len: 10 }]);
    expect(smartSpacing([{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }, { x: 45, y: 0, w: 10, h: 10 }])).toBeUndefined();
    const d = tidyDeltas(row, { x: 4 })!.deltas;
    expect(d.map((q) => q.dx)).toEqual([0, -6, -12]);
  });
  it("Raster: Griffe zwischen Spalten je Zeile und zwischen Zeilen je Spalte", () => {
    const grid = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 15, y: 0, w: 10, h: 10 }, { x: 0, y: 18, w: 10, h: 10 }, { x: 15, y: 18, w: 10, h: 10 }];
    const s = smartSpacing(grid)!;
    expect(s.kind).toBe("grid");
    expect(s.gap).toEqual({ x: 5, y: 8 });
    expect(s.handles.filter((h) => h.axis === "x")).toHaveLength(2);
    expect(s.handles.filter((h) => h.axis === "y")).toEqual([{ axis: "y", x: 5, y: 14, len: 10 }, { axis: "y", x: 20, y: 14, len: 10 }]);
  });
  it("sortiert per Mittelpunkt um: übrige rücken nach, Breiten bleiben", () => {
    const row = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 30, h: 10 }, { x: 60, y: 0, w: 10, h: 10 }];
    const s = smartSpacing(row)!;
    expect(s.slots.map((q) => q.box)).toEqual([0, 1, 2]);
    expect(s.slots[1]).toEqual({ x: 35, y: 5, box: 1 });
    // erste Ebene ans Ende: die breite rückt nach vorn
    const d = reorderDeltas(row, s.gap, 0, 2)!;
    expect(row.map((b, i) => b.x + d[i]!.dx)).toEqual([60, 0, 40]);
    // Raster 2×2: letzte an den Anfang, Zeilenlängen bleiben
    const grid = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 15, y: 0, w: 10, h: 10 }, { x: 0, y: 18, w: 10, h: 10 }, { x: 15, y: 18, w: 10, h: 10 }];
    const g = reorderDeltas(grid, { x: 5, y: 8 }, 3, 0)!;
    expect(grid.map((b, i) => [b.x + g[i]!.dx, b.y + g[i]!.dy])).toEqual([[15, 0], [0, 18], [15, 18], [0, 0]]);
    expect(reorderDeltas(grid, { x: 5, y: 8 }, 9, 0)).toBeUndefined();
  });

  it("nach dem Aufräumen gibt es immer Abstandsgriffe, erneutes Aufräumen verschiebt nichts (auch Raster mit ungleichen Größen)", () => {
    let seed = 7;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 1500; t++) {
      const n = 2 + Math.floor(r() * 7);
      const bs = Array.from({ length: n }, () => ({ x: Math.round(r() * 400), y: Math.round(r() * 300), w: 5 + Math.round(r() * 120), h: 5 + Math.round(r() * 90) }));
      const p = tidyDeltas(bs)!;
      const after = bs.map((b, i) => ({ ...b, x: b.x + p.deltas[i]!.dx, y: b.y + p.deltas[i]!.dy }));
      const s = smartSpacing(after);
      expect(s, JSON.stringify(bs)).toBeDefined();
      expect(s!.gap).toEqual(p.gap);
      expect(tidyDeltas(after)!.deltas.every((d) => !d.dx && !d.dy), JSON.stringify(bs)).toBe(true);
    }
  });
});
