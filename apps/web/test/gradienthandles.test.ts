import { describe, expect, it } from "vitest";
import { gradientFromHandles, gradientHandles, moveGradientHandle } from "../src/gradienthandles.ts";

const size = { x: 200, y: 100 };
describe("Verlaufsgriffe", () => {
  it("liefert für die Einheitsmatrix Anfang links, Ende rechts", () => {
    const h = gradientHandles("linear-gradient", [1, 0, 0, 1, 0, 0], size);
    expect(h).toEqual([{ x: 0, y: 50 }, { x: 200, y: 50 }, { x: 0, y: 100 }]);
  });
  it("Griffe → Matrix → Griffe ist verlustfrei", () => {
    for (const type of ["linear-gradient", "radial-gradient"] as const) {
      const t = [0.5, 0.3, -0.2, 0.8, 0.1, 0.05] as [number, number, number, number, number, number];
      const back = gradientFromHandles(type, gradientHandles(type, t, size), size);
      back.forEach((v, i) => expect(v).toBeCloseTo(t[i]!, 5));
    }
  });
  it("Ende verschieben dreht die Breite mit", () => {
    const h = moveGradientHandle([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 50 }], 1, { x: 0, y: 100 });
    expect(h[2].x).toBeCloseTo(-50); expect(h[2].y).toBeCloseTo(0);
  });
  it("Breite bleibt senkrecht zur Achse", () => {
    const h = moveGradientHandle([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 50 }], 2, { x: 30, y: 80 });
    expect(h[2]).toEqual({ x: 0, y: 80 });
  });
});
