import { describe, expect, it } from "vitest";
import type { Matrix } from "@moqli/model";
import { rotationOf, withRotation } from "../src/editing.ts";
import { snapMove, snapPoint, spacingSnap, union } from "../src/snap.ts";

describe("Drehen", () => {
  it("dreht um den Mittelpunkt und liest die Drehung wie Figma", () => {
    const t: Matrix = [1, 0, 0, 1, 10, 20];
    const r = withRotation(t, { x: 100, y: 50 }, 90);
    // gegen den Uhrzeigersinn: x-Achse zeigt nach oben
    expect(r.slice(0, 4)).toEqual([0, -1, 1, 0]);
    // Mittelpunkt (60, 45) bleibt
    expect(r[0] * 50 + r[2] * 25 + r[4]).toBeCloseTo(60);
    expect(r[1] * 50 + r[3] * 25 + r[5]).toBeCloseTo(45);
    expect(rotationOf(r)).toBe(90);
    expect(rotationOf(withRotation(r, { x: 100, y: 50 }, -30))).toBe(-30);
    expect(withRotation(r, { x: 100, y: 50 }, 0)).toEqual(t);
    expect(rotationOf(withRotation(t, { x: 10, y: 10 }, 180))).toBe(180);
  });
});

describe("Smart Guides", () => {
  const targets = [{ x: 0, y: 0, w: 100, h: 100 }, { x: 300, y: 0, w: 50, h: 50 }];
  it("rastet Kanten und Mitten innerhalb der Fangweite ein", () => {
    const r = snapMove({ x: 103, y: 47, w: 20, h: 20 }, targets, 5);
    // linke Kante 103 → rechte Kante von A (100); Oberkante 47 → Mitte von A (50)
    expect(r.dx).toBe(-3);
    expect(r.dy).toBe(3);
    expect(r.guides.some((g) => g.axis === "x" && g.pos === 100)).toBe(true);
    expect(r.guides.some((g) => g.axis === "y" && g.pos === 50)).toBe(true);
  });
  it("lässt außerhalb der Fangweite in Ruhe", () => {
    const r = snapMove({ x: 150, y: 200, w: 20, h: 20 }, targets, 5);
    expect([r.dx, r.dy, r.guides.length]).toEqual([0, 0, 0]);
  });
  it("rastet Griffe nur auf ihren Achsen ein", () => {
    const r = snapPoint({ x: 298, y: 52 }, targets, 5, { x: true, y: false });
    expect([r.dx, r.dy]).toEqual([2, 0]);
    expect(r.guides).toEqual([{ axis: "x", pos: 300, from: 0, to: 52 }]);
  });
  it("umschließendes Rechteck", () => {
    expect(union(targets)).toEqual({ x: 0, y: 0, w: 350, h: 100 });
  });
});

describe("gleiche Abstände", () => {
  // Zwei Rechtecke mit 20 Lücke in einer Reihe; Elternrahmen umschließt alles
  const parent = { x: 0, y: 0, w: 500, h: 200 };
  const a = { x: 10, y: 50, w: 50, h: 50 }, b = { x: 80, y: 50, w: 50, h: 50 };

  it("rastet rechts neben dem letzten Nachbarn mit derselben Lücke ein", () => {
    const box = { x: 153, y: 50, w: 50, h: 50 };
    expect(spacingSnap(box, [parent, a, b], 5, "x")).toBeCloseTo(-3);
    const r = snapMove(box, [parent, a, b], 5);
    expect(r.dx).toBeCloseTo(-3);
    const marks = r.guides.filter((g) => g.gap !== undefined);
    expect(marks.map((g) => g.gap)).toEqual([20, 20]);
    expect(marks.every((g) => g.axis === "y" && g.pos === 75)).toBe(true);
  });

  it("rastet mittig zwischen zwei Nachbarn ein", () => {
    const c = { x: 200, y: 50, w: 50, h: 50 };
    const box = { x: 148, y: 60, w: 30, h: 20 };
    // Raum 130..200, Box 30 breit → mittig bei x = 150
    expect(spacingSnap(box, [parent, b, c], 5, "x")).toBeCloseTo(2);
  });

  it("ignoriert Ebenen außerhalb der Reihe", () => {
    const far = { x: 300, y: 150, w: 20, h: 20 };
    expect(spacingSnap({ x: 300, y: 0, w: 20, h: 20 }, [parent, far], 5, "x")).toBeUndefined();
  });
});
