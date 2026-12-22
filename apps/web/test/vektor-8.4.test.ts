import { describe, expect, it } from "vitest";
import { ellipseToVector, subpathsOf, vectorBounds, type VectorPath } from "@moqli/model";
import { runVectorOp } from "../src/vectoredit.ts";

// Welle 8.4: Befehle der Vektor-Leiste
const open: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], closed: false };

describe("Vektor-Leiste", () => {
  it("Verbinden schließt den Pfad und behält die Auswahl", () => {
    const r = runVectorOp(open, [{ sub: 0, i: 0 }, { sub: 0, i: 2 }], "join");
    expect(typeof r).toBe("object");
    if (typeof r === "object") { expect(r.path.closed).toBe(true); expect(r.select).toHaveLength(2); }
  });

  it("Löschen und heilen braucht gewählte Punkte und lässt den Pfad nicht verschwinden", () => {
    expect(runVectorOp(open, [], "heal")).toMatch(/Punkte wählen/);
    expect(runVectorOp(open, [0, 1, 2].map((i) => ({ sub: 0, i })), "heal")).toMatch(/nichts übrig/);
    const r = runVectorOp(ellipseToVector(40, 40), [{ sub: 0, i: 0 }], "heal");
    expect(typeof r === "object" && r.path.anchors.length).toBe(3);
  });

  it("Vereinfachen meldet, wie viele Punkte wegfallen – oder dass nichts zu tun ist", () => {
    const dense: VectorPath = { anchors: [0, 1, 2, 3, 4].map((x) => ({ x, y: 0 })), closed: false };
    const r = runVectorOp(dense, [], "simplify");
    expect(typeof r === "object" && r.message).toBe("3 von 5 Punkten entfernt.");
    expect(runVectorOp(open, [], "simplify")).toMatch(/so einfach/);
  });

  it("Versatz wirkt auf alle Teilpfade, 0 ändert nichts", () => {
    expect(runVectorOp(open, [], "offset", 0)).toMatch(/ändert nichts/);
    const two: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], closed: true, subpaths: [{ anchors: [{ x: 20, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }], closed: true }] };
    const r = runVectorOp(two, [], "offset", 1);
    if (typeof r !== "object") throw new Error(r);
    expect(subpathsOf(r.path)).toHaveLength(2);
    expect(vectorBounds({ anchors: r.path.anchors, closed: true })).toEqual({ x: -1, y: -1, w: 12, h: 12 });
  });
});
