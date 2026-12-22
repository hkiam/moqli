/**
 * Strang AG: `drawNodeSteps` zeichnet unterbrechbar auf (Abgabe vor jedem Kind). Das Ergebnis muss pixelgleich zu
 * `drawNode` sein – auch mit Beschnitt, Masken (Alpha, Luminanz), Ebenen für Deckkraft und Schatten, Instanzen mit
 * Überschreibungen und Detailstufe – und auch dann, wenn zwischen den Schritten auf demselben Kontext anderes
 * aufgezeichnet wird (das Übersichtsraster zeichnet zwischen den Portionen weiter).
 */
import { describe, expect, it } from "vitest";
import type { Color, MoqliDocument, Node } from "@moqli/model";
import type { CanvasKit, SkPicture } from "canvaskit-wasm";
import { createContext, drawNode, drawNodeSteps, ROOT_DRAW_STATE, type RenderContext } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";

const fill = (color: Color, opacity = 1) => ({ type: "solid" as const, color, opacity, visible: true, blendMode: "normal" as const });
const node = (id: string, parentId: string, position: string, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, fills: [fill({ r: 1, g: 0, b: 0, a: 1 })],
  effects: [], clipsContent: false, isMask: false, ...extra,
});

/** Frame mit verschachtelten Gruppen, Beschnitt, Masken, Deckkraft, Schatten, Instanzen und vielen kleinen Ebenen */
function testDoc(): MoqliDocument {
  const nodes: Record<string, Node> = {
    p: { ...node("p", "", "a", 0, 0, 0, 0), type: "page", parentId: null, fills: [] },
    f: node("f", "p", "a", 0, 0, 400, 300, { type: "frame", clipsContent: true, fills: [fill({ r: 0.95, g: 0.95, b: 0.9, a: 1 })] }),
    // Gruppe mit Deckkraft und Schatten (eigene Ebene), darin ein beschnittener Rahmen mit Kindern über den Rand
    g: node("g", "f", "a", 10, 10, 180, 120, { type: "frame", opacity: 0.7, fills: [fill({ r: 0.2, g: 0.4, b: 0.9, a: 1 })], effects: [{ type: "drop-shadow", visible: true, color: { r: 0, g: 0, b: 0, a: 0.5 }, offset: { x: 4, y: 4 }, radius: 6, spread: 0, blendMode: "normal" } as Node["effects"][number]] }),
    c: node("c", "g", "a", 20, 20, 100, 60, { type: "frame", clipsContent: true, fills: [fill({ r: 0, g: 0.8, b: 0.3, a: 1 })] }),
    c1: node("c1", "c", "a", 60, 30, 80, 80, { fills: [fill({ r: 0.9, g: 0.1, b: 0.6, a: 1 })] }),
    c2: node("c2", "c", "b", -10, -10, 30, 30, { type: "ellipse", fills: [fill({ r: 1, g: 0.8, b: 0, a: 1 })] }),
    // Alpha-Maske mit zwei maskierten Geschwistern, danach Luminanz-Maske
    m: node("m", "f", "b", 220, 20, 60, 60, { type: "ellipse", isMask: true, fills: [fill({ r: 0, g: 0, b: 0, a: 0.6 })] }),
    m1: node("m1", "f", "c", 200, 0, 100, 100, { fills: [fill({ r: 0.1, g: 0.1, b: 0.8, a: 1 })] }),
    m2: node("m2", "f", "d", 240, 40, 40, 70, { fills: [fill({ r: 0.9, g: 0.3, b: 0.1, a: 1 })] }),
    // Komponente und zwei Instanzen (eine mit überschriebener Füllung)
    k: node("k", "p", "b", 600, 0, 40, 40, { type: "component", fills: [fill({ r: 0.3, g: 0.3, b: 0.3, a: 1 })] }),
    k1: node("k1", "k", "a", 5, 5, 30, 10, { fills: [fill({ r: 1, g: 1, b: 1, a: 1 })] }),
    i1: node("i1", "f", "e", 20, 200, 40, 40, { type: "instance", component: { componentId: "k", overrides: [] } } as Partial<Node>),
    i2: node("i2", "f", "f", 80, 200, 40, 40, { type: "instance", component: { componentId: "k", overrides: [{ path: ["k1"], props: { fills: [fill({ r: 0, g: 0, b: 0, a: 1 })] } }] } } as Partial<Node>),
  };
  // viele kleine Ebenen (Detailstufe lässt sie weg bzw. zeichnet sie)
  for (let i = 0; i < 60; i++) nodes[`s${i}`] = node(`s${i}`, "f", `g${String(i).padStart(2, "0")}`, 150 + (i % 20) * 12, 160 + Math.floor(i / 20) * 12, i % 3 ? 8 : 0.5, 8, { fills: [fill({ r: (i % 5) / 5, g: 0.5, b: 1 - (i % 7) / 7, a: 1 })] });
  return { nodes, paths: {}, variables: {}, styles: {} } as unknown as MoqliDocument;
}

function pixels(ck: CanvasKit, pic: SkPicture): Uint8Array {
  const surface = ck.MakeSurface(400, 300)!;
  const c = surface.getCanvas();
  c.clear(ck.Color4f(1, 1, 1, 1));
  c.drawPicture(pic);
  const img = surface.makeImageSnapshot();
  const px = img.readPixels(0, 0, { width: 400, height: 300, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
  img.delete();
  surface.delete();
  return px;
}

function atOnce(ctx: RenderContext): SkPicture {
  const rec = new ctx.ck.PictureRecorder();
  drawNode(ctx, rec.beginRecording(ctx.ck.XYWHRect(0, 0, 400, 300)), ctx.doc.nodes["f"]!, { ...ROOT_DRAW_STATE });
  const pic = rec.finishRecordingAsPicture();
  rec.delete();
  return pic;
}

/** schrittweise aufzeichnen; zwischen den Schritten `between` (anderes Aufzeichnen auf demselben Kontext) */
function stepwise(ctx: RenderContext, between?: () => void): { pic: SkPicture; steps: number } {
  const rec = new ctx.ck.PictureRecorder();
  const gen = drawNodeSteps(ctx, rec.beginRecording(ctx.ck.XYWHRect(0, 0, 400, 300)), ctx.doc.nodes["f"]!, { ...ROOT_DRAW_STATE });
  let steps = 0;
  while (!gen.next().done) { steps++; between?.(); }
  const pic = rec.finishRecordingAsPicture();
  rec.delete();
  return { pic, steps };
}

describe("Strang AG: unterbrechbares Aufzeichnen", () => {
  for (const lod of [undefined, { scale: 0.5, minPx: 0.5, textPx: 2, effectPx: 2 }]) {
    it(`pixelgleich zu drawNode, auch mit anderem Aufzeichnen dazwischen (${lod ? "Detailstufe" : "volle Genauigkeit"})`, async () => {
      const ck = await loadCanvasKit();
      const ctx = createContext(ck, testDoc(), new Map());
      if (lod) ctx.lod = lod;
      const a = atOnce(ctx);
      const other = createContext(ck, testDoc(), new Map());
      const b = stepwise(ctx, () => { atOnce(other).delete(); atOnce(ctx).delete(); });
      // vor jedem Kind eine Abgabe (Frame, Gruppe, Rahmen, Maske, Instanzen, kleine Ebenen)
      expect(b.steps).toBeGreaterThan(60);
      const pa = pixels(ck, a), pb = pixels(ck, b.pic);
      expect(Buffer.from(pb).equals(Buffer.from(pa))).toBe(true);
      // Inhalt vorhanden (nicht beides leer): Maske, Instanz-Überschreibung und Beschnitt zeichnen sichtbar
      expect(new Set(pa).size).toBeGreaterThan(10);
      a.delete(); b.pic.delete();
    });
  }

  it("Abbruch mitten im Aufzeichnen: kein Fehler, Kontext danach weiter nutzbar", async () => {
    const ck = await loadCanvasKit();
    const ctx = createContext(ck, testDoc(), new Map());
    const rec = new ck.PictureRecorder();
    const gen = drawNodeSteps(ctx, rec.beginRecording(ck.XYWHRect(0, 0, 400, 300)), ctx.doc.nodes["f"]!, { ...ROOT_DRAW_STATE });
    for (let i = 0; i < 10; i++) gen.next();
    expect(gen.return(undefined).done).toBe(true);
    rec.delete();
    const pic = atOnce(ctx);
    expect(new Set(pixels(ck, pic)).size).toBeGreaterThan(10);
    pic.delete();
  });
});
