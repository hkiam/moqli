import { describe, expect, it } from "vitest";
import { groupImportReport, hasImportReport, importNotice, type StoredImportReport } from "../src/importreport.ts";

const figma = (extra: Partial<StoredImportReport> = {}): StoredImportReport => ({ source: { kind: "design", version: 101, fileName: "Shop" }, warnings: [], ...extra });

describe("Importbericht gruppieren", () => {
  it("erkennt Berichte aus einem Import; Dateien aus Moqli haben keinen", () => {
    expect(hasImportReport(figma())).toBe(true);
    expect(hasImportReport({})).toBe(false);
    expect(hasImportReport(undefined)).toBe(false);
  });

  it("ordnet Hinweise nach Bereichen, Warnungen vor Annäherungen, und zählt nur Warnungen für den Hinweis", () => {
    const g = groupImportReport(figma({
      issues: [
        { category: "prototype", code: "prototype:no-target:navigate", severity: "info", message: "ohne Ziel", count: 9, examples: [] },
        { category: "layers", code: "layer:STICKY", severity: "warning", message: "Notizzettel", count: 2, examples: [{ nodeId: "1:2", name: "Idee", page: "Workshop" }] },
        { category: "layers", code: "layer:WIDGET", severity: "warning", message: "Widget", count: 1, examples: [] },
        { category: "prototype", code: "prototype:trigger:ON_MEDIA_END", severity: "warning", message: "Video endet", count: 1, examples: [] },
        { category: "effects", code: "effect:REPEAT", severity: "warning", message: "Effekt", count: 3, examples: [] },
        { category: "paints", code: "paint:emoji", severity: "info", message: "Emoji", count: 4, examples: [] },
      ],
      externalComponents: [{ componentId: "9:1", uses: 3 }, { componentId: "9:2", uses: 2 }],
      images: { referenced: 4, missing: ["ab"] },
    }), {
      fonts: [{ family: "Roboto", texts: 12, status: "missing" }, { family: "Inter", texts: 3, status: "partial" }],
      copies: { components: 4, styles: 2, variables: 0, total: 6 },
    });
    expect(g.sourceLabel).toBe("Figma");
    expect(g.sections.map((s) => s.id)).toEqual(["layers", "prototype", "paints", "fonts", "libraries"]);
    expect(g.sections[1]!.items.map((i) => i.key)).toEqual(["prototype:trigger:ON_MEDIA_END", "prototype:no-target:navigate"]);
    // Effekte und Bilder stehen bei den Füllungen
    expect(g.sections[2]!.items.map((i) => i.key)).toEqual(["effect:REPEAT", "images:missing", "paint:emoji"]);
    expect(g.sections[3]!.items.map((i) => i.message)).toEqual(["Schrift „Roboto“ fehlt in der Organisation", "Von „Inter“ fehlen einzelne Schnitte"]);
    const libs = g.sections[4]!.items;
    expect(libs[0]!.message).toMatch(/^5 Instanzen zeigen auf 2 Komponenten/);
    expect(libs[1]).toMatchObject({ severity: "info", message: "4 Komponenten und 2 Stile sind Kopien aus Figma-Bibliotheken (ohne Updates)" });
    expect(g.sections.every((s) => s.next.length > 20)).toBe(true);
    // STICKY, WIDGET, Auslöser, Effekt, Bilder, 2 Schriften, Fremdkomponenten
    expect(g.warnings).toBe(8);
    expect(g.infos).toBe(3);
    expect(importNotice(g)).toBe("Import mit 8 Hinweisen");
  });

  it("leitet Hinweise älterer Berichte aus den Warnungstexten ab", () => {
    const g = groupImportReport(figma({ warnings: [
      "Knotentyp STICKY (1:2) übersprungen", "Knotentyp STICKY (1:3) übersprungen", "Effekt REPEAT nicht unterstützt",
      "Paint-Typ NOISE nicht unterstützt", "Blob 4 fehlt", "Etwas Unerwartetes",
    ] }));
    expect(g.sections.map((s) => [s.id, s.items.map((i) => [i.key, i.count])])).toEqual([
      ["layers", [["layer:STICKY", 2]]],
      ["paints", [["effect:REPEAT", 1], ["paint:NOISE", 1]]],
      ["other", [["geometry", 1], ["text:Etwas Unerwartetes", 1]]],
    ]);
    expect(g.sections[0]!.items[0]!.examples.map((e) => e.nodeId)).toEqual(["1:2", "1:3"]);
  });

  it("übernimmt Sketch- und Penpot-Berichte mit nicht unterstützten Ebenenarten", () => {
    const g = groupImportReport({ source: { kind: "sketch" }, warnings: ["3 Texte ließen sich nicht setzen"], unsupported: { slice: 2, hotspot: 0 } });
    expect(g.sourceLabel).toBe("Sketch");
    expect(g.sections.map((s) => s.id)).toEqual(["layers", "other"]);
    expect(g.sections[0]!.items).toMatchObject([{ key: "unsupported:slice", count: 2 }]);
  });

  it("ohne Warnungen kein Hinweis nach dem Import", () => {
    const g = groupImportReport(figma({ issues: [{ category: "paints", code: "paint:emoji", severity: "info", message: "Emoji", count: 1, examples: [] }] }));
    expect(g.warnings).toBe(0);
    expect(importNotice(g)).toBeUndefined();
    expect(importNotice(groupImportReport(figma({ issues: [] })))).toBeUndefined();
  });
});
