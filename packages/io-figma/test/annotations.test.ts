/** Dev-Mode-Annotationen und Maße aus Figma (Kiwi annotations, measurements, annotationCategories) */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { annotationCategories, findByAddress } from "@moqli/model";
import { figmaLabelToMarkdown } from "../src/annotations.ts";
import { importDecoded, importFig } from "../src/import.ts";
import type { DecodedFig } from "../src/decode.ts";

const g = (s: number, l: number) => ({ sessionID: s, localID: l });
const html = (s: string) => `<p><span style="white-space: pre-wrap;">${s}</span></p>`;

const decoded = (categories?: unknown[]) => ({
  archive: { images: new Map(), version: 106 }, schema: {},
  message: {
    nodeChanges: [
      { guid: g(0, 0), type: "DOCUMENT", name: "Doc", ...(categories ? { annotationCategories: { version: 3, items: categories } } : {}) },
      { guid: g(0, 1), type: "CANVAS", name: "Seite", parentIndex: { guid: g(0, 0), position: "!" } },
      {
        guid: g(1, 1), type: "FRAME", name: "Karte", parentIndex: { guid: g(0, 1), position: "a" }, size: { x: 100, y: 100 },
        annotations: [
          { label: html("Erste <b><strong>fett</strong></b> mit <code>Code</code>"), properties: [{ type: "FILL" }, { type: "WIDTH" }, { type: "FONT_SIZE" }, { type: "LINE_HEIGHT" }], categoryId: g(21, 0) },
          { label: "", properties: [{ type: "STACK_MODE" }], categoryId: g(21, 9) },
          { label: "", properties: [] },
        ],
        measurements: [{ id: g(30, 1), fromNode: g(1, 1), toNode: g(1, 2), fromNodeSide: "RIGHT", freeText: "Abstand fix" }],
      },
      { guid: g(1, 2), type: "FRAME", name: "Nachbar", parentIndex: { guid: g(0, 1), position: "b" }, size: { x: 50, y: 50 }, transform: { m00: 1, m01: 0, m02: 150, m10: 0, m11: 1, m12: 0 } },
      { guid: g(5, 1), type: "SYMBOL", name: "Knopf", parentIndex: { guid: g(0, 1), position: "c" }, size: { x: 50, y: 50 } },
      { guid: g(5, 2), type: "RECTANGLE", name: "Fläche", parentIndex: { guid: g(5, 1), position: "a" }, size: { x: 50, y: 50 } },
      {
        guid: g(6, 1), type: "INSTANCE", name: "Knopf", parentIndex: { guid: g(1, 1), position: "a" }, size: { x: 50, y: 50 },
        symbolData: { symbolID: g(5, 1), symbolOverrides: [{ guidPath: { guids: [g(5, 2)] }, annotations: [{ label: html("In der Instanz"), properties: [{ type: "CORNER_RADIUS" }], categoryId: g(21, 4) }] }] },
      },
      // gelöschte Ebene: Annotation entfällt
      { guid: g(7, 1), type: "FRAME", name: "Weg", isSoftDeleted: true, parentIndex: { guid: g(0, 1), position: "d" }, annotations: [{ label: "weg", properties: [] }] },
    ],
  },
}) as unknown as DecodedFig;

describe("Figma-Annotationen: Text", () => {
  it("wandelt Figmas HTML in Markdown", () => {
    expect(figmaLabelToMarkdown(`<p><span style="white-space: pre-wrap;">Bei fehlender Berechtigung wird die Aktion </span><b><strong style="white-space: pre-wrap;">ausgeblendet</strong></b><span style="white-space: pre-wrap;">, nicht auf </span><code spellcheck="false" style="white-space: pre-wrap;"><span>Disabled</span></code><span style="white-space: pre-wrap;"> gesetzt.</span></p>`))
      .toBe("Bei fehlender Berechtigung wird die Aktion **ausgeblendet**, nicht auf `Disabled` gesetzt.");
    // fett über Code hinweg, Leerzeichen außerhalb der Marker, leere Absätze, Listen
    expect(figmaLabelToMarkdown(`<p><b><strong>Paket L — Property </strong></b><b><code><strong>Type</strong></code></b><b><strong> mit einer</strong></b></p><p><br></p><p>Zweiter</p><ul><li value="1"><span>eins</span></li><li value="2"><span>zwei</span></li></ul><ol><li><span>a</span></li><li><span>b</span></li></ol>`))
      .toBe("**Paket L — Property `Type` mit einer**\n\nZweiter\n- eins\n- zwei\n1. a\n2. b");
    expect(figmaLabelToMarkdown(`<p><i>kursiv</i> &amp; <a href="https://example.org/x?a=1&amp;b=2">Link</a> <s>alt</s></p>`)).toBe("*kursiv* & [Link](https://example.org/x?a=1&b=2) ~~alt~~");
    expect(figmaLabelToMarkdown("schlichter Text &lt;ohne&gt; Tags")).toBe("schlichter Text <ohne> Tags");
    expect(figmaLabelToMarkdown("")).toBe("");
  });
});

describe("Figma-Annotationen: Import", () => {
  it("übernimmt Notizen, Eigenschaften, Kategorien, Ebenen in Instanzen und Maße", () => {
    const r = importDecoded(decoded([
      { id: g(21, 0), preset: "DEVELOPMENT" }, { id: g(21, 1), preset: "INTERACTION" },
      { id: g(21, 4), preset: "NONE", custom: { label: "Prüfen", color: "ORANGE" } },
      { id: g(21, 9), preset: "BEHAVIOR" },
    ]));
    const by = Object.fromEntries(r.annotations.map((a) => [a.origin, a]));
    expect(by["figma:1:1:0"]).toEqual({ origin: "figma:1:1:0", address: "1:1", text: "Erste **fett** mit `Code`", properties: ["fill", "width", "typography"], category: "development" });
    // nur nicht abbildbare Eigenschaft: bleibt als Hinweis im Text
    expect(by["figma:1:1:1"]).toMatchObject({ address: "1:1", text: "Eigenschaften aus Figma: Auto-Layout-Richtung", properties: [], category: "verhalten" });
    // ganz leere Annotation entfällt, gelöschte Ebene ebenso
    expect(by["figma:1:1:2"]).toBeUndefined();
    expect(r.annotations.some((a) => a.address === "7:1")).toBe(false);
    const inst = r.annotations.find((a) => a.address.startsWith("6:1;"))!;
    expect(inst).toMatchObject({ origin: "figma:6:1;5:2:0", address: "6:1;5:2", text: "In der Instanz", properties: ["radius"] });
    expect(findByAddress(r.document, inst.address)?.node.name).toBe("Fläche");
    expect(by["figma:m:30:1"]).toEqual({ origin: "figma:m:30:1", address: "1:1", measureTo: "1:2", text: "Abstand fix", properties: [] });
    expect(r.report.annotations).toEqual({ imported: 4, skipped: 2 });
    // eigene Kategorien: Tabelle im Dokument, eingebaute bleiben erhalten
    const cats = annotationCategories(r.document);
    expect(cats.map((c) => c.id)).toEqual(["development", "interaction", "pruefen", "verhalten", "accessibility", "content"]);
    expect(cats.find((c) => c.id === "pruefen")).toMatchObject({ name: "Prüfen", color: "#ffa629" });
    expect(inst.category).toBe("pruefen");
  });

  it("lässt die Kategorien-Tabelle weg, wenn die Datei nur Figmas Voreinstellungen hat", () => {
    const r = importDecoded(decoded([{ id: g(21, 0), preset: "DEVELOPMENT" }, { id: g(21, 2), preset: "ACCESSIBILITY" }]));
    expect(r.document.annotationCategories).toBeUndefined();
    expect(r.annotations.find((a) => a.origin === "figma:1:1:0")?.category).toBe("development");
    // unbekannte Kategorie-ID: ohne Kategorie
    expect(r.annotations.find((a) => a.origin === "figma:6:1;5:2:0")?.category).toBeUndefined();
  });

  const vis = "testdata/grosse-datei.fig";
  it.skipIf(!existsSync(vis))("liest die Annotationen einer echten Datei", () => {
    const r = importFig(readFileSync(vis));
    expect(r.annotations.length).toBeGreaterThanOrEqual(3);
    for (const a of r.annotations) {
      expect(a.text).not.toMatch(/<\/?[a-z]+[^>]*>/);
      expect(findByAddress(r.document, a.address)).toBeDefined();
    }
    expect(r.annotations.some((a) => a.text.includes("**ausgeblendet**") && a.text.includes("`Disabled`"))).toBe(true);
  });
});
