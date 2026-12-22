import { describe, expect, it } from "vitest";
import { imageFilterMatrix } from "@moqli/render";
import { imageFilterCss } from "../src/index.ts";

describe("Bildanpassungen", () => {
  it("ohne Anpassung ist die Farbmatrix die Einheit", () => {
    expect(imageFilterMatrix({})).toEqual([1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]);
  });
  it("Belichtung hellt auf, Sättigung −100 % macht grau", () => {
    const m = imageFilterMatrix({ exposure: 0.5 });
    expect(m[0]).toBeGreaterThan(1.5);
    const g = imageFilterMatrix({ saturation: -1 });
    expect(g.slice(0, 3)).toEqual(g.slice(5, 8)); // alle Kanäle gleich gewichtet
  });
  it("übersetzt in CSS-Filter", () => {
    expect(imageFilterCss({ contrast: 0.5, saturation: -1 })).toBe("contrast(1.5) saturate(0)");
    expect(imageFilterCss({})).toBeUndefined();
  });
});
