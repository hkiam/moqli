import { describe, expect, it } from "vitest";
import { resolveTree, type MoqliDocument, type Node, type Paint } from "@moqli/model";
import { exportSvg } from "../src/index.ts";
import { imageInfo, transformPath } from "../src/svg.ts";

const solid = (r: number, g: number, b: number): Paint => ({ type: "solid", color: { r, g, b, a: 1 }, opacity: 1, visible: true, blendMode: "normal" });
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 50 }, fills: [solid(1, 0, 0)], effects: [], clipsContent: false, isMask: false, ...extra,
});
const svgOf = (n: Node, opts: Parameters<typeof exportSvg>[2] = {}, paths: Record<string, string> = {}) => {
  const doc = { modelVersion: 3, name: "T", rootId: "0:0", nodes: { "0:0": node("0:0", "document", null), p: node("p", "page", "0:0"), [n.id]: { ...n, parentId: "p" } }, paths, assets: {}, variableCollections: {}, variables: {} } as unknown as MoqliDocument;
  return exportSvg(doc, resolveTree(doc, n.id)!, opts);
};
/** PNG-Kopf mit Maßen (für die Größenerkennung genügt der IHDR-Block) */
const png = (w: number, h: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, w >> 8, w & 255, 0, 0, h >> 8, h & 255, 8, 6, 0, 0, 0]);

describe("SVG-Export", () => {
  it("radialer Verlauf statt Volltonfarbe", () => {
    const x = svgOf(node("r", "rectangle", "p", { fills: [{ type: "radial-gradient", transform: [1, 0, 0, 1, 0, 0], stops: [{ position: 0, color: { r: 1, g: 1, b: 1, a: 1 } }, { position: 1, color: { r: 0, g: 0, b: 0, a: 1 } }], opacity: 1, visible: true, blendMode: "normal" }] }));
    expect(x.svg).toMatch(/<radialGradient id="g\d+" gradientUnits="userSpaceOnUse" cx="0.5" cy="0.5" r="0.5" gradientTransform="matrix\(100 0 0 50 0 0\)">/);
    expect(x.warnings).toEqual([]);
  });

  it("Bildfüllung wird eingebettet (Füllen, Kacheln), ohne Daten grau mit Hinweis", () => {
    const img = (scaleMode: "fill" | "tile"): Paint => ({ type: "image", imageHash: "h", scaleMode, scale: 0.5, opacity: 1, visible: true, blendMode: "normal" });
    const fill = svgOf(node("r", "rectangle", "p", { fills: [img("fill")] }), { images: new Map([["h", png(40, 20)]]) });
    expect(fill.svg).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    expect(fill.svg).toMatch(/<pattern id="i\d+" patternUnits="userSpaceOnUse" x="0" y="0" width="100" height="50"><image xlink:href="data:image\/png;base64,/);
    expect(fill.svg).toContain('preserveAspectRatio="xMidYMid slice"');
    expect(fill.warnings).toEqual([]);
    const tile = svgOf(node("r", "rectangle", "p", { fills: [img("tile")] }), { images: () => png(40, 20) });
    expect(tile.svg).toMatch(/<pattern [^>]*width="20" height="10">/);
    const none = svgOf(node("r", "rectangle", "p", { fills: [img("fill")] }));
    expect(none.svg).toContain('fill="#d9d9d9"');
    expect(none.warnings.join()).toMatch(/ohne Bilddaten/);
  });

  it("Mischmodi als mix-blend-mode, für PDF als Grenze gemeldet", () => {
    const x = svgOf(node("r", "rectangle", "p", { blendMode: "soft-light", fills: [{ ...solid(0, 0, 1), blendMode: "difference" }] }));
    expect(x.svg).toContain('style="mix-blend-mode:soft-light"');
    expect(x.svg).toContain('style="mix-blend-mode:difference"');
    expect(x.warnings).toEqual([]);
    expect(x.pdfLimits).toContain("Mischmodi");
  });

  it("mehrere Schlagschatten fallen je vom Inhalt; Ausdehnung nur nach Figmas Regel", () => {
    const sh = (spread: number) => ({ type: "drop-shadow" as const, color: { r: 0, g: 0, b: 0, a: 0.5 }, offset: { x: 2, y: 4 }, radius: 8, spread, visible: true, blendMode: "normal" as const });
    const x = svgOf(node("r", "rectangle", "p", { effects: [sh(3), sh(0)] }));
    expect(x.svg).toContain('<feMorphology in="SourceAlpha" operator="dilate" radius="3" result="a0"/>');
    expect(x.svg).toContain('<feOffset in="SourceAlpha" dx="2" dy="4" result="o1"/>');
    expect(x.svg).toContain('<feMerge result="m"><feMergeNode in="s0"/><feMergeNode in="s1"/><feMergeNode in="SourceGraphic"/></feMerge>');
    expect(x.pdfLimits).toContain("Schatten und Unschärfen");
    // Rahmen ohne Beschnitt: Figma ignoriert die Ausdehnung
    expect(svgOf(node("f", "frame", "p", { effects: [sh(3)] })).svg).not.toContain("feMorphology");
  });

  it("Innenschatten über der Füllung, mit Ausdehnung", () => {
    const x = svgOf(node("r", "rectangle", "p", { effects: [{ type: "inner-shadow", color: { r: 0, g: 0, b: 0, a: 1 }, offset: { x: 0, y: 2 }, radius: 4, spread: 2, visible: true, blendMode: "normal" }] }));
    expect(x.svg).toMatch(/<feComponentTransfer in="SourceAlpha" result="v0"><feFuncA type="table" tableValues="1 0"\/><\/feComponentTransfer><feMorphology in="v0" operator="dilate" radius="2"/);
    expect(x.svg).toMatch(/fill="#ff0000"\/><g filter="url\(#f\d+\)"><path d="[^"]+" fill="#000"\/><\/g>/);
    expect(x.warnings).toEqual([]);
  });

  it("Text: Glyphen im Ebenenraum, Kontur außen per Maske", () => {
    const text = node("t", "text", "p", {
      text: { characters: "x", style: {} } as Node["text"],
      stroke: { paints: [solid(0, 0, 1)], weight: 2, align: "outside", join: "round", cap: "none" } as Node["stroke"],
      derived: { strokeGeometry: [{ pathId: "alt", windingRule: "nonzero" }], text: { glyphs: [{ pathId: "g", x: 10, y: 30, fontSize: 20 }], layoutSize: { x: 100, y: 50 } } },
    });
    const x = svgOf(text, {}, { g: "M0 0L0.5 0L0.5 0.5Z", alt: "M0 0L99 0L99 99Z" });
    expect(x.svg).toContain('<path d="M10 30L20 30L20 20Z" fill="#ff0000"/>');
    expect(x.svg).toMatch(/<mask id="m\d+"[^>]*><rect [^>]*fill="#fff"\/><path d="M10 30L20 30L20 20Z" fill="#000"\/><\/mask>/);
    expect(x.svg).toContain('fill="none" stroke="#0000ff" stroke-width="4" stroke-linejoin="round"/>');
    expect(x.svg).not.toContain("M0 0L99 0");
  });

  it("Pfade umrechnen und Bildmaße lesen", () => {
    expect(transformPath("M0 0L1 0Q1 1 0 1C0 0.5 0 0.5 0 0Z", [2, 0, 0, -2, 5, 5])).toBe("M5 5L7 5Q7 3 5 3C5 4 5 4 5 5Z");
    expect(transformPath("M0 0 1 1Z", [1, 0, 0, 1, 0, 0])).toBe("M0 0L1 1Z");
    expect(transformPath("M0 0H5Z", [1, 0, 0, 1, 0, 0])).toBeUndefined();
    expect(imageInfo(png(300, 200))).toEqual({ mime: "image/png", w: 300, h: 200 });
    expect(imageInfo(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 10, 0, 20, 0]))).toEqual({ mime: "image/gif", w: 10, h: 20 });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 50, 0, 80, 3, 0, 0, 0, 0]);
    expect(imageInfo(jpeg)).toEqual({ mime: "image/jpeg", w: 80, h: 50 });
  });
});
