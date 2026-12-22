import { describe, expect, it } from "vitest";
import { bendSegment, convertibleToVector, deleteAndHeal, ellipseToVector, joinPoints, moveAnchors, offsetVector, pathDeviation, pointOnSegment, pullHandles, rectToVector, shapeToVector, simplifyVector, subpathsOf, vectorBounds, type VectorPath } from "../src/index.ts";

// Welle 8.4: Vektorbearbeitung wie in Figma
const square: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], closed: true };

describe("Formen in Pfade wandeln", () => {
  it("Rechteck ohne Radius: vier Ecken; mit Radius: zwei Punkte je runder Ecke", () => {
    expect(rectToVector(20, 10).anchors).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }]);
    const r = rectToVector(20, 10, [4, 0, 0, 0]);
    expect(r.anchors).toHaveLength(5);
    expect(r.anchors[0]).toMatchObject({ x: 0, y: 4 });
    expect(r.anchors[1]).toMatchObject({ x: 4, y: 0 });
    expect(vectorBounds(r)).toEqual({ x: 0, y: 0, w: 20, h: 10 });
    // Radius wird auf die halbe kurze Seite begrenzt
    expect(rectToVector(20, 10, 50).anchors[0]).toMatchObject({ x: 0, y: 5 });
  });

  it("Ellipse: vier glatte Punkte, die Begrenzung entspricht dem Rahmen", () => {
    const e = ellipseToVector(40, 20);
    expect(e.anchors).toHaveLength(4);
    expect(vectorBounds(e)).toEqual({ x: 0, y: 0, w: 40, h: 20 });
    // Mitte des ersten Viertelbogens liegt fast auf der Ellipse
    const p = pointOnSegment(e, 0, 0.5);
    expect(((p.x - 20) / 20) ** 2 + ((p.y - 10) / 10) ** 2).toBeCloseTo(1, 3);
  });

  it("Polygon, Stern, Linie; Ellipse mit Bogen bleibt außen vor", () => {
    expect(shapeToVector({ type: "polygon", size: { x: 30, y: 30 }, polygon: { points: 3 } })!.anchors).toHaveLength(3);
    expect(shapeToVector({ type: "star", size: { x: 30, y: 30 }, polygon: { points: 5, innerRadius: 0.4 } })!.anchors).toHaveLength(10);
    expect(shapeToVector({ type: "line", size: { x: 30, y: 0 } })).toEqual({ anchors: [{ x: 0, y: 0 }, { x: 30, y: 0 }], closed: false });
    expect(convertibleToVector({ type: "ellipse", arc: { start: 0, end: Math.PI, inner: 0 } })).toBe(false);
    expect(convertibleToVector({ type: "frame" })).toBe(false);
  });
});

describe("mehrere Punkte bearbeiten", () => {
  it("verschiebt gewählte Punkte samt Griffen über Teilpfade hinweg", () => {
    const v: VectorPath = { ...square, subpaths: [{ anchors: [{ x: 2, y: 2, out: { x: 3, y: 2 } }, { x: 4, y: 4 }], closed: false }] };
    const m = moveAnchors(v, [{ sub: 0, i: 1 }, { sub: 1, i: 0 }], 5, -1);
    expect(m.anchors[1]).toEqual({ x: 15, y: -1 });
    expect(m.anchors[0]).toEqual({ x: 0, y: 0 });
    expect(m.subpaths![0]!.anchors[0]).toEqual({ x: 7, y: 1, out: { x: 8, y: 1 } });
  });

  it("⌘ zieht symmetrische Griffe aus einem Punkt bzw. biegt ein Segment durch den Zeiger", () => {
    expect(pullHandles({ x: 5, y: 5 }, { x: 8, y: 5 })).toEqual({ x: 5, y: 5, out: { x: 8, y: 5 }, in: { x: 2, y: 5 } });
    const line: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 30, y: 0 }], closed: false };
    const b = bendSegment(line, 0, 0.5, { x: 0, y: 6 });
    expect(pointOnSegment(b, 0, 0.5).y).toBeCloseTo(6, 6);
    expect(b.anchors[0]!.out).toBeDefined();
  });
});

describe("Vektor-Menü", () => {
  it("Verbinden schließt einen offenen Pfad bzw. fügt zwei Pfade zusammen", () => {
    const open: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], closed: false };
    const r = joinPoints(open, [{ sub: 0, i: 0 }, { sub: 0, i: 2 }]);
    expect(typeof r).toBe("object");
    expect((r as { path: VectorPath }).path.closed).toBe(true);
    const two: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }], closed: false, subpaths: [{ anchors: [{ x: 20, y: 5 }, { x: 12, y: 0 }], closed: false }] };
    const j = joinPoints(two, [{ sub: 0, i: 1 }, { sub: 1, i: 1 }]) as { path: VectorPath };
    expect(subpathsOf(j.path)).toHaveLength(1);
    expect(j.path.anchors.map((a) => a.x)).toEqual([0, 10, 12, 20]);
    expect(joinPoints(square, [{ sub: 0, i: 0 }, { sub: 0, i: 1 }])).toMatch(/Endpunkte/);
    expect(joinPoints(open, [{ sub: 0, i: 0 }])).toMatch(/genau zwei/);
  });

  it("Löschen und heilen: Gerade bleibt gerade, ein Kreis bleibt fast ein Kreis", () => {
    const line: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }], closed: false };
    expect(deleteAndHeal(line, [{ sub: 0, i: 1 }])).toEqual({ anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }], closed: false });
    const circle = ellipseToVector(100, 100);
    const healed = deleteAndHeal(circle, [{ sub: 0, i: 1 }])!;
    expect(healed.anchors).toHaveLength(3);
    expect(healed.closed).toBe(true);
    // der geheilte Bogen bleibt nah an der alten Kurve (die rechte Seite verschwindet nicht)
    expect(vectorBounds(healed).w).toBeGreaterThan(90);
    // zu wenige Punkte: Teilpfad fällt weg
    expect(deleteAndHeal(line, [{ sub: 0, i: 0 }, { sub: 0, i: 1 }])).toBeUndefined();
  });

  it("Vereinfachen entfernt überflüssige Punkte und hält die Form", () => {
    const dense: VectorPath = { anchors: [0, 2, 4, 6, 8, 10].map((x) => ({ x, y: 0 })).concat([{ x: 10, y: 10 }, { x: 0, y: 10 }]), closed: true };
    const s = simplifyVector(dense, 0.5);
    expect(s.anchors).toHaveLength(4);
    expect(pathDeviation(dense, s)).toBeLessThanOrEqual(0.5);
    // Quadrat lässt sich nicht weiter vereinfachen
    expect(simplifyVector(square, 0.5).anchors).toHaveLength(4);
  });

  it("Versatz: Quadrat wächst nach außen, Kreis bleibt Kreis, Richtung unabhängig vom Umlaufsinn", () => {
    const o = offsetVector(square, 2);
    expect(vectorBounds(o)).toEqual({ x: -2, y: -2, w: 14, h: 14 });
    const ccw: VectorPath = { anchors: [...square.anchors].reverse(), closed: true };
    expect(vectorBounds(offsetVector(ccw, 2))).toEqual({ x: -2, y: -2, w: 14, h: 14 });
    expect(vectorBounds(offsetVector(square, -2))).toEqual({ x: 2, y: 2, w: 6, h: 6 });
    const c = offsetVector(ellipseToVector(20, 20), 5);
    const b = vectorBounds(c);
    expect(b.w).toBeCloseTo(30, 3);
    const p = pointOnSegment(c, 0, 0.5);
    expect(Math.hypot(p.x - 10, p.y - 10)).toBeCloseTo(15, 1);
  });
});

describe("Vereinfachen bei vielen Punkten", () => {
  it("dünnt eine dicht abgetastete Kurve schnell aus", () => {
    const pts = Array.from({ length: 400 }, (_, k) => ({ x: k, y: Math.sin(k / 40) * 30 }));
    const t0 = Date.now();
    const s = simplifyVector({ anchors: pts, closed: false }, 0.5);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(s.anchors.length).toBeLessThan(120);
    expect(s.anchors[0]).toMatchObject({ x: 0, y: 0 });
  });
});

describe("Punktauswahl", () => {
  it("Rahmen wählt Punkte, ⇧ schaltet einzelne um, Entf entfernt mehrere", async () => {
    const { deletePoints, pointsInRect, togglePoint } = await import("../src/index.ts");
    const id = (p: { x: number; y: number }) => p;
    expect(pointsInRect(square, id, { x: -1, y: -1, w: 12, h: 2 })).toEqual([{ sub: 0, i: 0 }, { sub: 0, i: 1 }]);
    expect(pointsInRect(square, (p) => ({ x: p.x + 100, y: p.y }), { x: -1, y: -1, w: 12, h: 2 })).toEqual([]);
    expect(togglePoint([{ sub: 0, i: 1 }], { sub: 0, i: 2 })).toEqual([{ sub: 0, i: 1 }, { sub: 0, i: 2 }]);
    expect(togglePoint([{ sub: 0, i: 1 }, { sub: 0, i: 2 }], { sub: 0, i: 1 })).toEqual([{ sub: 0, i: 2 }]);
    expect(deletePoints(square, [{ sub: 0, i: 0 }])).toEqual({ anchors: square.anchors.slice(1), closed: true });
    expect(deletePoints(square, [{ sub: 0, i: 0 }, { sub: 0, i: 1 }])).toEqual({ anchors: square.anchors.slice(2), closed: false });
    expect(deletePoints(square, [0, 1, 2].map((i) => ({ sub: 0, i })))).toBeUndefined();
  });
});
