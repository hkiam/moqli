import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, Stroke } from "@moqli/model";
import { createContext, renderToPng } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";

const solid = (r: number, g: number, b: number) => ({ type: "solid" as const, color: { r, g, b, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const });

/** Text aus einer quadratischen Glyphe (Em-Einheiten, y nach oben): bei Größe 20 die Fläche x 10..20, y 20..30 */
async function render(stroke: Partial<Stroke>, extra: Partial<Node> = {}): Promise<(x: number, y: number) => number[]> {
  const ck = await loadCanvasKit();
  const text = {
    id: "t", type: "text", name: "t", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 40 }, fills: [solid(0, 0, 1)], effects: [], clipsContent: false, isMask: false,
    text: { characters: "x", style: {} },
    stroke: { paints: [solid(1, 0, 0)], weight: 2, align: "outside", join: "miter", cap: "none", ...stroke },
    derived: { text: { glyphs: [{ pathId: "g", x: 10, y: 30, fontSize: 20 }], layoutSize: { x: 40, y: 40 } } },
    ...extra,
  } as unknown as Node;
  const page = { ...text, id: "p", type: "page", parentId: null, fills: [], stroke: undefined, derived: undefined } as unknown as Node;
  const doc = { nodes: { p: page, t: text }, paths: { g: "M0 0L0.5 0L0.5 0.5L0 0.5Z", big: "M0 0L40 0L40 40L0 40Z" }, variables: {}, styles: {} } as unknown as MoqliDocument;
  const png = renderToPng(createContext(ck, doc, new Map()), { pageId: "p", region: { x: 0, y: 0, width: 40, height: 40 }, scale: 1, background: null });
  const img = ck.MakeImageFromEncoded(png)!;
  const px = img.readPixels(0, 0, { width: 40, height: 40, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
  img.delete();
  return (x, y) => Array.from(px.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 4));
}

describe("Text-Kontur", () => {
  it("außen: rund um die Glyphen, Füllung bleibt", async () => {
    const at = await render({});
    expect(at(9, 25)).toEqual([255, 0, 0, 255]);
    expect(at(15, 25)).toEqual([0, 0, 255, 255]);
    expect(at(6, 25)[3]).toBe(0);
  });

  it("innen: nur innerhalb der Glyphen", async () => {
    const at = await render({ align: "inside" });
    expect(at(9, 25)[3]).toBe(0);
    expect(at(11, 25)).toEqual([255, 0, 0, 255]);
    expect(at(15, 25)).toEqual([0, 0, 255, 255]);
  });

  it("veraltete Konturgeometrie aus Figma wird bei Texten ignoriert", async () => {
    const at = await render({}, { derived: { strokeGeometry: [{ pathId: "big", windingRule: "nonzero" }], text: { glyphs: [{ pathId: "g", x: 10, y: 30, fontSize: 20 }], layoutSize: { x: 40, y: 40 } } } } as Partial<Node>);
    expect(at(2, 2)[3]).toBe(0);
    expect(at(9, 25)).toEqual([255, 0, 0, 255]);
  });

  it("unsichtbare oder leere Kontur zeichnet nichts", async () => {
    expect((await render({ weight: 0 }))(9, 25)[3]).toBe(0);
    expect((await render({ paints: [{ ...solid(1, 0, 0), visible: false }] }))(9, 25)[3]).toBe(0);
  });
});
