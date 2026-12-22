import { describe, expect, it } from "vitest";
import { vectorBounds, vectorToSvg } from "@moqli/model";
import { newVector, scaledVector, vectorFields } from "../src/vectoredit.ts";

describe("Stift", () => {
  it("erzeugt SVG-Pfade mit Geraden und Kurven", () => {
    expect(vectorToSvg({ anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }], closed: false })).toBe("M0 0L10 0");
    expect(vectorToSvg({ anchors: [{ x: 0, y: 0, out: { x: 5, y: -5 } }, { x: 10, y: 0, in: { x: 5, y: -5 } }], closed: true })).toBe("M0 0C5 -5 5 -5 10 0L0 0Z");
  });

  it("berechnet die genaue Begrenzung von Kurven", () => {
    // Bogen nach oben: Scheitel bei t = 0,5 → y = 0,75 × (−4) = −3
    const b = vectorBounds({ anchors: [{ x: 0, y: 0, out: { x: 0, y: -4 } }, { x: 10, y: 0, in: { x: 10, y: -4 } }], closed: false });
    expect(b.x).toBe(0); expect(b.w).toBe(10);
    expect(b.y).toBeCloseTo(-3); expect(b.h).toBeCloseTo(3);
  });

  it("legt den Knoten auf die Begrenzung und skaliert den Pfad", () => {
    const { node, paths } = newVector("p", "a", [1, 0, 0, 1, 100, 0], [{ x: 110, y: 20 }, { x: 150, y: 50 }], false, 1);
    expect(node.transform).toEqual([1, 0, 0, 1, 10, 20]);
    expect(node.size).toEqual({ x: 40, y: 30 });
    expect(node.vector!.anchors[0]).toEqual({ x: 0, y: 0 });
    expect(Object.values(paths)).toEqual(["M0 0L40 30"]);
    expect(node.derived!.fillGeometry![0]!.pathId).toBe(Object.keys(paths)[0]);
    expect(node.stroke!.weight).toBe(1);
    const v = scaledVector(node, { x: 80, y: 30 })!;
    const r = vectorFields(node.transform, v, node.derived);
    expect(r.fields.size).toEqual({ x: 80, y: 30 });
    expect(Object.values(r.paths)).toEqual(["M0 0L80 30"]);
  });
});
