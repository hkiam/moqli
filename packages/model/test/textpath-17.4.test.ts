/**
 * Welle 17.4: Text auf Pfad – Bogenlänge, Tangente und Lage der Glyphen auf Gerade, Kreisbogen und Bézierkurve.
 */
import { describe, expect, it } from "vitest";
import { ellipseToVector, glyphMatrix, pathFrame, placeOnPath, reversePath, textOnPathFrom, textPathFrame, textPathStart, type StraightLine, type TextOnPath, type VectorPath } from "../src/index.ts";

const LINE: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 200, y: 0 }], closed: false };
const CIRCLE = ellipseToVector(200, 200); // Mitte (100, 100), Radius 100, im Uhrzeigersinn ab oben
const BEZIER: VectorPath = { anchors: [{ x: 0, y: 100, out: { x: 50, y: 0 } }, { x: 200, y: 100, in: { x: 150, y: 0 } }], closed: false };

/** gerade Zeile aus n Glyphen der Breite w */
const straight = (n: number, w = 10): StraightLine => ({
  glyphs: Array.from({ length: n }, (_, i) => ({ pathId: `g${i}`, x: i * w, y: 12, fontSize: 16 })),
  advances: Array.from({ length: n }, () => w), baseline: 12, ascent: 12, descent: -4, width: n * w,
});
const tp = (path: VectorPath, extra: Partial<TextOnPath> = {}): TextOnPath => ({ path, offset: 0, ...extra });

describe("Pfad abtasten", () => {
  it("Gerade: Länge, Punkt und Richtung", () => {
    const f = pathFrame(LINE);
    expect(f.length).toBeCloseTo(200, 6);
    expect(f.at(50)).toEqual({ x: 50, y: 0, angle: 0 });
    // offen: hinter dem Ende auf der Tangente weiter
    expect(f.at(230).x).toBeCloseTo(230, 6);
    expect(f.nearest({ x: 120, y: 30 })).toEqual({ s: 120, dist: 30 });
  });

  it("Kreis: Umfang ≈ 2πr, Tangente im Uhrzeigersinn, läuft im Kreis", () => {
    const f = pathFrame(CIRCLE);
    expect(f.closed).toBe(true);
    expect(f.length).toBeCloseTo(2 * Math.PI * 100, 0);
    const right = f.at(f.length / 4); // rechts außen
    expect(right.x).toBeCloseTo(200, 0);
    expect(right.y).toBeCloseTo(100, 0);
    expect(right.angle).toBeCloseTo(Math.PI / 2, 1); // nach unten
    const again = f.at(f.length / 4 + f.length);
    expect(again.x).toBeCloseTo(right.x, 6);
  });

  it("Bézier: Länge zwischen Sehne und Kontrollpolygon, Scheitel in der Mitte waagerecht", () => {
    const f = pathFrame(BEZIER);
    expect(f.length).toBeGreaterThan(200);
    expect(f.length).toBeLessThan(2 * Math.hypot(50, 100) + 100);
    const top = f.at(f.length / 2);
    expect(top.x).toBeCloseTo(100, 0);
    expect(top.y).toBeCloseTo(25, 0);
    expect(top.angle).toBeCloseTo(0, 1);
  });

  it("umgekehrter Pfad: gleiche Länge, Anfang am alten Ende", () => {
    const r = pathFrame(reversePath(BEZIER));
    expect(r.length).toBeCloseTo(pathFrame(BEZIER).length, 3);
    expect(r.at(0).x).toBeCloseTo(200, 6);
    const c = pathFrame(reversePath(CIRCLE));
    expect(c.length).toBeCloseTo(pathFrame(CIRCLE).length, 3);
    expect(c.at(0)).toMatchObject({ x: 100, y: 0 });
  });
});

describe("Glyphen auf dem Pfad", () => {
  it("Gerade: Glyphen bleiben, wo sie in der Zeile stünden, ohne Drehung", () => {
    const p = placeOnPath(straight(3), tp(LINE, { offset: 20 }), "left");
    expect(p.start).toBe(20);
    expect(p.glyphs.map((g) => [g.x, g.y, g.r])).toEqual([[20, 0, undefined], [30, 0, undefined], [40, 0, undefined]]);
    // Begrenzung: Pfad plus Oberlänge über der Grundlinie
    expect(p.bounds).toMatchObject({ x: 0, y: -12, w: 200 });
  });

  it("Ausrichtung auf offenem Pfad: Mitte und rechts in der Strecke ab dem Startpunkt", () => {
    const f = pathFrame(LINE);
    expect(textPathStart(f, 0, 40, "center")).toBe(80);
    expect(textPathStart(f, 100, 40, "center")).toBe(130);
    expect(textPathStart(f, 0, 40, "right")).toBe(160);
    const c = pathFrame(CIRCLE);
    expect(textPathStart(c, 50, 40, "center")).toBe(30);
  });

  it("Seiten: darüber, mittig, darunter verschieben die Grundlinie quer zum Pfad", () => {
    const y = (side: TextOnPath["side"]) => placeOnPath(straight(1), tp(LINE, { side }), "left").glyphs[0]!.y;
    expect(y("above")).toBe(0);
    expect(y("center")).toBe(4);
    expect(y("below")).toBe(12);
  });

  it("Kreis: jede Glyphe steht tangential, Grundlinie auf dem Kreis", () => {
    const line = straight(8, 12);
    const p = placeOnPath(line, tp(CIRCLE), "left");
    expect(p.glyphs).toHaveLength(8);
    p.glyphs.forEach((g, i) => {
      const r = g.r ?? 0;
      // Mitte der Glyphe auf der Grundlinie liegt auf dem Kreis
      const mx = g.x + Math.cos(r) * 6, my = g.y + Math.sin(r) * 6;
      expect(Math.hypot(mx - 100, my - 100)).toBeCloseTo(100, 0);
      // Drehung = Tangente: senkrecht zum Radius
      const radial = Math.atan2(my - 100, mx - 100);
      expect(Math.abs(Math.cos(radial - r))).toBeLessThan(0.05);
      if (i) expect(r).toBeGreaterThan(p.glyphs[i - 1]!.r ?? 0);
    });
    // Text außen (über der Grundlinie): Begrenzung ragt oben über den Kreis hinaus
    expect(p.bounds.y).toBeLessThan(-5);
  });

  it("Kreis: Text länger als der Umfang endet nach einer Runde", () => {
    const n = Math.ceil((2 * Math.PI * 100) / 10) + 10;
    expect(placeOnPath(straight(n), tp(CIRCLE), "left").glyphs.length).toBeLessThan(n);
  });

  it("Spiegeln: Text auf der anderen Seite, Startpunkt bleibt an seiner Stelle", () => {
    const f = textPathFrame(tp(LINE, { offset: 50, flip: true }));
    expect(f.offset).toBe(150);
    const p = placeOnPath(straight(1), tp(LINE, { offset: 50, flip: true }), "left");
    expect(p.glyphs[0]!.x).toBeCloseTo(50, 6);
    expect(p.glyphs[0]!.r).toBeCloseTo(Math.PI, 4);
    // Oberlänge zeigt jetzt nach unten
    expect(p.bounds.y + p.bounds.h).toBeCloseTo(12, 6);
  });

  it("Bézier: Glyphen folgen der Kurve, Drehung steigt, dann fällt sie", () => {
    const p = placeOnPath(straight(20, 12), tp(BEZIER), "left");
    expect(p.glyphs).toHaveLength(20);
    const rs = p.glyphs.map((g) => g.r ?? 0);
    expect(rs[0]).toBeLessThan(-0.5);
    expect(rs[rs.length - 1]).toBeGreaterThan(-0.3);
    const f = pathFrame(BEZIER);
    for (const g of p.glyphs) expect(f.nearest({ x: g.x, y: g.y }).dist).toBeLessThan(0.5);
  });

  it("Überlauf: abschneiden am Ende oder entlang der Tangente auslaufen", () => {
    const line = straight(30); // 300 px auf 200 px
    expect(placeOnPath(line, tp(LINE), "left").glyphs).toHaveLength(20);
    const v = placeOnPath(line, tp(LINE, { overflow: "visible" }), "left");
    expect(v.glyphs).toHaveLength(30);
    expect(v.glyphs[29]!.x).toBe(290);
  });

  it("Glyphenmatrix: ohne Drehung wie bisher, mit Drehung gedreht und an der Grundlinie gespiegelt", () => {
    expect(glyphMatrix({ pathId: "a", x: 5, y: 6, fontSize: 10 })).toEqual([10, 0, 0, -10, 5, 6]);
    const m = glyphMatrix({ pathId: "a", x: 0, y: 0, fontSize: 10, r: Math.PI / 2 });
    // Em-Punkt (1, 0) → (0, 10): Lesesinn nach unten; (0, 1) (Oberlänge) → (10, 0): nach rechts außen
    expect(m[0] * 1 + m[2] * 0).toBeCloseTo(0, 9);
    expect(m[1] * 1 + m[3] * 0).toBeCloseTo(10, 9);
    expect(m[0] * 0 + m[2] * 1).toBeCloseTo(10, 9);
    expect(m[1] * 0 + m[3] * 1).toBeCloseTo(0, 9);
  });

  it("aus einer Form: Startpunkt an der angeklickten Stelle", () => {
    const t = textOnPathFrom(CIRCLE, { x: 200, y: 100 });
    expect(t.offset).toBeCloseTo((2 * Math.PI * 100) / 4, 0);
    expect(t.path.closed).toBe(true);
  });
});
