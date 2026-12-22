import { describe, expect, it } from "vitest";
import type { MoqliDocument } from "@moqli/model";
import { exportStyleDictionary, exportTokens } from "../src/tokens.ts";

const doc = {
  nodes: {}, styles: {}, paths: {}, assets: {},
  variables: { a: { id: "a", name: "color/accent", type: "color", collectionId: "s", valuesByMode: { h: { r: 1, g: 0, b: 0, a: 1 }, d: { r: 0, g: 0, b: 1, a: 1 } } } },
  variableCollections: {
    s: { id: "s", name: "Semantik", modes: [{ id: "h", name: "Hell" }, { id: "d", name: "Dunkel" }], defaultModeId: "h" },
    b: { id: "b", name: "Marke B", extends: "s", modes: [{ id: "bh", name: "Hell", parentModeId: "h" }, { id: "bd", name: "Dunkel", parentModeId: "d" }], defaultModeId: "bh", overrides: { a: { bh: { r: 0, g: 1, b: 0, a: 1 } } } },
  },
} as unknown as MoqliDocument;

describe("Marken im Token-Export", () => {
  it("CSS: eigener Selektor je Marken-Mode", () => {
    const css = exportTokens(doc, "css").text;
    expect(css).toContain('[data-semantik="marke-b-hell"] {\n  --color-accent: #00ff00;');
    expect(css).toContain('[data-semantik="marke-b-dunkel"] {\n  --color-accent: #0000ff;'); // geerbt aus Dunkel
  });
  it("JSON: Marken-Modes unter $extensions", () => {
    const j = JSON.parse(exportTokens(doc, "json").text);
    expect(j.color.accent.$extensions["app.moqli"].modes).toMatchObject({ Dunkel: "#0000ff", "Marke B / Hell": "#00ff00", "Marke B / Dunkel": "#0000ff" });
  });
  it("Style Dictionary: Datei je Mode, Marken erben, Namen DTCG-tauglich", () => {
    const d = { ...doc, variables: { ...doc.variables, x: { id: "x", name: "space/1.5", type: "number", collectionId: "s", valuesByMode: { h: 6 } } } } as unknown as MoqliDocument;
    const sd = exportStyleDictionary(d, "Mein Kit");
    expect(Object.keys(sd.files).sort()).toEqual(["README.md", "config.mjs", "package.json", "themes.json", "tokens/semantik/dunkel.json", "tokens/semantik/hell.json", "tokens/semantik/marke-b-dunkel.json", "tokens/semantik/marke-b-hell.json"]);
    const bh = JSON.parse(sd.files["tokens/semantik/marke-b-hell.json"]!);
    expect(bh.color.accent.$value).toBe("#00ff00");
    expect(JSON.parse(sd.files["tokens/semantik/marke-b-dunkel.json"]!).color.accent.$value).toBe("#0000ff");
    expect(bh.space["1_5"].$value).toBe("6px"); // fehlt im Mode → Standard; „.“ im Namen ersetzt
    expect(JSON.parse(sd.files["themes.json"]!)[0]).toMatchObject({ slug: "semantik", defaultMode: "hell" });
    expect(sd.files["config.mjs"]).toContain('"MeinKit"');
  });
});
