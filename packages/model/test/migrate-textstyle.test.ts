import { describe, expect, it } from "vitest";
import { fixStaleTextStyle, migrateDocument, MODEL_VERSION, type MoqliDocument, type Node, type TextStyle } from "../src/index.ts";

const style = (p: Partial<TextStyle>): TextStyle => ({ fontFamily: "Arial", fontStyle: "Bold", fontWeight: 700, fontSize: 36, lineHeight: { value: 40, unit: "px" }, letterSpacing: { value: 0, unit: "percent" }, ...p });
const text = (s: TextStyle, glyph: number, extra: Partial<Node> = {}) => ({
  id: "t", type: "text", text: { characters: "Hallo", autoResize: "none", style: s },
  derived: { text: { layoutSize: { x: 100, y: 60 }, glyphs: [1, 2, 3].map((i) => ({ pathId: `p${i}`, x: i, y: 0, fontSize: glyph })) } }, ...extra,
}) as unknown as Node;
const kern: TextStyle = style({ fontFamily: "Noto Sans", fontSize: 48, lineHeight: { value: 125, unit: "percent" }, textAlign: "center" });

describe("Migration 2 → 3: veraltete Textstile", () => {
  it("übernimmt den verknüpften Stil, wenn die Glyphen ihn bestätigen (Ausrichtung bleibt)", () => {
    const n = text(style({ textAlign: "right" }), 48, { styleRefs: { text: "S:1" } });
    const f = fixStaleTextStyle({ styles: { "S:1": { id: "S:1", name: "heading", type: "text", text: kern } } }, n)!;
    expect(f.text!.style).toMatchObject({ fontFamily: "Noto Sans", fontSize: 48, lineHeight: { value: 125, unit: "percent" }, textAlign: "right" });
  });

  it("ohne passenden Stil: Größe der Glyphen, Zeilenhöhe in px mitskaliert", () => {
    expect(fixStaleTextStyle({ styles: {} }, text(style({}), 48))!.text!.style).toMatchObject({ fontFamily: "Arial", fontSize: 48, lineHeight: { value: 53.33, unit: "px" } });
  });

  it("lässt stimmige Texte und Abschnitte mit eigener Größe in Ruhe; migrateDocument hebt die Version", () => {
    expect(fixStaleTextStyle({ styles: {} }, text(style({ fontSize: 48 }), 48))).toBeUndefined();
    const runs = text(style({}), 48);
    runs.text!.runs = [{ start: 0, end: 2, style: { fontSize: 20 } }];
    expect(fixStaleTextStyle({ styles: {} }, runs)).toBeUndefined();
    const doc = { modelVersion: 2, nodes: { t: text(style({}), 48) }, styles: {} } as unknown as MoqliDocument;
    const out = migrateDocument(doc);
    expect(out.modelVersion).toBe(MODEL_VERSION);
    expect(out.nodes["t"]!.text!.style.fontSize).toBe(48);
  });
});
