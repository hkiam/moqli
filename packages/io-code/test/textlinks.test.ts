import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, TextStyle } from "@moqli/model";
import { textStyleValues } from "@moqli/model";
import { generateReact } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const style: TextStyle = { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, lineHeight: { unit: "auto" }, letterSpacing: { value: 0, unit: "px" }, textAlign: "left", verticalAlign: "top" } as TextStyle;

const doc = (t: Omit<NonNullable<Node["text"]>, "autoResize">) => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    screen: node("screen", "frame", "p", "a", { name: "Seite" }),
    t: node("t", "text", "screen", "a", { name: "Hinweis", text: { autoResize: "width-and-height", ...t } as Node["text"] }),
  },
}) as unknown as MoqliDocument;

describe("Links in Texten", () => {
  it("verlinkt Abschnitte im React-Code", () => {
    const code = generateReact(doc({ characters: "Siehe AGB hier", style, runs: [{ start: 6, end: 9, style: { link: "https://example.com/agb" } }] }), "screen");
    expect(code).toContain('<a href="https://example.com/agb" target="_blank" rel="noreferrer">AGB</a>');
  });
  it("verlinkt das ganze Textfeld bzw. Bildschirme der Datei", () => {
    const code = generateReact(doc({ characters: "Weiter", style: { ...style, link: "node:screen" } }), "screen");
    expect(code).toContain('<a href="#screen">Weiter</a>');
  });
  it("gehört nicht zum Textstil", () => {
    expect("link" in textStyleValues({ ...style, link: "https://x" })).toBe(false);
  });
});
