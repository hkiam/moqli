import { describe, expect, it } from "vitest";
import { patternCell, patternOffset, resolveTree, type MoqliDocument, type Node, type Paint } from "@moqli/model";
import { exportSvg, nodeToCss, patternCellSvg } from "../src/index.ts";

type Pattern = Extract<Paint, { type: "pattern" }>;
const red: Paint = { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };
const pat = (extra: Partial<Pattern> = {}): Pattern => ({ type: "pattern", sourceId: "src", tile: "rect", scale: 1, spacing: { x: 10, y: 10 }, align: "start", opacity: 1, visible: true, blendMode: "normal", ...extra });
const node = (id: string, parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = (fills: Paint[]) => ({
  modelVersion: 1, name: "T", rootId: "p", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: { p: node("p", null, { type: "page" }), src: node("src", "p", { type: "rectangle", size: { x: 10, y: 10 }, fills: [red] }), t: node("t", "p", { fills }) },
} as unknown as MoqliDocument);

describe("Musterfüllung", () => {
  it("Zelle: Raster, Sechsecke mit versetzten Kacheln; Ausrichtung", () => {
    expect(patternCell(pat(), { x: 10, y: 10 })).toEqual({ w: 20, h: 20, tiles: [{ x: 0, y: 0 }] });
    expect(patternCell(pat({ tile: "hex-h", scale: 2, spacing: { x: 0, y: 0 } }), { x: 10, y: 10 })).toEqual({ w: 20, h: 40, tiles: [{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: -10, y: 20 }] });
    expect(patternCell(pat({ tile: "hex-v" }), { x: 10, y: 10 }).w).toBe(40);
    expect(patternOffset(pat(), 20, 10, 100)).toBe(0);
    expect(patternOffset(pat({ align: "center" }), 20, 10, 100)).toBe(5); // (100 − 10) / 2 = 45 → 45 mod 20
    expect(patternOffset(pat({ align: "end" }), 20, 10, 100)).toBe(10); // 90 mod 20
  });

  it("SVG: <pattern> mit eingebetteter Quelle; sich selbst enthaltende Quelle wird ausgelassen", () => {
    const d = doc([pat({ align: "center" })]);
    const x = exportSvg(d, resolveTree(d, "t")!);
    expect(x.svg).toMatch(/<pattern id="m\d+" patternUnits="userSpaceOnUse" x="5" y="0" width="20" height="20"><svg x="0" y="0" width="10" height="10" viewBox="0 0 10 10" overflow="visible">.*fill="#ff0000"/);
    expect(x.svg).toMatch(/<path [^>]*fill="url\(#m\d+\)"/);
    const self = doc([pat({ sourceId: "t" })]);
    const y = exportSvg(self, resolveTree(self, "t")!);
    expect(y.svg).toContain("<pattern");
    expect(patternCellSvg(self, pat({ sourceId: "t" }), { patternStack: ["t"] })).toBeUndefined();
    expect(patternCellSvg(doc([]), pat({ sourceId: "fehlt" }))).toBeUndefined();
  });

  it("CSS: Zelle als SVG-Daten-URL, wiederholt, ohne doppelte Anführungszeichen und Unterstriche", () => {
    const d = doc([pat()]);
    const bg = nodeToCss(d, d.nodes["t"]!)["background"]!;
    expect(bg).toMatch(/^url\('data:image\/svg\+xml,%3Csvg.*'\) 0px 0 \/ 20px 20px repeat$/);
    expect(bg).not.toMatch(/["_]/);
  });
});
