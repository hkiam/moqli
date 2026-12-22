/**
 * Schrift an Text-Variablen (Figma FONT_FAMILY / FONT_STYLE): Werte nachziehen, je Mode, lösen bei Änderung von Hand.
 */
import { describe, expect, it } from "vitest";
import { bindFont, detachEditedBindings, fontBindingChanges, fontStylePatch, responsivePatch, styleWeight, type MoqliDocument, type Node } from "../src/index.ts";

const text = (bindings: Node["bindings"]): Node => ({
  id: "t", type: "text", name: "t", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false,
  text: { characters: "Hallo", autoResize: "width-and-height", style: { fontFamily: "Segoe UI", fontStyle: "Regular", fontSize: 14, lineHeight: { value: 20, unit: "px" }, letterSpacing: { value: 0, unit: "px" } } },
  ...(bindings ? { bindings } : {}),
}) as Node;

const doc = (n: Node): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", nodes: { t: n }, paths: {}, assets: {},
  variableCollections: { c: { id: "c", name: "Typo", modes: [{ id: "a", name: "Web" }, { id: "b", name: "Marke" }], defaultModeId: "a" } },
  variables: {
    fam: { id: "fam", name: "Font family/Base", collectionId: "c", type: "string", valuesByMode: { a: "Segoe UI", b: "Roboto" } },
    alias: { id: "alias", name: "Font family/Text", collectionId: "c", type: "string", valuesByMode: { a: { alias: "fam" }, b: { alias: "fam" } } },
    wt: { id: "wt", name: "Weight/Semibold", collectionId: "c", type: "string", valuesByMode: { a: "Semibold", b: "Semibold" } },
  },
});

describe("Schrift an Text-Variablen", () => {
  it("findet abweichende Werte (auch über Aliase), Schnitt mit Gewicht", () => {
    const d = doc(text({ fontFamily: "alias", fontStyle: "wt" }));
    expect(fontBindingChanges(d)).toEqual({ t: { fontStyle: "Semibold" } });
    expect(fontBindingChanges(d, { c: "b" })).toEqual({ t: { fontFamily: "Roboto", fontStyle: "Semibold" } });
    expect(fontStylePatch({ fontStyle: "Semi Bold Italic" })).toEqual({ fontStyle: "Semi Bold Italic", fontWeight: 600 });
    expect(styleWeight("Bold")).toBe(700);
  });

  it("Mode-Wechsel setzt die Schrift (Neusatz nötig)", () => {
    const d = doc(text({ fontFamily: "fam" }));
    const r = responsivePatch(d, d.nodes.t!, { c: "b" });
    expect(r?.patch.text?.style.fontFamily).toBe("Roboto");
    expect(r?.text).toBe(true);
  });

  it("binden, lösen und bei Änderung von Hand lösen", () => {
    const n = text(undefined);
    const bound = { ...n, ...bindFont(n, "fontFamily", "fam") };
    expect(bound.bindings).toEqual({ fontFamily: "fam" });
    expect(bindFont(bound, "fontFamily", undefined)).toEqual({ bindings: undefined });
    const edited = detachEditedBindings(bound, { text: { ...n.text!, style: { ...n.text!.style, fontFamily: "Inter" } } });
    expect(edited.bindings).toBeUndefined();
    expect("bindings" in edited).toBe(true);
    const sizeOnly = detachEditedBindings(bound, { text: { ...n.text!, style: { ...n.text!.style, fontSize: 20 } } });
    expect("bindings" in sizeOnly).toBe(false);
  });
});
