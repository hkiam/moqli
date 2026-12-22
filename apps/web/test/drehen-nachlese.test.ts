import { describe, expect, it } from "vitest";
import type { Matrix } from "@moqli/model";
import { INSPECTOR_ROTATE_COMMAND, normalizeDeg, ROTATE_COMMANDS, rotationOf, withRotation } from "../src/editing.ts";
import { layerOrigin } from "../src/viewpos.ts";

const turn = (id: string, t: Matrix, size = { x: 100, y: 50 }) => {
  const deg = ROTATE_COMMANDS.find(([k]) => k === id)![1];
  return withRotation(t, size, normalizeDeg(rotationOf(t) + deg));
};

describe("Inspektor: Um 90° drehen (Nachlese)", () => {
  it("dreht im Uhrzeigersinn wie in Figma (Drehfeld −90°)", () => {
    const t = turn(INSPECTOR_ROTATE_COMMAND, [1, 0, 0, 1, 0, 0]);
    expect(rotationOf(t)).toBe(-90);
    // y nach unten: die lokale x-Achse zeigt nach der Drehung im Uhrzeigersinn nach unten
    expect([t[0], t[1]]).toEqual([0, 1]);
  });
  it("viermal gedrückt ergibt wieder 0°", () => {
    let t: Matrix = [1, 0, 0, 1, 10, 20];
    for (let i = 0; i < 4; i++) t = turn(INSPECTOR_ROTATE_COMMAND, t);
    expect(rotationOf(t)).toBe(0);
    expect([t[4], t[5]]).toEqual([10, 20]);
  });
  it("„nach links“ bleibt gegen den Uhrzeigersinn", () => {
    expect(rotationOf(turn("arrange.rotate90", [1, 0, 0, 1, 0, 0]))).toBe(90);
  });
});

describe("Ansichtsmodus „Maße“: Ursprung wie im Bearbeitungsmodus (Nachlese)", () => {
  it("oberste Ebene: Ursprung der Matrix, nicht der gedrehte Umriss", () => {
    const t = withRotation([1, 0, 0, 1, 100, 200], { x: 400, y: 800 }, -90);
    expect(layerOrigin(t)).toEqual({ x: t[4], y: t[5] });
  });
  it("verschachtelt: im Koordinatensystem des obersten Frames", () => {
    const top: Matrix = [1, 0, 0, 1, 50, 60];
    expect(layerOrigin([1, 0, 0, 1, 70, 90], top)).toEqual({ x: 20, y: 30 });
    // gedrehter oberster Frame: Kind bei (20, 30) relativ zum Frame
    const rt = withRotation([1, 0, 0, 1, 0, 0], { x: 100, y: 100 }, -90);
    const world: Matrix = [rt[0], rt[1], rt[2], rt[3], rt[0] * 20 + rt[2] * 30 + rt[4], rt[1] * 20 + rt[3] * 30 + rt[5]];
    expect(layerOrigin(world, rt)).toEqual({ x: 20, y: 30 });
  });
});

describe("SVG-Option aus der Weltmatrix (Nachlese)", () => {
  it("nur Drehung/Spiegelung, ohne Verschiebung und Elternskalierung", async () => {
    const { svgTransformOf } = await import("../src/exportcore.ts");
    expect(svgTransformOf([1, 0, 0, 1, 50, 60], 100, 40)).toEqual({});
    expect(svgTransformOf([0, 2, -2, 0, 50, 60], 100, 40)).toEqual({ transform: [0, 1, -1, 0, 0, 0] });
  });
});
