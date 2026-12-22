import { describe, expect, it } from "vitest";
import { arcField, arcHandles, dragArc, FULL_ARC } from "../src/arcedit.ts";

const size = { x: 100, y: 100 };
describe("Bogengriffe", () => {
  it("Griffe: voller Kreis ohne Anfangsgriff, Innengriff in der Mitte", () => {
    const h = arcHandles(size, FULL_ARC);
    expect(h.start).toBeUndefined();
    expect(h.end.x).toBeCloseTo(93);
    expect(h.inner).toEqual({ x: 50, y: 50 });
  });

  it("Ende ziehen setzt den Bogen, Anfang ziehen lässt das Ende, Innen setzt den Ring", () => {
    const a = dragArc(FULL_ARC, "end", size, { x: 50, y: 0 }); // oben = 270°
    expect(a.end).toBeCloseTo(Math.PI * 1.5);
    const b = dragArc(a, "start", size, { x: 50, y: 100 }); // unten = 90°
    expect([b.start, b.end]).toEqual([expect.closeTo(Math.PI / 2), expect.closeTo(Math.PI * 1.5)]);
    const c = dragArc(b, "inner", size, { x: 50, y: 80 }, true);
    expect(c.inner).toBeCloseTo(0.6);
    // kurz vor dem Anfang rastet der volle Kreis ein
    expect(dragArc(FULL_ARC, "end", size, { x: 99, y: 48 }).end).toBeCloseTo(Math.PI * 2);
    expect(arcField({ start: 0, end: Math.PI * 2, inner: 0 })).toBeUndefined();
  });
});
