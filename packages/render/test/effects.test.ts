import { describe, expect, it } from "vitest";
import type { Effect, MoqliDocument, Node } from "@moqli/model";
import { createContext, noisePixels, renderToPng } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";

const RED = { r: 1, g: 0, b: 0, a: 1 }, BLACK = { r: 0, g: 0, b: 0, a: 1 }, WHITE = { r: 1, g: 1, b: 1, a: 1 };
const solid = (color: typeof RED) => ({ type: "solid" as const, color, opacity: 1, visible: true, blendMode: "normal" as const });
const rect = (id: string, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId: "p", position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);

/** Knoten auf einer 40×40-Seite rendern; gibt eine Funktion zum Lesen der Pixel (RGBA) zurück */
async function render(nodes: Node[]): Promise<(x: number, y: number) => number[]> {
  const ck = await loadCanvasKit();
  const page = rect("p", 0, 0, 40, 40, { type: "page", parentId: null } as Partial<Node>);
  const doc = { nodes: Object.fromEntries([page, ...nodes].map((n) => [n.id, n])), paths: {}, variables: {}, styles: {} } as unknown as MoqliDocument;
  const png = renderToPng(createContext(ck, doc, new Map()), { pageId: "p", region: { x: 0, y: 0, width: 40, height: 40 }, scale: 1, background: null });
  const img = ck.MakeImageFromEncoded(png)!;
  const px = img.readPixels(0, 0, { width: 40, height: 40, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
  img.delete();
  return (x, y) => Array.from(px.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 4));
}

/** Hintergrund: links schwarz, rechts weiß */
const halves = () => [rect("a", 0, 0, 20, 40, { fills: [solid(BLACK)] }), rect("b", 20, 0, 20, 40, { fills: [solid(WHITE)] })];
const down = { start: { x: 0.5, y: 0 }, end: { x: 0.5, y: 1 } };

describe("Progressive Unschärfe", () => {
  it("Ebene: oben scharf, unten weich", async () => {
    const blur: Effect = { type: "layer-blur", radius: 16, visible: true, progressive: { startRadius: 0, ...down } };
    const at = await render([rect("n", 10, 10, 20, 20, { fills: [solid(RED)], effects: [blur] })]);
    expect(at(8, 12)[3]).toBeLessThan(20);
    expect(at(8, 28)[3]).toBeGreaterThan(40);
    expect(at(20, 20)[0]).toBeGreaterThan(200);
  });

  it("Hintergrund: oben scharf, unten weich; gleichmäßig ohne Verlauf", async () => {
    const blur: Effect = { type: "background-blur", radius: 20, visible: true, progressive: { startRadius: 0, ...down } };
    const at = await render([...halves(), rect("n", 0, 0, 40, 40, { effects: [blur] })]);
    expect(at(21, 1)[0]).toBeGreaterThan(240);
    expect(at(21, 38)[0]).toBeLessThan(220);
    expect(at(21, 38)[0]).toBeGreaterThan(60);
    const even = await render([...halves(), rect("n", 0, 0, 40, 40, { effects: [{ type: "background-blur", radius: 20, visible: true }] })]);
    expect(even(21, 1)[0]).toBeLessThan(220);
  });
});

describe("Rauschen", () => {
  it("Kachel ist reproduzierbar und folgt der Dichte", () => {
    const e = { type: "noise", noise: "mono", color: BLACK, size: 1, density: 0.3, opacity: 1, visible: true } as const;
    const a = noisePixels(e, 64), b = noisePixels(e, 64);
    expect(a).toEqual(b);
    let hits = 0;
    for (let i = 3; i < a.length; i += 4) if (a[i]) hits++;
    expect(hits / (64 * 64)).toBeGreaterThan(0.25);
    expect(hits / (64 * 64)).toBeLessThan(0.35);
    expect(noisePixels({ ...e, density: 0 }, 8).every((v) => v === 0)).toBe(true);
    const duo = noisePixels({ ...e, noise: "duo", secondaryColor: WHITE }, 8);
    for (let i = 3; i < duo.length; i += 4) expect(duo[i]).toBe(255);
  });

  it("liegt über der Füllung und nur innerhalb der Form", async () => {
    const noise: Effect = { type: "noise", noise: "mono", color: BLACK, size: 1, density: 0.5, opacity: 1, visible: true };
    const at = await render([rect("n", 10, 10, 20, 20, { fills: [solid(WHITE)], effects: [noise] })]);
    let dark = 0;
    for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) if (at(x, y)[0]! < 128) dark++;
    expect(dark / 400).toBeGreaterThan(0.35);
    expect(dark / 400).toBeLessThan(0.65);
    expect(at(5, 5)[3]).toBe(0);
  });
});

describe("Glas", () => {
  it("Lichtsaum an der beleuchteten Kante heller als gegenüber", async () => {
    const glass: Effect = { type: "glass", frost: 0, refraction: 0, depth: 20, dispersion: 0, lightAngle: -45, lightIntensity: 1, visible: true };
    const at = await render([rect("bg", 0, 0, 40, 40, { fills: [solid(BLACK)] }), rect("n", 4, 4, 32, 32, { effects: [glass] })]);
    expect(at(5, 20)[0]!).toBeGreaterThan(at(34, 20)[0]! + 20);
    expect(at(20, 20)[0]).toBeLessThan(10);
  });

  it("Milchglas zeichnet den Hintergrund weich", async () => {
    const glass: Effect = { type: "glass", frost: 16, refraction: 0, depth: 20, dispersion: 0, lightAngle: -45, lightIntensity: 0, visible: true };
    const at = await render([...halves(), rect("n", 0, 0, 40, 40, { effects: [glass] })]);
    expect(at(21, 20)[0]).toBeLessThan(230);
    expect(at(18, 20)[0]).toBeGreaterThan(25);
  });
});
