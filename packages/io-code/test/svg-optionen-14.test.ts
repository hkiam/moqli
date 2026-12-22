import { describe, expect, it } from "vitest";
import { resolveTree, type MoqliDocument, type Node, type Paint } from "@moqli/model";
import { exportSvg, layerIds, roundSvgNumbers, textLines } from "../src/index.ts";

const solid = (r: number, g: number, b: number): Paint => ({ type: "solid", color: { r, g, b, a: 1 }, opacity: 1, visible: true, blendMode: "normal" });
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 50 }, fills: [solid(1, 0, 0)], effects: [], clipsContent: false, isMask: false, ...extra,
});
const docOf = (list: Node[], paths: Record<string, string> = {}) => ({
  modelVersion: 3, name: "T", rootId: "0:0", nodes: Object.fromEntries([node("0:0", "document", null), node("p", "page", "0:0"), ...list].map((n) => [n.id, n])),
  paths, assets: {}, variableCollections: {}, variables: {},
}) as unknown as MoqliDocument;
const glyph = (x: number, y: number) => ({ pathId: "g", x, y, fontSize: 16 });

describe("SVG-Optionen (Welle 14.3)", () => {
  it("Zeilen aus Glyphen: Zeichen der Reihe nach, weiche Umbrüche ohne Leerzeichen", () => {
    expect(textLines("Hallo Welt", [glyph(0, 20), glyph(8, 20), glyph(16, 20), glyph(24, 20), glyph(32, 20), glyph(0, 40), glyph(8, 40), glyph(16, 40), glyph(24, 40)]))
      .toEqual([{ text: "Hallo", x: 0, y: 20 }, { text: "Welt", x: 0, y: 40 }]);
    expect(textLines("A\n\nB", [glyph(4, 10), glyph(4, 50)])).toEqual([{ text: "A", x: 4, y: 10 }, { text: "B", x: 4, y: 50 }]);
    // Unterstreichung ist keine Zeichen-Glyphe
    expect(textLines("ab", [glyph(0, 10), glyph(5, 10), { pathId: "t:rect:1:0:0.1", x: 0, y: 10, fontSize: 16 }])).toEqual([{ text: "ab", x: 0, y: 10 }]);
    // Ligatur (weniger Glyphen als Zeichen): je Absatz eine Zeile
    expect(textLines("fi", [glyph(0, 10)])).toEqual([{ text: "fi", x: 0, y: 10 }]);
  });

  it("IDs aus Ebenennamen: gültig, eindeutig, ohne Kollision mit internen IDs", () => {
    const next = layerIds((x) => /^[gimfc]\d+$/.test(x));
    expect(next("Frame 1")).toBe("Frame_1");
    expect(next("Frame 1")).toBe("Frame_1_2");
    expect(next("1 Icon")).toBe("_1_Icon");
    expect(next("g1")).toBe("g1_2");
    expect(next("Größe/Ä")).toBe("Größe_Ä");
    expect(next("")).toBe("Ebene");
  });

  it("Zahlen runden nur in Geometrie, nicht in Bilddaten und Farben", () => {
    const s = roundSvgNumbers(`<path d="M0.12345 1.98765L-0.0001 3" fill="#123456" fill-opacity="0.12345"/><image xlink:href="data:image/png;base64,AB12.3456"/>`);
    expect(s).toContain(`d="M0.12 1.99L0 3"`);
    expect(s).toContain(`fill-opacity="0.12345"`);
    expect(s).toContain("AB12.3456");
  });

  it("Text als Text: <text> mit tspan je Zeile und Schriftangaben", () => {
    const t = node("t", "text", "p", {
      name: "Titel", text: { characters: "Hallo & mehr", autoResize: "none", style: { fontFamily: "Open Sans", fontStyle: "Semibold Italic", fontSize: 16, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 10, unit: "percent" } } } as Node["text"],
      derived: { text: { glyphs: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => glyph(i * 8, 20)), layoutSize: { x: 80, y: 24 } } },
    });
    const doc = docOf([t], { g: "M0 0L0.5 0L0.5 0.5Z" });
    const asText = exportSvg(doc, resolveTree(doc, "t")!, { outlineText: false, includeIds: true });
    expect(asText.svg).toContain(`<text xml:space="preserve" font-family="'Open Sans', sans-serif" font-size="16" font-weight="600" font-style="italic" letter-spacing="1.6" fill="#ff0000"><tspan x="0" y="20">Hallo &amp; mehr</tspan></text>`);
    expect(asText.svg).toContain(`<g id="Titel" data-name="Titel">`);
    expect(asText.svg).not.toContain("<path");
    // Standard: Glyphen als Pfade, keine IDs
    const outlined = exportSvg(doc, resolveTree(doc, "t")!);
    expect(outlined.svg).not.toContain("<text");
    expect(outlined.svg).not.toContain(" id=");
  });

  it("Konturen vereinfachen: stroke-Attribut statt Fläche, innen mit Beschnitt; Seitenstärken bleiben Flächen", () => {
    const stroke = (align: "center" | "inside", extra = {}) => ({ paints: [solid(0, 0, 1)], weight: 2.33333, align, join: "miter" as const, cap: "none" as const, dashes: [4, 2], ...extra });
    const r = node("r", "rectangle", "p", { stroke: stroke("center"), derived: { strokeGeometry: [{ pathId: "s", windingRule: "nonzero" }] } });
    const doc = docOf([r], { s: "M0 0L1 1Z" });
    const simple = exportSvg(doc, resolveTree(doc, "r")!, { simplifyStroke: true });
    expect(simple.svg).toContain(`<path d="M0 0H100V50H0Z" fill="none" stroke="#0000ff" stroke-width="2.33" stroke-linejoin="miter" stroke-dasharray="4 2"/>`);
    expect(simple.svg).not.toContain(`d="M0 0L1 1Z"`);
    const inside = docOf([{ ...r, stroke: stroke("inside") }], { s: "M0 0L1 1Z" });
    expect(exportSvg(inside, resolveTree(inside, "r")!, { simplifyStroke: true }).svg).toMatch(/<g clip-path="url\(#c\d+\)"><path d="M0 0H100V50H0Z" fill="none" stroke="#0000ff" stroke-width="4.67"/);
    const sides = docOf([{ ...r, stroke: stroke("center", { sides: { top: 1, right: 2, bottom: 1, left: 2 } }) }], { s: "M0 0L1 1Z" });
    expect(exportSvg(sides, resolveTree(sides, "r")!, { simplifyStroke: true }).svg).toContain(`d="M0 0L1 1Z"`);
    // ohne Option: Konturfläche wie bisher
    expect(exportSvg(doc, resolveTree(doc, "r")!).svg).toContain(`d="M0 0L1 1Z"`);
  });
});
