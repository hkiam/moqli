import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { exportPixelSize, fileAssets, formatBytes, pdfFrames, previewScale, readingOrder } from "../src/exporting.ts";
import { planExport, workerSuits, WORKER_MIN } from "../src/exportjob.ts";
import { localRegion, svgOptionsOf } from "../src/exportcore.ts";
import { selectionCss } from "../src/copycss.ts";

const node = (id: string, x: number, y: number, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: "p", position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const docOf = (list: Node[]) => ({
  modelVersion: 3, name: "T", rootId: "0:0",
  nodes: Object.fromEntries([node("0:0", 0, 0, { type: "document", parentId: null }), node("p", 0, 0, { type: "page", parentId: "0:0" }), node("q", 0, 0, { type: "page", parentId: "0:0", position: "q" }), ...list].map((n) => [n.id, n])),
  paths: {}, assets: {}, variableCollections: {}, variables: {},
}) as unknown as MoqliDocument;
const png1x = { format: "png" as const, constraint: { type: "scale" as const, value: 1 }, suffix: "" };

describe("Export (Welle 14.3)", () => {
  it("Pixelmaße je Einstellung, Raster auf 8192 px begrenzt, Vektor 1x", () => {
    expect(exportPixelSize({ ...png1x, constraint: { type: "scale", value: 2 } }, 100, 50)).toEqual({ w: 200, h: 100, capped: false });
    expect(exportPixelSize({ ...png1x, constraint: { type: "width", value: 512 } }, 256, 100)).toEqual({ w: 512, h: 200, capped: false });
    expect(exportPixelSize({ ...png1x, constraint: { type: "scale", value: 4 } }, 4000, 1000)).toEqual({ w: 8192, h: 2048, capped: true });
    expect(exportPixelSize({ ...png1x, format: "svg", constraint: { type: "scale", value: 3 } }, 10.4, 20)).toEqual({ w: 10, h: 20, capped: false });
  });

  it("Vorschau passt in die Box und wird nie größer als die Datei", () => {
    expect(previewScale(200, 100, 100, 50, 232, 160)).toBeCloseTo(2);
    expect(previewScale(1000, 500, 1000, 500, 232, 160)).toBeCloseTo(0.232);
    expect(previewScale(100, 50, 100, 50, 232, 160, 2)).toBeCloseTo(2);
    expect(formatBytes(812)).toBe("812 B");
    expect(formatBytes(14540)).toBe("14,2 KB");
  });

  it("Slices sind eigene Exportquellen, auch ohne Einstellung (1x PNG)", () => {
    const doc = docOf([node("s", 0, 0, { type: "slice", fills: [] }), node("f", 200, 0, { exportSettings: [{ ...png1x, format: "svg" }] }), node("x", 400, 0), node("t", 10, 10, { type: "slice", parentId: "x" })]);
    const list = fileAssets(doc, buildChildIndex(doc), [{ id: "p", name: "Seite" }]);
    expect(list.map((a) => [a.resolved.node.id, a.settings[0]!.format])).toEqual([["f", "svg"], ["s", "png"], ["t", "png"]]);
    // Slice in einem Frame: Weltlage aus Eltern und Slice
    expect(list[2]!.world).toEqual([1, 0, 0, 1, 410, 10]);
  });

  it("Frames als PDF: oberste Frames und Frames in Sektionen in Leserichtung, Auswahl auch über Sektionen", () => {
    const doc = docOf([
      node("b", 300, 10), node("a", 0, 0), node("c", 0, 400),
      node("sec", 1000, 1000, { type: "section", size: { x: 500, y: 500 } }),
      node("in", 20, 30, { parentId: "sec" }),
      node("hidden", 0, 900, { visible: false }), node("r", 0, 1200, { type: "rectangle" }),
      node("z", 0, 0, { parentId: "q" }),
    ]);
    const children = buildChildIndex(doc);
    const all = pdfFrames(children, ["p", "q"]);
    expect(all.map((f) => f.node.id)).toEqual(["a", "b", "c", "in", "z"]);
    expect(all.find((f) => f.node.id === "in")!.node.transform).toEqual([1, 0, 0, 1, 1020, 1030]);
    expect(pdfFrames(children, ["p"], new Set(["sec", "b"])).map((f) => f.node.id)).toEqual(["b", "in"]);
    expect(readingOrder([node("2", 50, 60), node("1", 300, 0), node("0", 0, 0)]).map((n) => n.id)).toEqual(["0", "1", "2"]);
  });

  it("Worker ab einigen Dateien, nicht mit Text-Hook; PDF bleibt im Hauptthread", () => {
    expect(planExport([{ setting: png1x }, { setting: { ...png1x, format: "pdf" } }, { setting: { ...png1x, format: "svg" } }], true)).toEqual({ worker: [0, 2], main: [1] });
    expect(planExport([{ setting: png1x }], false)).toEqual({ worker: [], main: [0] });
    const hasWorker = typeof Worker !== "undefined";
    expect(workerSuits({}, WORKER_MIN)).toBe(hasWorker);
    expect(workerSuits({}, 1)).toBe(false);
    expect(workerSuits({ textHook: (n) => n }, 50)).toBe(false);
    expect(workerSuits({}, 50, false)).toBe(false);
  });

  it("SVG-Optionen der Einstellung: nur Abweichungen vom Standard", () => {
    expect(svgOptionsOf({ ...png1x, format: "svg" })).toEqual({});
    expect(svgOptionsOf({ ...png1x, format: "svg", svg: { outlineText: false, includeIds: true, simplifyStroke: false } })).toEqual({ outlineText: false, includeIds: true });
  });

  it("Als CSS kopieren: Kommentar mit Namen, darunter die Eigenschaften", () => {
    const r = node("Karte", 10, 20, { type: "rectangle", name: "Karte */ x", fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }], cornerRadius: 8 });
    const doc = docOf([r]);
    const css = selectionCss(doc, [{ node: r }, { node: r }]);
    expect(css.startsWith("/* Karte * / x */\n\n")).toBe(true);
    expect(css).toContain("width: 100px;");
    expect(css).toContain("border-radius: 8px;");
    expect(css.split("/* Karte").length).toBe(3);
  });
});

describe("Export gedrehter Ebenen (wie auf der Fläche)", () => {
  it("ungedreht: lokaler Bereich ohne Transformation", () => {
    expect(localRegion([1, 0, 0, 1, 50, 60], 100, 40)).toEqual({ region: { x: 0, y: 0, width: 100, height: 40 } });
  });
  it("um 90° gedreht: Umriss hochkant, Transformation ohne Verschiebung", () => {
    const r = localRegion([0, 1, -1, 0, 50, 60], 100, 40);
    expect(r.region.width).toBeCloseTo(40);
    expect(r.region.height).toBeCloseTo(100);
    expect(r.nodeTransform?.[4]).toBe(0);
  });
  it("Skalierung der Eltern fließt nicht ein", () => {
    expect(localRegion([2, 0, 0, 2, 0, 0], 100, 40).nodeTransform).toBeUndefined();
  });
});
