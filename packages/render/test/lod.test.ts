import { describe, expect, it } from "vitest";
import type { Color, MoqliDocument, Node } from "@moqli/model";
import { createContext, drawNode, largestFontSize, ROOT_DRAW_STATE, type LevelOfDetail, type RenderContext } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";

const red: Color = { r: 1, g: 0, b: 0, a: 1 };
const node = (id: string, parentId: string, size: number, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: size, y: size }, fills: [{ type: "solid", color: red, opacity: 1, visible: true, blendMode: "normal" }],
  effects: [], clipsContent: false, isMask: false, ...extra,
});

/** Seite mit einem Frame (1000 × 1000): großes Rechteck, winziges Rechteck, Gruppe mit winzigen Kindern, kleiner Text */
function testDoc(): MoqliDocument {
  const text = node("t", "f", 200, {
    type: "text", size: { x: 200, y: 12 },
    derived: { text: { glyphs: [{ pathId: "g", x: 0, y: 10, fontSize: 12 }, { pathId: "g", x: 7, y: 10, fontSize: 12 }, { pathId: "g", x: 0, y: 24, fontSize: 12 }], layoutSize: { x: 200, y: 28 } } },
  } as Partial<Node>);
  const nodes: Record<string, Node> = {
    p: { ...node("p", "", 0), type: "page", parentId: null, fills: [] },
    f: node("f", "p", 1000, { type: "frame" }),
    big: node("big", "f", 400, { position: "a" }),
    tiny: node("tiny", "f", 2, { position: "b" }),
    t: { ...text, position: "c" },
    m: node("m", "f", 1, { isMask: true, position: "y" }),
    under: node("under", "f", 500, { position: "z" }),
  };
  return { nodes, paths: { g: "M0 0L500 0L500 700L0 700Z" }, variables: {}, styles: {} } as unknown as MoqliDocument;
}

async function record(lod?: LevelOfDetail): Promise<RenderContext> {
  const ck = await loadCanvasKit();
  const ctx = createContext(ck, testDoc(), new Map());
  if (lod) ctx.lod = lod;
  const rec = new ck.PictureRecorder();
  const canvas = rec.beginRecording(ck.XYWHRect(0, 0, 1000, 1000));
  drawNode(ctx, canvas, ctx.doc.nodes["f"]!, { ...ROOT_DRAW_STATE });
  rec.finishRecordingAsPicture().delete();
  rec.delete();
  return ctx;
}

describe("Detailstufen beim Aufzeichnen (Strang AA)", () => {
  it("ohne Detailstufe: alle Ebenen, Text aus Glyphen", async () => {
    const ctx = await record();
    expect(ctx.stats.nodes).toBe(6);
    expect(ctx.pathCache.has("g")).toBe(true);
  });

  it("bei 10 %: winzige Ebenen entfallen, kleiner Text wird zum Balken, winzige Maske verdeckt den Rest", async () => {
    const ctx = await record({ scale: 0.1, minPx: 0.5, textPx: 2 });
    // f, big, t (20 px breit) bleiben; tiny (0,2 px) entfällt; die Maske (0,1 px) beendet die Geschwister danach
    expect(ctx.stats.nodes).toBe(3);
    expect(ctx.pathCache.has("g")).toBe(false);
  });

  it("bei 50 %: Text bleibt Text (6 px Schrift), nur Ebenen unter einem halben Pixel entfallen", async () => {
    const ctx = await record({ scale: 0.5, minPx: 0.5, textPx: 2 });
    expect(ctx.stats.nodes).toBe(6);
    expect(ctx.pathCache.has("g")).toBe(true);
  });

  it("Maßstab der Vorfahren zählt mit (verkleinerte Gruppe)", async () => {
    const ck = await loadCanvasKit();
    const doc = testDoc();
    doc.nodes["f"] = { ...doc.nodes["f"]!, transform: [0.01, 0, 0, 0.01, 0, 0] };
    const ctx = createContext(ck, doc, new Map());
    ctx.lod = { scale: 1, minPx: 0.5, textPx: 2 };
    const rec = new ck.PictureRecorder();
    drawNode(ctx, rec.beginRecording(ck.XYWHRect(0, 0, 1000, 1000)), ctx.doc.nodes["f"]!, { ...ROOT_DRAW_STATE });
    rec.finishRecordingAsPicture().delete();
    rec.delete();
    // big: 400 · 0,01 = 4 px bleibt; tiny 0,02 px entfällt; Text 0,12 px Schrift → Balken
    expect(ctx.stats.nodes).toBe(3);
    expect(ctx.pathCache.has("g")).toBe(false);
  });
});

describe("Detailstufen: Review-Korrekturen Darstellung", () => {
  /** Frame `f` mit den angegebenen Ebenen aufzeichnen; gezählt werden die gezeichneten Knoten */
  async function drawn(extra: Record<string, Node>, lod: LevelOfDetail): Promise<RenderContext> {
    const ck = await loadCanvasKit();
    const base = testDoc();
    const doc = { ...base, nodes: { p: base.nodes["p"]!, f: base.nodes["f"]!, ...extra } } as MoqliDocument;
    const ctx = createContext(ck, doc, new Map());
    ctx.lod = lod;
    const rec = new ck.PictureRecorder();
    drawNode(ctx, rec.beginRecording(ck.XYWHRect(0, 0, 1000, 1000)), ctx.doc.nodes["f"]!, { ...ROOT_DRAW_STATE });
    rec.finishRecordingAsPicture().delete();
    rec.delete();
    return ctx;
  }
  const lod: LevelOfDetail = { scale: 0.1, minPx: 0.5, textPx: 2 };

  it("winziger Frame ohne Beschneiden behält seine großen Kinder", async () => {
    const ctx = await drawn({ box: node("box", "f", 1, { type: "frame" }), kid: node("kid", "box", 400) }, lod);
    // f, box (0,1 px, aber Kinder ragen hinaus), kid (40 px)
    expect(ctx.stats.nodes).toBe(3);
  });

  it("winziger Frame mit Beschneiden entfällt samt Inhalt", async () => {
    const ctx = await drawn({ box: node("box", "f", 1, { type: "frame", clipsContent: true }), kid: node("kid", "box", 400) }, lod);
    expect(ctx.stats.nodes).toBe(1);
  });

  it("dicke Kontur zählt zur Ausdehnung", async () => {
    const stroke = { paints: [{ type: "solid", color: red, opacity: 1, visible: true, blendMode: "normal" }], weight: 10, align: "outside", join: "miter", cap: "none" } as Node["stroke"];
    const ctx = await drawn({ thin: node("thin", "f", 2), thick: node("thick", "f", 2, { stroke, position: "b" }) }, lod);
    // thin: 0,2 px entfällt; thick: (2 + 20) · 0,1 = 2,2 px bleibt
    expect(ctx.stats.nodes).toBe(2);
  });

  it("gemischter Text: großer Text nach acht kleinen Glyphen wird kein Balken", async () => {
    const glyphs = [...Array.from({ length: 10 }, (_, i) => ({ pathId: "g", x: i * 3, y: 4, fontSize: 4 })), { pathId: "g", x: 0, y: 80, fontSize: 60 }];
    const t = node("t", "f", 200, { type: "text", derived: { text: { glyphs, layoutSize: { x: 200, y: 90 } } } } as Partial<Node>);
    const ctx = await drawn({ t }, lod);
    expect(ctx.pathCache.has("g")).toBe(true);
    expect(largestFontSize(glyphs)).toBe(60);
  });
});
