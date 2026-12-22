import { describe, expect, it } from "vitest";
import { colorAt, insertStop, insertStopInGap, moveStop, nudgeStop, positionInBar, removeStop, sortStops, type Stop } from "../src/gradientstops.ts";

const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 0 };
const close = (c: { r: number; g: number; b: number; a: number }, e: typeof c) => (["r", "g", "b", "a"] as const).forEach((k) => expect(c[k]).toBeCloseTo(e[k], 9));
const two: Stop[] = [{ position: 1, color: blue }, { position: 0, color: red }];

describe("Farbstopps der Verlaufsleiste", () => {
  it("sortiert stabil nach Position", () => {
    const s = sortStops([{ position: 0.5, color: red }, { position: 0.2, color: blue }, { position: 0.5, color: blue }]);
    expect(s.map((q) => q.position)).toEqual([0.2, 0.5, 0.5]);
    expect(s[1]!.color).toBe(red);
  });

  it("interpoliert die Farbe zwischen den Nachbarstopps, außerhalb gilt der Randstopp", () => {
    expect(colorAt(two, 0.25)).toEqual({ r: 0.75, g: 0, b: 0.25, a: 0.75 });
    const inner: Stop[] = [{ position: 0.2, color: red }, { position: 0.8, color: blue }];
    expect(colorAt(inner, 0.1)).toEqual(red);
    expect(colorAt(inner, 0.9)).toEqual(blue);
    close(colorAt(inner, 0.5), { r: 0.5, g: 0, b: 0.5, a: 0.5 });
  });

  it("setzt beim Klick einen Stopp mit der dort interpolierten Farbe und liefert seinen Index", () => {
    const r = insertStop(two, 0.5);
    expect(r.stops).toHaveLength(3);
    expect(r.index).toBe(1);
    expect(r.stops[1]).toEqual({ position: 0.5, color: { r: 0.5, g: 0, b: 0.5, a: 0.5 } });
  });

  it("klemmt eingefügte Stopps auf 0–100 %", () => {
    expect(insertStop(two, 1.7).stops.at(-1)!.position).toBe(1);
    expect(insertStop(two, -0.3).stops[0]!.position).toBe(0);
  });

  it("setzt den Stopp der Schaltfläche in die größte Lücke", () => {
    const r = insertStopInGap([{ position: 0, color: red }, { position: 0.2, color: red }, { position: 1, color: blue }]);
    expect(r.stops[r.index]!.position).toBe(0.6);
  });

  it("verschiebt einen Stopp, geklemmt, und die Auswahl wandert beim Überholen mit", () => {
    const three = insertStop(two, 0.5).stops;
    const a = moveStop(three, 1, 0.9);
    expect(a.index).toBe(1);
    expect(a.stops[1]!.position).toBe(0.9);
    const b = moveStop(three, 0, 0.7);
    expect(b.index).toBe(1);
    expect(b.stops.map((s) => s.position)).toEqual([0.5, 0.7, 1]);
    expect(b.stops[1]!.color).toEqual(red);
    expect(moveStop(three, 1, 4).stops.at(-1)!.position).toBe(1);
    expect(moveStop(three, 1, -1).stops[0]!.position).toBe(0);
  });

  it("verschiebt mit den Pfeiltasten um ganze Prozent, ohne Fließkommareste", () => {
    const s: Stop[] = [{ position: 0, color: red }, { position: 0.3, color: red }, { position: 1, color: blue }];
    expect(nudgeStop(s, 1, 1).stops[1]!.position).toBe(0.31);
    expect(nudgeStop(s, 1, -10).stops[1]!.position).toBe(0.2);
    expect(nudgeStop(s, 2, 10).stops[2]!.position).toBe(1);
    const past = nudgeStop(s, 1, -40);
    // landet auf 0 % hinter dem dort schon liegenden Stopp (stabile Reihenfolge)
    expect(past.index).toBe(1);
    expect(past.stops[1]!.position).toBe(0);
  });

  it("entfernt Stopps, lässt aber mindestens zwei übrig", () => {
    const three = insertStop(two, 0.5).stops;
    const r = removeStop(three, 2)!;
    expect(r.stops.map((s) => s.position)).toEqual([0, 0.5]);
    expect(r.index).toBe(1);
    expect(removeStop(r.stops, 0)).toBeUndefined();
    expect(removeStop(three, 7)).toBeUndefined();
  });

  it("rechnet die Zeigerposition in der Leiste geklemmt um", () => {
    expect(positionInBar(150, { left: 100, width: 200 })).toBe(0.25);
    expect(positionInBar(50, { left: 100, width: 200 })).toBe(0);
    expect(positionInBar(900, { left: 100, width: 200 })).toBe(1);
    expect(positionInBar(150, { left: 100, width: 0 })).toBe(0);
  });
});
