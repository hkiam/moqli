import { describe, expect, it } from "vitest";
import { cropRect, cropTransform, dragCrop, fillRect } from "../src/imagecrop.ts";

describe("Bild zuschneiden", () => {
  const size = { x: 200, y: 100 }, img = { w: 400, h: 400 };

  it("Füllen deckt den Knoten mittig ab", () => {
    expect(fillRect(size, img)).toEqual({ x: 0, y: -50, w: 200, h: 200 });
  });

  it("Bildmatrix und Rechteck sind umkehrbar", () => {
    const r = { x: -30, y: -80, w: 260, h: 260 };
    const t = cropTransform(r, size);
    const back = cropRect(t, size, img);
    expect(back.x).toBeCloseTo(-30); expect(back.y).toBeCloseTo(-80);
    expect(back.w).toBeCloseTo(260); expect(back.h).toBeCloseTo(260);
    // Ecke (0,0) des Knotens liegt bei (30/260, 80/260) im Bild
    expect(t[4]).toBeCloseTo(30 / 260); expect(t[5]).toBeCloseTo(80 / 260);
  });

  it("Ecke ziehen hält das Seitenverhältnis und die Gegenecke", () => {
    const r = { x: 0, y: -50, w: 200, h: 200 };
    const s = dragCrop(r, 2, { x: 300, y: 160 }, { x: 200, y: 150 });
    expect(s.x).toBe(0); expect(s.y).toBe(-50);
    expect(s.w).toBeCloseTo(300); expect(s.h).toBeCloseTo(300);
    const m = dragCrop(r, "move", { x: 10, y: 5 }, { x: 0, y: 0 });
    expect(m).toEqual({ x: 10, y: -45, w: 200, h: 200 });
  });
});
