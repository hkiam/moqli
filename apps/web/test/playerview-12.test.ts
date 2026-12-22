import { describe, expect, it } from "vitest";
import type { Node } from "@moqli/model";
import { clampPan, hotspotRects, placeScreen } from "../src/playerview.ts";
import type { ProtoHit } from "../src/prototype.ts";

const hit = (id: string, b: { x: number; y: number; w: number; h: number }, parents: ProtoHit[] = [], address = id): ProtoHit =>
  ({ address, node: { id } as Node, world: [1, 0, 0, 1, b.x, b.y], bounds: b, parents });

describe("Player-Größe (Welle 12.5)", () => {
  const stage = { w: 1000, h: 800 }, pad = 24;
  it("Passend verkleinert höchstens auf die Bühne, nie über 100 %", () => {
    expect(placeScreen("fit", stage, { w: 400, h: 800 }, pad).scale).toBeCloseTo(752 / 800);
    const small = placeScreen("fit", stage, { w: 200, h: 300 }, pad);
    expect(small.scale).toBe(1);
    expect(small.x).toBe(400);
    expect(small.maxPan).toEqual({ x: 0, y: 0 });
  });
  it("Breite füllen skaliert auf die Breite und lässt senkrecht verschieben", () => {
    const p = placeScreen("fill-width", stage, { w: 400, h: 800 }, pad, { x: 0, y: 100 });
    expect(p.scale).toBeCloseTo(952 / 400);
    expect(p.x).toBe(pad);
    expect(p.maxPan.y).toBeCloseTo(800 * p.scale - 752);
    expect(p.y).toBe(pad - 100);
  });
  it("100 % zeigt Originalgröße, Verschieben ist begrenzt", () => {
    const p = placeScreen("actual", stage, { w: 1440, h: 400 }, pad, { x: 5000, y: 50 });
    expect(p.scale).toBe(1);
    expect(p.maxPan).toEqual({ x: 1440 - 952, y: 0 });
    expect(p.x).toBe(pad - (1440 - 952));
    expect(p.y).toBe(200);
    expect(clampPan({ x: -5, y: 900 }, { x: 10, y: 20 })).toEqual({ x: 0, y: 20 });
  });
});

describe("Hotspots nach Fehlklick (Welle 12.5)", () => {
  const root = hit("s", { x: 100, y: 0, w: 300, h: 600 });
  const list = hit("l", { x: 100, y: 100, w: 300, h: 400 }, [root]);
  const a = hit("a", { x: 110, y: 120, w: 80, h: 40 }, [root, list]);
  const b = hit("b", { x: 110, y: 700, w: 80, h: 40 }, [root, list]);
  const c = hit("c", { x: 200, y: 10, w: 50, h: 20 }, [root]);
  const layer = { ox: 50, oy: 20, scale: 2, rect: { x: 50, y: 20, w: 600, h: 1200 } };
  it("zeigt nur Ebenen mit Interaktion, in Bühnen-px, beschnitten auf den Bildschirm", () => {
    const r = hotspotRects([root, list, a, b, c], (h) => h.node.id !== "l", layer, { x: 100, y: 0 });
    // Bildschirm selbst zählt nicht; b liegt unterhalb des Bildschirms
    expect(r).toEqual([{ x: 70, y: 260, w: 160, h: 80 }, { x: 250, y: 40, w: 100, h: 40 }]);
  });
  it("beschneidet auf beschneidende Eltern (Scrollbereich)", () => {
    const clipped = hit("l2", { x: 100, y: 100, w: 300, h: 40 }, [root]);
    clipped.node.clipsContent = true;
    const d = hit("d", { x: 110, y: 120, w: 80, h: 40 }, [root, clipped]);
    expect(hotspotRects([d], () => true, layer, { x: 100, y: 0 })).toEqual([{ x: 70, y: 260, w: 160, h: 40 }]);
  });
});
