import { describe, expect, it } from "vitest";
import { convexHull, deleteAndHeal, ellipseToVector, fitCubic, hullOvershoot, pointOnSegment, subpathsOf, type Vec2, type VectorPath } from "../src/index.ts";

/** Stichproben aller Segmente eines Pfads */
function samples(v: VectorPath, per = 200): Vec2[] {
  const out: Vec2[] = [];
  for (const s of subpathsOf(v)) {
    const segs = s.closed ? s.anchors.length : s.anchors.length - 1;
    for (let i = 0; i < segs; i++) for (let m = 0; m <= per; m++) out.push(pointOnSegment(s, i, m / per));
  }
  return out;
}
const box = (pts: Vec2[]) => ({ minX: Math.min(...pts.map((p) => p.x)), maxX: Math.max(...pts.map((p) => p.x)), minY: Math.min(...pts.map((p) => p.y)), maxY: Math.max(...pts.map((p) => p.y)) });
/** Abstand eines Punkts zum nächsten Stichpunkt */
const near = (p: Vec2, list: Vec2[]) => Math.min(...list.map((q) => Math.hypot(p.x - q.x, p.y - q.y)));

const square: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], closed: true };
const TOL = 0.05; // Rundung der Griffe auf drei Nachkommastellen

describe("Löschen und heilen ohne Überschwingen (Welle 17.1)", () => {
  it("zwei Ecken eines Quadrats: die Kurve bleibt im alten Umriss", () => {
    const h = deleteAndHeal(square, [{ sub: 0, i: 1 }, { sub: 0, i: 2 }])!;
    expect(h.anchors).toHaveLength(2);
    const b = box(samples(h));
    expect(b.maxX).toBeLessThanOrEqual(100 + TOL);
    expect(b.minY).toBeGreaterThanOrEqual(-TOL);
    expect(b.maxY).toBeLessThanOrEqual(100 + TOL);
    // und schmiegt sich an: reicht bis an die alte rechte Kante (vorher 104 px, ohne Anpassung nur 25 px)
    expect(b.maxX).toBeGreaterThan(99);
  });

  it("zwei Ecken eines offenen Pfads: kein Ausschlag über die Ecken hinaus", () => {
    const open: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 50, y: 100 }, { x: 0, y: 100 }], closed: false };
    const h = deleteAndHeal(open, [{ sub: 0, i: 2 }, { sub: 0, i: 3 }])!;
    expect(h.anchors).toHaveLength(4);
    const b = box(samples(h));
    expect(b.maxX).toBeLessThanOrEqual(100 + TOL);
    expect(b.maxX).toBeGreaterThan(95);
    expect(b.minY).toBeGreaterThanOrEqual(-TOL);
    expect(b.maxY).toBeLessThanOrEqual(100 + TOL);
  });

  it("flaches Rechteck: die geheilte Kurve folgt dem langen Verlauf statt zu verkümmern", () => {
    const rect: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 50 }, { x: 0, y: 50 }], closed: true };
    const h = deleteAndHeal(rect, [{ sub: 0, i: 1 }, { sub: 0, i: 2 }])!;
    const b = box(samples(h));
    expect(b.maxX).toBeLessThanOrEqual(300 + TOL);
    expect(b.maxX).toBeGreaterThan(280);
  });

  it("Treppe aus zwei Ecken: Kurve innerhalb der Hülle und nah an den gelöschten Punkten", () => {
    const stair: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 100 }], closed: false };
    const h = deleteAndHeal(stair, [{ sub: 0, i: 1 }, { sub: 0, i: 2 }])!;
    const pts = samples(h);
    const b = box(pts);
    expect(b.minX).toBeGreaterThanOrEqual(-TOL);
    expect(b.maxX).toBeLessThanOrEqual(200 + TOL);
    expect(b.minY).toBeGreaterThanOrEqual(-TOL);
    expect(b.maxY).toBeLessThanOrEqual(100 + TOL);
    // die Mitte des alten Verlaufs (100, 50) liegt auf der Kurve
    expect(near({ x: 100, y: 50 }, pts)).toBeLessThan(2);
  });

  it("Kreis ohne einen Punkt bleibt rund und ragt nicht über den alten Kreis hinaus", () => {
    const h = deleteAndHeal(ellipseToVector(100, 100), [{ sub: 0, i: 1 }])!;
    const pts = samples(h);
    const b = box(pts);
    expect(b.maxX).toBeGreaterThan(95);
    expect(b.maxX).toBeLessThanOrEqual(100 + TOL);
    // rechts hält die Kurve den Radius ungefähr (höchstens 3 px Abweichung)
    for (const p of pts.filter((q) => q.x > 50)) expect(Math.abs(Math.hypot(p.x - 50, p.y - 50) - 50)).toBeLessThan(3);
  });

  it("fitCubic: Griffe werden nur so weit gekürzt, wie die Hülle verlangt", () => {
    // U-Form: Kleinste Quadrate allein schießt rechts hinaus
    const u: Vec2[] = [];
    for (let k = 0; k <= 16; k++) u.push({ x: (100 * k) / 16, y: 0 });
    for (let k = 1; k <= 16; k++) u.push({ x: 100, y: (100 * k) / 16 });
    for (let k = 1; k <= 16; k++) u.push({ x: 100 - (100 * k) / 16, y: 100 });
    const [c1, c2] = fitCubic(u, { x: 1, y: 0 }, { x: 1, y: 0 });
    // Scheitel der Kurve x(0,5) = 0,375 · (c1.x + c2.x) liegt auf der alten Kante
    expect(0.375 * (c1.x + c2.x)).toBeCloseTo(100, 0);
    expect(0.375 * (c1.x + c2.x)).toBeLessThanOrEqual(100 + TOL);
  });

  it("Hülle und Überstand", () => {
    const hull = convexHull([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
    expect(hull).toHaveLength(4);
    expect(hullOvershoot(hull, { x: 5, y: 5 })).toBe(0);
    expect(hullOvershoot(hull, { x: 12, y: 5 })).toBeCloseTo(2, 9);
    expect(hullOvershoot(hull, { x: 5, y: -3 })).toBeCloseTo(3, 9);
  });
});
