import { describe, expect, it } from "vitest";
import { applyStyle, sameStyleValues, styleFromNode, styleMatches, styleParagraphSpacing, stylesOfType, type MoqliDocument, type Node, type Style } from "../src/index.ts";

const base = { fontFamily: "Inter", fontStyle: "Regular", fontSize: 12, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } };
const textNode = (extra: Partial<NonNullable<Node["text"]>> = {}): Node => ({
  id: "t", type: "text", name: "t", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false,
  text: { characters: "A\nB", autoResize: "none", style: { ...base, textCase: "upper", textDecoration: "underline" }, ...extra },
}) as unknown as Node;
const doc = (styles: Record<string, Style>, n = textNode()) => ({ modelVersion: 1, name: "", rootId: "p", nodes: { t: n }, paths: {}, variables: {}, variableCollections: {}, styles, assets: {} }) as MoqliDocument;

describe("Textstile mit Absatzabstand, Schreibung und Dekoration (Welle 9.2)", () => {
  const st: Style = { id: "s", name: "Fließtext", type: "text", text: { ...base, fontSize: 16 }, paragraphSpacing: 12 };

  it("setzt Absatzabstand und entfernt Schreibung/Dekoration, die der Stil nicht hat", () => {
    const p = applyStyle(doc({ s: st }), "t", "text", "s")!;
    expect(p.text!.paragraphSpacing).toBe(12);
    expect(p.text!.style.textCase).toBeUndefined();
    expect(p.text!.style.textDecoration).toBeUndefined();
    const n = { ...textNode(), ...p } as Node;
    expect(styleMatches(n, "text", st)).toBe(true);
    expect(styleMatches({ ...n, text: { ...n.text!, paragraphSpacing: 4 } }, "text", st)).toBe(false);
  });

  it("ohne Absatzabstand im Stil bleibt der der Ebene; 0 entfernt ihn", () => {
    const { paragraphSpacing: _p, ...old } = st;
    expect(applyStyle(doc({ s: old }, textNode({ paragraphSpacing: 8 })), "t", "text", "s")!.text!.paragraphSpacing).toBe(8);
    expect(applyStyle(doc({ s: { ...st, paragraphSpacing: 0 } }, textNode({ paragraphSpacing: 8 })), "t", "text", "s")!.text).not.toHaveProperty("paragraphSpacing");
    expect(styleParagraphSpacing(old)).toBeUndefined();
    expect(styleParagraphSpacing({ ...st, paragraphSpacing: 0 })).toEqual({ paragraphSpacing: undefined });
  });

  it("Stil aus einer Ebene übernimmt den Absatzabstand", () => {
    expect(styleFromNode(textNode({ paragraphSpacing: 6 }), "text", "n", "N")).toMatchObject({ paragraphSpacing: 6, text: { textCase: "upper" } });
  });

  it("Name und Position zählen nicht als Wertänderung", () => {
    expect(sameStyleValues(st, { ...st, name: "Ordner/Fließtext", position: "b" })).toBe(true);
    expect(sameStyleValues(st, { ...st, paragraphSpacing: 2 })).toBe(false);
  });

  it("sortiert Positionen nach Codeeinheiten (Bruchindex), nicht nach Sprache", () => {
    const a: Style = { id: "a", name: "A", type: "paint", position: "g" }, b: Style = { id: "b", name: "B", type: "paint", position: "O" };
    expect(stylesOfType(doc({ a, b }), "paint").map((s) => s.id)).toEqual(["b", "a"]);
  });
});
