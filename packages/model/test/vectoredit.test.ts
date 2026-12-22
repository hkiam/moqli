import { describe, expect, it } from "vitest";
import { smoothStroke, deleteAnchor, nearestOnPath, splitSegment, svgToVector, toggleSmooth, vectorToSvg, subpathsOf, joinSubpaths, withSubpath, nearestOnVector, vectorBounds, mapVector } from "../src/index.ts";

describe("Punktbearbeitung", () => {
  it("liest SVG-Pfade mit einem Teilpfad", () => {
    expect(svgToVector("M0 0L10 0L10 10Z")).toEqual({ anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], closed: true });
    expect(svgToVector("m0 0 h10 v10")).toEqual({ anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], closed: false });
    const c = svgToVector("M0 0C0 5 5 10 10 10")!;
    expect(c.anchors[0]).toEqual({ x: 0, y: 0, out: { x: 0, y: 5 } });
    expect(c.anchors[1]).toEqual({ x: 10, y: 10, in: { x: 5, y: 10 } });
    expect(svgToVector("M0 0A5 5 0 0 1 10 0")).toBeUndefined();
    // geschlossener Pfad mit wiederholtem Startpunkt
    expect(svgToVector("M0 0L10 0L0 0Z")!.anchors).toHaveLength(2);
  });

  it("liest und schreibt mehrere Teilpfade", () => {
    const v = svgToVector("M0 0L10 0L10 10ZM2 2L4 2L4 4Z")!;
    expect(v.anchors).toHaveLength(3);
    expect(v.subpaths).toEqual([{ anchors: [{ x: 2, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }], closed: true }]);
    expect(subpathsOf(v)).toHaveLength(2);
    expect(vectorToSvg(v)).toBe("M0 0L10 0L10 10L0 0ZM2 2L4 2L4 4L2 2Z");
    expect(svgToVector(vectorToSvg(v))).toEqual(v);
    // nach Z ohne M beginnt der nächste Teilpfad am Startpunkt
    expect(subpathsOf(svgToVector("M0 0L5 0Zl0 5")!)[1]).toEqual({ anchors: [{ x: 0, y: 0 }, { x: 0, y: 5 }], closed: false });
    expect(vectorBounds(v)).toEqual({ x: 0, y: 0, w: 10, h: 10 });
    expect(mapVector(v, (p) => ({ x: p.x * 2, y: p.y })).subpaths![0]!.anchors[1]).toEqual({ x: 8, y: 2 });
    const n = nearestOnVector(v, { x: 3, y: 1.9 })!;
    expect(n.sub).toBe(1);
    expect(withSubpath(v, 1, undefined)).toEqual({ anchors: v.anchors, closed: true });
    expect(withSubpath(v, 0, undefined).anchors[0]).toEqual({ x: 2, y: 2 });
    expect(joinSubpaths([{ anchors: [], closed: false }, { anchors: [{ x: 1, y: 1 }], closed: false }])).toEqual({ anchors: [{ x: 1, y: 1 }], closed: false });
  });

  it("teilt Segmente, löscht Punkte und schaltet glatt/Ecke", () => {
    const v = { anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }], closed: false };
    const n = nearestOnPath(v, { x: 4, y: 3 })!;
    expect(n.segment).toBe(0);
    expect(n.point.x).toBeCloseTo(4, 2);
    const s = splitSegment(v, 0, 0.5);
    expect(s.anchors.map((a) => a.x)).toEqual([0, 5, 10]);
    expect(deleteAnchor(s, 1)!.anchors).toHaveLength(2);
    expect(deleteAnchor(v, 0)).toBeUndefined();
    const sm = toggleSmooth(s, 1);
    expect(sm.anchors[1]!.in).toBeDefined();
    expect(toggleSmooth(sm, 1).anchors[1]).toEqual({ x: 5, y: 0 });
    // Kurve teilen: Form bleibt (Mitte liegt auf der alten Kurve)
    const c = svgToVector("M0 0C0 10 10 10 10 0")!;
    const mid = nearestOnPath(c, { x: 5, y: 7.5 })!;
    const sc = splitSegment(c, 0, 0.5);
    expect(sc.anchors[1]!.x).toBeCloseTo(5, 5);
    expect(sc.anchors[1]!.y).toBeCloseTo(7.5, 5);
    expect(mid.dist).toBeLessThan(0.01);
    expect(vectorToSvg(sc)).toMatch(/^M0 0C/);
  });

  it("glättet Freihandlinien", () => {
    const pts = Array.from({ length: 50 }, (_, i) => ({ x: i, y: i % 2 === 0 ? 0 : 0.2 }));
    const v = smoothStroke(pts, 1);
    expect(v.anchors).toHaveLength(2); // fast gerade → zwei Punkte
    const arc = Array.from({ length: 60 }, (_, i) => ({ x: Math.cos(i / 10) * 50, y: Math.sin(i / 10) * 50 }));
    const c = smoothStroke(arc, 0.5);
    expect(c.anchors.length).toBeGreaterThan(3);
    expect(c.anchors[1]!.in).toBeDefined();
    expect(c.anchors[0]!.in).toBeUndefined();
  });
});
