import { describe, expect, it } from "vitest";
import { previewPlan } from "../src/pixelpreview.ts";

describe("Pixelvorschau", () => {
  const size = { w: 800, h: 600, dpr: 2 };
  it("ändert nichts, wenn aus oder der Bildschirm nicht mehr Pixel zeigt", () => {
    expect(previewPlan(0, { x: 0, y: 0, zoom: 8 }, size)).toBeUndefined();
    expect(previewPlan(2, { x: 0, y: 0, zoom: 1 }, size)).toBeUndefined();
    expect(previewPlan(1, { x: 0, y: 0, zoom: 0.5 }, size)).toBeUndefined();
  });
  it("rastert den Sichtbereich auf das Pixelraster der Vorschau", () => {
    const p = previewPlan(1, { x: 10.4, y: -3.2, zoom: 8 }, size)!;
    expect(p).toMatchObject({ ox: 10, oy: -4, scale: 1 });
    // 800/8 = 100 Einheiten breit, ab 10 statt 10.4 → 101 Pixel + 1 Rand
    expect(p.pw).toBe(102);
    expect(p.ph).toBe(Math.ceil(-3.2 + 75 + 4) + 1);
    const q = previewPlan(2, { x: 10.3, y: 0, zoom: 8 }, size)!;
    expect(q.ox).toBe(10);
    expect(q.pw).toBe(Math.ceil((10.3 + 100 - 10) * 2) + 1);
  });
});
