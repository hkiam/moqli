import { describe, expect, it } from "vitest";
import type { Effect, MoqliDocument, Node } from "@moqli/model";
import { createContext, renderToPng } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";

const RED = { r: 1, g: 0, b: 0, a: 1 }, BLACK = { r: 0, g: 0, b: 0, a: 1 }, BLUE = { r: 0, g: 0, b: 1, a: 1 };
const shadow = (type: "drop-shadow" | "inner-shadow", spread: number, x = 0, color = BLACK): Effect =>
  ({ type, color, offset: { x, y: 0 }, radius: 0, spread, visible: true, blendMode: "normal" });

/** 20×20-Fläche bei (10,10) auf 40×40; gibt eine Funktion zum Lesen der Pixel (RGBA) zurück */
async function render(extra: Partial<Node>): Promise<(x: number, y: number) => number[]> {
  const ck = await loadCanvasKit();
  const node: Node = {
    id: "n", type: "rectangle", name: "n", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [1, 0, 0, 1, 10, 10], size: { x: 20, y: 20 }, fills: [{ type: "solid", color: RED, opacity: 1, visible: true, blendMode: "normal" }],
    effects: [], clipsContent: false, isMask: false, ...extra,
  } as Node;
  const page = { ...node, id: "p", type: "page", parentId: null, fills: [], effects: [], transform: [1, 0, 0, 1, 0, 0] } as Node;
  const doc = { nodes: { p: page, n: node }, paths: {}, variables: {}, styles: {} } as unknown as MoqliDocument;
  const png = renderToPng(createContext(ck, doc, new Map()), { pageId: "p", region: { x: 0, y: 0, width: 40, height: 40 }, scale: 1, background: null });
  const img = ck.MakeImageFromEncoded(png)!;
  const px = img.readPixels(0, 0, { width: 40, height: 40, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
  img.delete();
  return (x, y) => Array.from(px.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 4));
}

describe("Schatten", () => {
  it("Ausbreitung vergrößert den Schlagschatten", async () => {
    const at = await render({ effects: [shadow("drop-shadow", 4)] });
    expect(at(7, 20)).toEqual([0, 0, 0, 255]);
    expect(at(5, 20)[3]).toBe(0);
    expect(at(20, 20)).toEqual([255, 0, 0, 255]);
  });

  it("negative Ausbreitung verkleinert ihn", async () => {
    const at = await render({ effects: [shadow("drop-shadow", -4, 8)] });
    // Schatten reicht nur bis 10+20+8-4 = 34
    expect(at(32, 20)[3]).toBe(255);
    expect(at(35, 20)[3]).toBe(0);
  });

  it("Rahmen ohne Beschnitt: Figma ignoriert die Ausbreitung", async () => {
    const at = await render({ type: "frame", effects: [shadow("drop-shadow", 4)] });
    expect(at(7, 20)[3]).toBe(0);
    const clipped = await render({ type: "frame", clipsContent: true, effects: [shadow("drop-shadow", 4)] });
    expect(clipped(7, 20)[3]).toBe(255);
  });

  it("mehrere Schatten werfen keinen Schatten voneinander", async () => {
    const at = await render({ size: { x: 6, y: 20 }, effects: [shadow("drop-shadow", 0, 8), shadow("drop-shadow", 0, 16, BLUE)] });
    expect(at(19, 20)).toEqual([0, 0, 0, 255]); // erster Schatten 18..24
    expect(at(30, 20)).toEqual([0, 0, 255, 255]); // zweiter 26..32
    expect(at(36, 20)[3]).toBe(0); // Schatten des Schattens läge bei 34..40
  });

  it("Ausbreitung beim Innenschatten verkleinert die Aussparung", async () => {
    const at = await render({ effects: [shadow("inner-shadow", 4)] });
    expect(at(12, 20)).toEqual([0, 0, 0, 255]);
    expect(at(20, 20)).toEqual([255, 0, 0, 255]);
    const none = await render({ effects: [shadow("inner-shadow", 0)] });
    expect(none(12, 20)).toEqual([255, 0, 0, 255]);
  });
});

describe("Geglättete Ecken", () => {
  it("zeichnet neue Ebenen mit geglätteten Ecken (Kanten weicher als beim Kreisbogen)", async () => {
    const size = { x: 30, y: 30 };
    const plain = await render({ size, cornerRadius: 7 });
    const smooth = await render({ size, cornerRadius: 7, cornerSmoothing: 1 });
    let diff = 0;
    for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) diff += Math.abs(plain(x, y)[3]! - smooth(x, y)[3]!);
    expect(diff).toBeGreaterThan(100);
    expect(smooth(25, 25)).toEqual([255, 0, 0, 255]);
    expect(smooth(10, 10)[3]).toBe(0);
  });
});
