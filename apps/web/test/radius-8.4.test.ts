import { describe, expect, it } from "vitest";
import { draggedRadius, radiusHandleAt, radiusHandlePoints, showRadiusHandles, withRadius } from "../src/radiushandles.ts";

// Welle 8.4: Radiusgriffe in den Ecken
const size = { x: 200, y: 100 };

describe("Radiusgriffe", () => {
  it("erscheinen erst ab ausreichender Größe auf dem Bildschirm", () => {
    expect(showRadiusHandles(size, 1)).toBe(true);
    expect(showRadiusHandles(size, 0.3)).toBe(false);
  });

  it("liegen auf der Diagonale: mindestens 12 px von der Ecke, sonst beim Radius, höchstens in der Mitte der kurzen Seite", () => {
    expect(radiusHandlePoints(size, [0, 0, 0, 0], 1)).toEqual([{ x: 12, y: 12 }, { x: 188, y: 12 }, { x: 188, y: 88 }, { x: 12, y: 88 }]);
    expect(radiusHandlePoints(size, [20, 0, 0, 0], 2)[0]).toEqual({ x: 20, y: 20 });
    expect(radiusHandlePoints(size, [500, 0, 0, 0], 1)[0]).toEqual({ x: 50, y: 50 });
    expect(radiusHandleAt(size, [0, 0, 0, 0], 1, { x: 186, y: 90 }, 6)).toBe(2);
    expect(radiusHandleAt(size, [0, 0, 0, 0], 1, { x: 100, y: 50 }, 6)).toBe(-1);
  });

  it("Ziehen zur Mitte vergrößert den Radius ohne Sprung, begrenzt auf die halbe kurze Seite", () => {
    expect(draggedRadius(size, 0, 0, { x: 12, y: 12 }, { x: 22, y: 22 })).toBe(10);
    expect(draggedRadius(size, 2, 8, { x: 188, y: 88 }, { x: 178, y: 78 })).toBe(18);
    expect(draggedRadius(size, 0, 10, { x: 12, y: 12 }, { x: 0, y: 0 })).toBe(0);
    expect(draggedRadius(size, 0, 0, { x: 12, y: 12 }, { x: 150, y: 150 })).toBe(50);
  });

  it("ohne ⌥ alle Ecken, mit ⌥ nur eine (gleiche Werte werden wieder zur Zahl)", () => {
    expect(withRadius(4, 1, 12, false)).toBe(12);
    expect(withRadius(4, 1, 12, true)).toEqual([4, 12, 4, 4]);
    expect(withRadius([4, 12, 4, 4], 1, 4, true)).toBe(4);
    expect(withRadius(undefined, 3, 6, true)).toEqual([0, 0, 0, 6]);
  });
});
