import { describe, expect, it } from "vitest";
import type { Effect, MoqliDocument, Node } from "@moqli/model";
import { buildFigmaBundle, nodeToCss, progressiveMask } from "../src/index.ts";

const node = (effects: Effect[]): Node => ({
  id: "n", type: "rectangle", name: "n", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 50 }, fills: [], effects, clipsContent: false, isMask: false,
} as Node);
const doc = { nodes: {}, paths: {}, variables: {}, styles: {} } as unknown as MoqliDocument;

describe("Effekte im CSS", () => {
  it("progressive Hintergrundunschärfe: backdrop-filter mit Maske", () => {
    const css = nodeToCss(doc, node([{ type: "background-blur", radius: 20, visible: true, progressive: { startRadius: 0, start: { x: 0.5, y: 0 }, end: { x: 0.5, y: 1 } } }]));
    expect(css["backdrop-filter"]).toBe("blur(10px)");
    expect(css["mask-image"]).toBe("linear-gradient(180deg, rgba(0, 0, 0, 0) 0%, #000 100%)");
  });

  it("Maske folgt Richtung und Startradius", () => {
    expect(progressiveMask({ startRadius: 5, start: { x: 1, y: 0.5 }, end: { x: 0, y: 0.5 } }, 10)).toBe("linear-gradient(270deg, rgba(0, 0, 0, 0.5) 0%, #000 100%)");
  });

  it("Glas: Milchglas und Lichtsaum", () => {
    const css = nodeToCss(doc, node([{ type: "glass", frost: 8, refraction: 0.5, depth: 20, dispersion: 0, lightAngle: -45, lightIntensity: 0.5, visible: true }]));
    expect(css["backdrop-filter"]).toBe("blur(4px) saturate(1.3)");
    expect(css["box-shadow"]).toMatch(/^inset 1\.41px 1\.41px 2px rgba\(255, 255, 255, 0\.4\), inset -1\.41px -1\.41px 2px/);
  });
});

describe("Effekte im Figma-Bündel", () => {
  it("Rauschen, Glas und progressive Unschärfe", () => {
    const effects: Effect[] = [
      { type: "noise", noise: "duo", color: { r: 0, g: 0, b: 0, a: 0.5 }, secondaryColor: { r: 1, g: 1, b: 1, a: 0.2 }, size: 2, density: 0.4, opacity: 1, visible: true },
      { type: "glass", frost: 4, refraction: 0.5, depth: 20, dispersion: 0.3, lightAngle: -45, lightIntensity: 0.6, visible: true },
      { type: "layer-blur", radius: 12, visible: true, progressive: { startRadius: 2, start: { x: 0, y: 0.5 }, end: { x: 1, y: 0.5 } } },
    ];
    const n = { ...node(effects), parentId: "p" };
    const page = { ...node([]), id: "p", type: "page", parentId: "d", name: "Seite" } as Node;
    const root = { ...node([]), id: "d", type: "document", parentId: null, name: "Datei" } as Node;
    const d = { ...doc, variableCollections: {}, components: {}, rootId: "d", nodes: { d: root, p: page, n } } as unknown as MoqliDocument;
    const bundle = buildFigmaBundle(d, new Map());
    const f = JSON.stringify(bundle);
    expect(f).toContain('"type":"NOISE","noiseType":"DUOTONE"');
    expect(f).toContain('"type":"GLASS","radius":4,"refraction":0.5');
    expect(f).toContain('"blurType":"PROGRESSIVE","startRadius":2');
  });
});
