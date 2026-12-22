import { describe, expect, it } from "vitest";
import type { RasterDraw } from "../src/frameraster.ts";
import { changedRegions, drawExtent, imageIds } from "../src/rastercomposite.ts";

type Img = { n: number };
const view = { x: 0, y: 0, w: 1000, h: 1000 };
const img = (n: number): Img => ({ n });
const tile = (i: Img, x: number, y: number, extra: Partial<RasterDraw<Img>> = {}): RasterDraw<Img> =>
  ({ kind: "image", img: i, src: { x: 0, y: 0, w: 10, h: 10 }, dst: { x, y, w: 10, h: 10 }, ...extra }) as RasterDraw<Img>;

describe("Gesamtbild des Übersichtsrasters", () => {
  const a = img(1), b = img(2), c = img(3);
  const base = [tile(a, 0, 0), tile(b, 20, 0), tile(c, 40, 0)];

  it("ohne Vorlage ganz neu zusammensetzen", () => {
    expect(changedRegions(undefined, base, imageIds<Img>(), view)).toBe("all");
  });

  it("gleiche Befehle: keine Bereiche", () => {
    const ids = imageIds<Img>();
    expect(changedRegions(base, base.map((d) => ({ ...d })), ids, view)).toEqual([]);
  });

  it("neues Bild eines Frames: alter und neuer Bereich", () => {
    const ids = imageIds<Img>();
    const next = [base[0]!, tile(img(4), 20, 0), base[2]!];
    expect(changedRegions(base, next, ids, view)).toEqual([{ x: 20, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }]);
  });

  it("verschobener Frame: alter und neuer Bereich", () => {
    const ids = imageIds<Img>();
    const next = [base[0]!, base[1]!, tile(c, 100, 50)];
    expect(changedRegions(base, next, ids, view)).toEqual([{ x: 100, y: 50, w: 10, h: 10 }, { x: 40, y: 0, w: 10, h: 10 }]);
  });

  it("weggefallener Befehl und Platzhalter mit Ausschnitt", () => {
    const ids = imageIds<Img>();
    const ph: RasterDraw<Img> = { kind: "placeholder", rect: { x: 0, y: 100, w: 50, h: 50 }, clip: { x: 0, y: 100, w: 20, h: 20 } };
    expect(drawExtent(ph)).toEqual({ x: 0, y: 100, w: 20, h: 20 });
    expect(changedRegions([...base, ph], base, ids, view)).toEqual([{ x: 0, y: 100, w: 20, h: 20 }]);
  });

  it("andere Reihenfolge gleicher Befehle: ganz neu (Überdeckung)", () => {
    const ids = imageIds<Img>();
    expect(changedRegions(base, [base[1]!, base[0]!, base[2]!], ids, view)).toBe("all");
  });

  it("zu viele oder zu große Bereiche: ganz neu", () => {
    const ids = imageIds<Img>();
    const many = Array.from({ length: 60 }, (_, i) => tile(img(100 + i), i * 15, 500));
    expect(changedRegions(base, [...base, ...many], ids, view)).toBe("all");
    const big = tile(img(9), 0, 0, { dst: { x: 0, y: 0, w: 900, h: 900 } });
    expect(changedRegions(base, [...base, big], ids, view)).toBe("all");
  });
});
