import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, Paint } from "@moqli/model";
import { createContext, renderToPng } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";

const red: Paint = { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };
const pattern = (extra: Partial<Extract<Paint, { type: "pattern" }>> = {}): Paint => ({ type: "pattern", sourceId: "src", tile: "rect", scale: 1, spacing: { x: 10, y: 10 }, align: "start", opacity: 1, visible: true, blendMode: "normal", ...extra });
const node = (id: string, parentId: string | null, x: number, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, 0], size: { x: 40, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const docWith = (fills: Paint[], srcExtra: Partial<Node> = {}) => ({
  rootId: "p", paths: {}, styles: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    p: node("p", null, 0, { type: "page" }),
    src: node("src", "p", 500, { type: "rectangle", size: { x: 10, y: 10 }, fills: [red], ...srcExtra }),
    t: node("t", "p", 0, { fills }),
  },
} as unknown as MoqliDocument);

async function pixels(doc: MoqliDocument) {
  const ck = await loadCanvasKit();
  const png = renderToPng(createContext(ck, doc, new Map()), { pageId: "p", region: { x: 0, y: 0, width: 40, height: 40 }, scale: 1, background: null });
  const img = ck.MakeImageFromEncoded(png)!;
  const px = img.readPixels(0, 0, { width: 40, height: 40, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
  img.delete();
  return (x: number, y: number) => (px[(y * 40 + x) * 4 + 3]! > 128 ? Array.from(px.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 3)) : "leer");
}

describe("Musterfüllung im Renderer", () => {
  it("wiederholt die Quelle im Raster mit Abstand", async () => {
    const at = await pixels(docWith([pattern()]));
    expect(at(5, 5)).toEqual([255, 0, 0]);
    expect(at(15, 5)).toBe("leer");
    expect(at(25, 25)).toEqual([255, 0, 0]);
    expect(at(5, 15)).toBe("leer");
  });

  it("Sechseck: jede zweite Zeile um eine halbe Kachel versetzt; Größe skaliert die Kachel", async () => {
    const hex = await pixels(docWith([pattern({ tile: "hex-h" })]));
    expect(hex(5, 5)).toEqual([255, 0, 0]);
    expect(hex(5, 25)).toBe("leer");
    expect(hex(15, 25)).toEqual([255, 0, 0]);
    const big = await pixels(docWith([pattern({ scale: 2, spacing: { x: 0, y: 0 } })]));
    expect(big(15, 15)).toEqual([255, 0, 0]);
  });

  it("ausgeblendete Quelle zählt; fehlende oder sich selbst enthaltende Quelle zeichnet nichts", async () => {
    expect((await pixels(docWith([pattern()], { visible: false })))(5, 5)).toEqual([255, 0, 0]);
    expect((await pixels(docWith([pattern({ sourceId: "gibt-es-nicht" })])))(5, 5)).toBe("leer");
    const self = docWith([pattern({ sourceId: "t" })]);
    expect((await pixels(self))(5, 5)).toBe("leer");
  });
});
