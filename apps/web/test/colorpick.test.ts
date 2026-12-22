import { describe, expect, it } from "vitest";
import { hslToRgb, hsvToRgb, rgbToHsl, rgbToHsv, sameRgb } from "../src/colorpick.ts";

describe("Farbwähler-Umrechnung", () => {
  it("rechnet HSB und RGB hin und zurück", () => {
    expect(rgbToHsv({ r: 1, g: 0, b: 0 })).toEqual({ h: 0, s: 1, v: 1 });
    expect(rgbToHsv({ r: 0, g: 0, b: 1 }).h).toBe(240);
    expect(hsvToRgb({ h: 120, s: 1, v: 1 })).toEqual({ r: 0, g: 1, b: 0 });
    expect(hsvToRgb({ h: 360, s: 1, v: 1 })).toEqual({ r: 1, g: 0, b: 0 });
    for (const c of [{ r: 0.2, g: 0.6, b: 0.9 }, { r: 0.9, g: 0.45, b: 0.1 }, { r: 0.5, g: 0.5, b: 0.5 }]) {
      expect(sameRgb(hsvToRgb(rgbToHsv(c)), c)).toBe(true);
      expect(sameRgb(hslToRgb(rgbToHsl(c)), c)).toBe(true);
    }
  });
  it("HSL: Weiß, Schwarz, Grundfarbe", () => {
    expect(rgbToHsl({ r: 1, g: 1, b: 1 })).toMatchObject({ s: 0, l: 1 });
    expect(hslToRgb({ h: 0, s: 1, l: 0.5 })).toEqual({ r: 1, g: 0, b: 0 });
    expect(hslToRgb({ h: 200, s: 0.5, l: 0 })).toEqual({ r: 0, g: 0, b: 0 });
  });
});
