import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, Paint } from "@moqli/model";
import { createContext, renderToPng } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";

const fill = (variableId: string): Paint => ({ type: "solid", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal", variable: { variableId } }); // gespeichert: Wert im Standard-Mode
const node = (id: string, parentId: string | null, x: number, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, 0], size: { x: 20, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

// Zwei Frames mit derselben gebundenen Füllung: links Standard (Hell = weiß), rechts Mode Dunkel (schwarz);
// im rechten Frame ein Kind, das den Mode erbt, und eines, das ihn wieder auf Hell stellt
const doc = {
  rootId: "p", paths: {}, styles: {}, assets: {},
  nodes: {
    p: node("p", null, 0, { type: "page" }),
    a: node("a", "p", 0, { fills: [fill("bg")] }),
    b: node("b", "p", 40, { fills: [fill("bg")], size: { x: 40, y: 20 }, variableModes: { T: "dark" } }),
    c: node("c", "b", 0, { size: { x: 10, y: 10 }, fills: [fill("bg")] }),
    d: node("d", "b", 20, { size: { x: 10, y: 10 }, fills: [fill("bg")], variableModes: { T: "light" } }),
  },
  variableCollections: { T: { id: "T", name: "Theme", modes: [{ id: "light", name: "Hell" }, { id: "dark", name: "Dunkel" }], defaultModeId: "light" } },
  variables: { bg: { id: "bg", name: "bg", collectionId: "T", type: "color", valuesByMode: { light: { r: 1, g: 1, b: 1, a: 1 }, dark: { r: 0, g: 0, b: 0, a: 1 } } } },
} as unknown as MoqliDocument;

describe("Variablen-Modes an Ebenen im Renderer", () => {
  it("zeichnet gebundene Farben im geerbten Mode der Ebene", async () => {
    const ck = await loadCanvasKit();
    const png = renderToPng(createContext(ck, doc, new Map()), { pageId: "p", region: { x: 0, y: 0, width: 80, height: 20 }, scale: 1, background: null });
    const img = ck.MakeImageFromEncoded(png)!;
    const px = img.readPixels(0, 0, { width: 80, height: 20, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
    img.delete();
    const at = (x: number, y: number) => Array.from(px.slice((y * 80 + x) * 4, (y * 80 + x) * 4 + 3));
    expect(at(10, 10)).toEqual([255, 255, 255]); // Frame a: Standard-Mode Hell
    expect(at(45, 15)).toEqual([0, 0, 0]); // Frame b: Dunkel
    expect(at(45, 5)).toEqual([0, 0, 0]); // Kind c erbt Dunkel
    expect(at(65, 5)).toEqual([255, 255, 255]); // Kind d stellt Hell ein
  });
});
