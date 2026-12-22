import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { createContext, polygonSvg, renderToPng } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";

const RED = { r: 1, g: 0, b: 0, a: 1 };
const paint = { type: "solid" as const, color: RED, opacity: 1, visible: true, blendMode: "normal" as const };

/** Knoten auf 60×60 rendern, Pixelleser (RGBA) zurück */
async function render(extra: Partial<Node>, outline = false): Promise<(x: number, y: number) => number[]> {
  const ck = await loadCanvasKit();
  const node = {
    id: "n", type: "rectangle", name: "n", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [1, 0, 0, 1, 10, 10], size: { x: 40, y: 40 }, fills: [paint], effects: [], clipsContent: false, isMask: false, ...extra,
  } as Node;
  const page = { ...node, id: "p", type: "page", parentId: null, fills: [], effects: [], stroke: undefined, transform: [1, 0, 0, 1, 0, 0] } as Node;
  const doc = { nodes: { p: page, n: node }, paths: {}, variables: {}, styles: {} } as unknown as MoqliDocument;
  const png = renderToPng({ ...createContext(ck, doc, new Map()), outline }, { pageId: "p", region: { x: 0, y: 0, width: 60, height: 60 }, scale: 1, background: null });
  const img = ck.MakeImageFromEncoded(png)!;
  const px = img.readPixels(0, 0, { width: 60, height: 60, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
  img.delete();
  return (x, y) => Array.from(px.slice((y * 60 + x) * 4, (y * 60 + x) * 4 + 4));
}

describe("Eigene Grundformen", () => {
  it("Polygon und Stern füllen den Rahmen, erste Ecke oben", () => {
    expect(polygonSvg({ type: "polygon", size: { x: 40, y: 40 } })).toMatch(/^M20\.000 0\.000 L40\.000 40\.000 L0\.000 40\.000 Z$/);
    const star = polygonSvg({ type: "star", size: { x: 100, y: 100 }, polygon: { points: 4, innerRadius: 0.5 } });
    expect(star.split("L")).toHaveLength(8);
  });

  it("Dreieck: Spitze oben schmal, unten breit", async () => {
    const at = await render({ type: "polygon" });
    expect(at(30, 46)[3]).toBe(255); // unten mittig
    expect(at(12, 46)[3]).toBeGreaterThan(0); // unten links
    expect(at(12, 14)[3]).toBe(0); // oben links leer
  });

  it("Stern ohne Figma-Geometrie, Innenradius lässt Lücken", async () => {
    const at = await render({ type: "star", polygon: { points: 5, innerRadius: 0.3 } });
    expect(at(30, 30)[3]).toBe(255);
    expect(at(30, 16)[3]).toBe(255); // obere Zacke
    expect(at(14, 48)[3]).toBe(0); // zwischen den unteren Zacken
  });

  it("Ellipse mit Bogen: Kreissegment, Ring und Ringstück", async () => {
    // Viertel unten rechts weggelassen: Bogen von 0 bis 270° (rechts → unten → links → oben)
    const pie = await render({ type: "ellipse", arc: { start: 0, end: Math.PI * 1.5, inner: 0 } });
    expect(pie(20, 40)[3]).toBe(255); // unten links (im Bogen)
    expect(pie(40, 20)[3]).toBe(0); // oben rechts (fehlt)
    const ring = await render({ type: "ellipse", arc: { start: 0, end: Math.PI * 2, inner: 0.5 } });
    expect(ring(30, 30)[3]).toBe(0); // Loch
    expect(ring(30, 13)[3]).toBe(255); // Ring oben
    const part = await render({ type: "ellipse", arc: { start: Math.PI, end: Math.PI * 2, inner: 0.5 } });
    expect(part(30, 13)[3]).toBe(255); // obere Hälfte
    expect(part(30, 47)[3]).toBe(0); // untere Hälfte fehlt
    expect(part(30, 30)[3]).toBe(0);
  });

  it("gestrichelte Linie mit Pfeilspitze am Ende", async () => {
    const line = await render({ type: "line", size: { x: 40, y: 0 }, transform: [1, 0, 0, 1, 10, 30], fills: [], stroke: { paints: [paint], weight: 2, align: "center", join: "miter", cap: "none" } });
    expect(line(20, 30)[3]).toBeGreaterThan(0);
    const dashed = await render({ type: "line", size: { x: 40, y: 0 }, transform: [1, 0, 0, 1, 10, 30], fills: [], stroke: { paints: [paint], weight: 2, align: "center", join: "miter", cap: "none", dashes: [4, 4], ends: { end: "arrow-equilateral" } } });
    // Striche 10–14, Lücke 14–18 …
    expect(dashed(12, 30)[3]).toBeGreaterThan(0);
    expect(dashed(16, 30)[3]).toBe(0);
    // Pfeilspitze am Ende geht über die Linienstärke hinaus
    expect(dashed(46, 33)[3]).toBeGreaterThan(0);
    expect(line(46, 33)[3]).toBe(0);
  });
});

describe("Umriss-Ansicht", () => {
  it("zeigt nur die Kontur der Form, ohne Füllung", async () => {
    const at = await render({}, true);
    expect(at(30, 30)[3]).toBe(0);
    expect(at(10, 30)[3]).toBeGreaterThan(0);
    expect(at(10, 30)[0]).toBeLessThan(80);
  });
});
