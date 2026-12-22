import { describe, expect, it } from "vitest";
import { cropRect, gifSize } from "../src/recording.ts";

describe("Prototyp-Aufnahme", () => {
  it("Bereich in Gerätepixeln mit Rand, beschnitten, gerade Maße", () => {
    expect(cropRect({ x: 100, y: 50, w: 393, h: 852 }, 16, 2, { width: 2000, height: 1600 })).toEqual({ x: 168, y: 68, w: 850, h: 1532 });
    // am Rand der Zeichenfläche beschnitten
    const r = cropRect({ x: 5, y: 5, w: 100, h: 100 }, 16, 1, { width: 110, height: 90 });
    expect(r).toEqual({ x: 0, y: 0, w: 110, h: 90 });
  });
  it("GIF höchstens 480 px auf der längeren Seite", () => {
    expect(gifSize(850, 1532)).toEqual({ w: 266, h: 480 });
    expect(gifSize(300, 200)).toEqual({ w: 300, h: 200 });
  });
});
