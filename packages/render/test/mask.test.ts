import { describe, expect, it } from "vitest";
import type { Color, MoqliDocument, Node } from "@moqli/model";
import { createContext, renderToPng } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";

const rect = (id: string, size: number, position: string, color: Color, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId: "p", position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: size, y: size }, fills: [{ type: "solid", color, opacity: 1, visible: true, blendMode: "normal" }],
  effects: [], clipsContent: false, isMask: false, ...extra,
});

/** Deckkraft des Ergebnisses innen (5,5) und außerhalb der Maske (15,15) */
async function alphaAt(mask: Partial<Node>, maskColor: Color): Promise<[number, number]> {
  const ck = await loadCanvasKit();
  const page: Node = { ...rect("p", 0, "a", maskColor), type: "page", parentId: null, fills: [] };
  const doc = {
    nodes: { p: page, m: rect("m", 10, "a", maskColor, { isMask: true, ...mask }), c: rect("c", 20, "b", { r: 1, g: 0, b: 0, a: 1 }) },
    paths: {}, variables: {}, styles: {},
  } as unknown as MoqliDocument;
  const png = renderToPng(createContext(ck, doc, new Map()), { pageId: "p", region: { x: 0, y: 0, width: 20, height: 20 }, scale: 1, background: null });
  const img = ck.MakeImageFromEncoded(png)!;
  const px = img.readPixels(0, 0, { width: 20, height: 20, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
  img.delete();
  return [px[(5 * 20 + 5) * 4 + 3]!, px[(15 * 20 + 15) * 4 + 3]!];
}

describe("Masken", () => {
  it("Alpha: Deckkraft der Maske gilt", async () => {
    const [inside, outside] = await alphaAt({}, { r: 0, g: 0, b: 1, a: 0.3 });
    expect(inside).toBeGreaterThan(60);
    expect(inside).toBeLessThan(95);
    expect(outside).toBe(0);
  });

  it("Kontur: nur die Form zählt", async () => {
    expect(await alphaAt({ maskType: "outline" }, { r: 0, g: 0, b: 1, a: 0.3 })).toEqual([255, 0]);
  });

  it("Luminanz: hell zeigt, dunkel verbirgt", async () => {
    expect((await alphaAt({ maskType: "luminance" }, { r: 1, g: 1, b: 1, a: 1 }))[0]).toBeGreaterThan(250);
    expect((await alphaAt({ maskType: "luminance" }, { r: 0, g: 0, b: 0, a: 1 }))[0]).toBe(0);
  });
});
