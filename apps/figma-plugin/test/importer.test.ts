import { describe, expect, it } from "vitest";
import { buildFigmaBundle, figmaPath } from "@moqli/io-code";
import { importSketch } from "@moqli/io-formats";
import { readFileSync } from "node:fs";
import { importFig } from "@moqli/io-figma";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { buildSketchFixture } from "../../../packages/io-formats/test/sketch-fixture.ts";
import { importBundle } from "../src/importer.ts";
import { FakeFigma } from "./fake-figma.ts";

describe("Export nach Figma", () => {
  const src = importSketch(buildSketchFixture(), { fileName: "Test.sketch" });
  const bundle = buildFigmaBundle(src.document, src.images);

  it("baut das Paket in Figma-Schreibweise", () => {
    expect(bundle.format).toBe("moqli-figma-import");
    expect(bundle.pages.map((p) => p.name)).toEqual(["Start", "Symbole"]);
    const ab = bundle.pages[0]!.nodes[0]!;
    expect(ab).toMatchObject({ type: "FRAME", name: "Anmeldung", clipsContent: true, transform: [[1, 0, 0], [0, 1, 0]] });
    const card = ab.children!.find((c) => c.name === "Karte")!;
    expect(card).toMatchObject({ type: "RECTANGLE", cornerRadius: 12, strokeAlign: "INSIDE", constraints: { horizontal: "STRETCH", vertical: "SCALE" } });
    expect(card.effects![0]).toMatchObject({ type: "DROP_SHADOW", offset: { x: 0, y: 4 }, radius: 12 });
    // Verlauf: Figma-Matrix ist die Umkehrung (Knoten → Verlaufsraum): (0.5, 0) ↦ (0, 0.5)
    const grad = ab.children!.find((c) => c.name === "Avatar")!.fills![0]!;
    expect(grad.type).toBe("GRADIENT_LINEAR");
    const m = (grad as { gradientTransform: number[][] }).gradientTransform;
    expect([m[0]![0]! * 0.5 + m[0]![1]! * 0 + m[0]![2]!, m[1]![0]! * 0.5 + m[1]![1]! * 0 + m[1]![2]!]).toEqual([0, 0.5]);
    const tri = ab.children!.find((c) => c.name === "Dreieck")!;
    expect(tri.vectorPaths).toEqual([{ windingRule: "NONZERO", data: "M 20 0 C 20 0 40 15 40 30 L 0 30 L 20 0 Z" }]);
    const title = ab.children!.find((c) => c.name === "Titel")!;
    expect(title.text).toMatchObject({ characters: "Hallo Welt", fontName: { family: "Inter", style: "Bold" }, textAutoResize: "WIDTH_AND_HEIGHT", ranges: [{ start: 6, end: 10, fontName: { family: "Inter", style: "Regular" } }] });
    const inst = ab.children!.find((c) => c.name === "Button breit")!;
    expect(inst).toMatchObject({ type: "INSTANCE", componentId: "MASTER-1", overrides: [{ path: ["BTN-LABEL"], characters: "Jetzt anmelden" }] });
    expect(inst.reactions).toEqual([{ trigger: { type: "ON_CLICK" }, actions: [{ type: "NODE", destinationId: "AB-2", navigation: "NAVIGATE", transition: { type: "SLIDE_IN", direction: "RIGHT", duration: 0.3, matchLayers: false, easing: { type: "EASE_OUT" } } }] }]);
    expect(Object.keys(bundle.images)).toHaveLength(1);
    expect(bundle.variables[0]).toMatchObject({ name: "Marke/Primär", type: "COLOR" });
    expect(bundle.styles.map((s) => s.type).sort()).toEqual(["PAINT", "TEXT"]);
    expect(bundle.pages[0]!.flows).toEqual([{ nodeId: "AB-1", name: "Anmeldung" }]);
  });

  it("schreibt SVG-Pfade in Figma-Schreibweise", () => {
    expect(figmaPath("M0 0L10.5 -2C1 2 3 4 5 6Z")).toBe("M 0 0 L 10.5 -2 C 1 2 3 4 5 6 Z");
    expect(figmaPath("M0 0l10 10")).toBeUndefined();
  });

  it("baut das Paket mit dem Plugin in Figma auf", async () => {
    const api = new FakeFigma();
    const report = await importBundle(api as never, JSON.parse(JSON.stringify(bundle)));
    expect(report).toMatchObject({ pages: 2, instances: 1, images: 1, variables: 1, styles: 2 });
    expect(api.pages.map((p) => p.name)).toEqual(["Start", "Symbole"]);
    const ab = api.find("Anmeldung")!;
    expect(ab.type).toBe("FRAME");
    expect(ab.children.map((c) => c.name)).toEqual(["Karte", "Avatar", "Dreieck", "Titel", "Foto", "Button breit", "Ring", "Maskiert"]);
    expect(ab.children.map((c) => c.type)).toEqual(["RECTANGLE", "ELLIPSE", "VECTOR", "TEXT", "RECTANGLE", "INSTANCE", "BOOLEAN_OPERATION", "GROUP"]);
    // Platzhalter sind weg, Gruppen und boolesche Formen haben ihre Kinder
    expect(api.find("Ring")!).toMatchObject({ booleanOperation: "SUBTRACT" });
    expect(api.find("Ring")!.children).toHaveLength(2);
    expect(api.find("Maske")!.isMask).toBe(true);
    // Instanz mit Override
    const inst = api.find("Button breit")!;
    expect(inst.mainComponent).toBe(api.find("Button"));
    expect(inst.width).toBe(240);
    expect(inst.children.find((c) => c.name === "Beschriftung")!.characters).toBe("Jetzt anmelden");
    // Text mit Abschnitt, Bild, Variable an der Füllung, Stil
    const title = api.find("Titel")!;
    expect(title.characters).toBe("Hallo Welt");
    expect(title.ranges).toContainEqual({ s: 6, e: 10, fontName: { family: "Inter", style: "Regular" } });
    expect(api.find("Foto")!.fills[0]).toMatchObject({ type: "IMAGE", imageHash: "img1" });
    expect(api.find("Hintergrund")!.fills[0].boundVariables.color.id).toBe(api.collections[0].variables[0].id);
    expect(api.collections[0]).toMatchObject({ name: "Farbfelder", modes: [{ name: "Standard" }] });
    // Prototyp: Ziel ist die Figma-ID der Zeichenfläche
    expect(inst.reactions[0].actions[0]).toMatchObject({ type: "NODE", destinationId: api.find("Willkommen")!.id, navigation: "NAVIGATE" });
    expect(api.find("Zurück")!.reactions[0].actions).toEqual([{ type: "BACK" }]);
    expect(api.pages[0]!.flowStartingPoints).toEqual([{ nodeId: ab.id, name: "Anmeldung" }]);
    expect(api.currentPage).toBe(api.pages[0]);
  });

  it("ersetzt fehlende Schriften und meldet es", async () => {
    const b = JSON.parse(JSON.stringify(bundle));
    b.pages[0].nodes[0].children.find((c: { name: string }) => c.name === "Titel").text.fontName = { family: "Fehlt", style: "Bold" };
    const api = new FakeFigma();
    const report = await importBundle(api as never, b);
    expect(report.warnings.some((w) => /Fehlt Bold.*Inter Bold/.test(w))).toBe(true);
    expect(api.find("Titel")!.fontName).toEqual({ family: "Inter", style: "Bold" });
  });

  it("lehnt fremde Dateien ab", async () => {
    await expect(importBundle(new FakeFigma() as never, { format: "x" } as never)).rejects.toThrow(/Moqli/);
  });
});

const fig = realFigFiles().find((f) => f.includes("HR Dashboard"));
describe.skipIf(!fig)("Export nach Figma mit einer echten Datei", () => {
  it("überträgt alle Seiten ohne Fehler", async () => {
    const r = importFig(readFileSync(fig!));
    const bundle = buildFigmaBundle(r.document, r.images);
    const count = (list: { children?: unknown[] }[]): number => list.reduce((a, n) => a + 1 + count((n.children ?? []) as never), 0);
    const total = bundle.pages.reduce((a, p) => a + count(p.nodes), 0);
    expect(total).toBeGreaterThan(500);
    const api = new FakeFigma();
    const report = await importBundle(api as never, JSON.parse(JSON.stringify(bundle)));
    expect(report.pages).toBe(bundle.pages.length);
    expect(report.instances).toBeGreaterThan(10);
    expect(report.nodes + report.instances).toBeGreaterThan(total * 0.95);
    // keine Platzhalter übrig, die nicht ersetzt wurden
    expect(report.warnings.filter((w) => /Komponente fehlt/.test(w))).toEqual([]);
    console.log(`Figma-Export: ${total} Ebenen, ${report.instances} Instanzen, ${report.images} Bilder; Hinweise: ${report.warnings.join(" | ")}`);
  }, 120_000);
});
