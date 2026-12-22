import { describe, expect, it } from "vitest";
import { buildChildIndex, type Node } from "@moqli/model";
import { byName, importPenpot, isPenpotFile, isSketchFile } from "../src/index.ts";
import { buildPenpotFixture } from "./penpot-fixture.ts";

describe("Penpot-Import", () => {
  const bytes = buildPenpotFixture();
  const r = importPenpot(bytes, { fileName: "Test.penpot" });
  const doc = r.document;
  const n = (name: string) => byName(doc, name)!;

  it("erkennt Penpot-Dateien", () => {
    expect(isPenpotFile(bytes)).toBe(true);
    expect(isSketchFile(bytes)).toBe(false);
  });

  it("bildet Seiten, Rahmen und Reihenfolge ab", () => {
    const kids = buildChildIndex(doc);
    const pages = kids.get(doc.rootId)!;
    expect(pages.map((p) => p.name)).toEqual(["Seite 1", "Leer"]);
    expect(pages[0]!.background).toMatchObject({ r: 240 / 255, b: 245 / 255 });
    expect(kids.get(pages[0]!.id)!.map((k) => [k.type, k.name])).toEqual([["frame", "Startseite"], ["component", "Button"]]);
    const start = n("Startseite");
    expect(start).toMatchObject({ transform: [1, 0, 0, 1, 100, 50], size: { x: 400, y: 300 }, clipsContent: true, cornerRadius: 8 });
    expect(start.prototype?.start).toEqual({ name: "Hauptablauf" });
    expect(kids.get(start.id)!.map((k) => k.name)).toEqual(["Karte", "Punkt", "Gedreht", "Linie", "Überschrift", "Foto", "Maskiert", "Vereint", "Zeile"]);
    expect(r.report.source).toMatchObject({ kind: "penpot", app: "penpot/2.8.0" });
  });

  it("rechnet Lagen relativ zum Elternknoten, auch gedreht", () => {
    expect(n("Karte").transform).toEqual([1, 0, 0, 1, 20, 20]);
    const rot = n("Gedreht");
    const [a, b, c, d, e, f] = rot.transform;
    expect([a, b, c, d]).toEqual([0, 1, -1, 0]);
    // Mitte (20, 10) im Knoten → (440 − 100, 80 − 50) im Rahmen
    expect(a * 20 + c * 10 + e).toBeCloseTo(340);
    expect(b * 20 + d * 10 + f).toBeCloseTo(30);
    expect(n("Inhalt").transform).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it("übernimmt Füllungen, Konturen, Schatten, Radien und Constraints", () => {
    const card = n("Karte");
    expect(card.fills[0]).toMatchObject({ type: "linear-gradient", stops: [{ color: { r: 1 } }, { color: { b: 1 } }] });
    expect(card.stroke).toMatchObject({ weight: 2, align: "inside", dashes: [8, 8] });
    expect(card.effects[0]).toMatchObject({ type: "drop-shadow", radius: 10, offset: { y: 4 }, color: { a: 0.25 } });
    expect(card.cornerRadius).toEqual([4, 4, 0, 0]);
    expect(card.constraints).toEqual({ horizontal: "stretch", vertical: "start" });
    const dot = n("Punkt");
    expect(dot.type).toBe("ellipse");
    const p = dot.fills[0] as Extract<Node["fills"][number], { type: "solid" }>;
    expect(p.opacity).toBe(0.5);
    expect(doc.variables[p.variable!.variableId]).toMatchObject({ name: "Marke/Primär", type: "color" });
    expect(Object.values(doc.styles!)[0]).toMatchObject({ type: "text", name: "Text/H1", text: { fontFamily: "Inter", fontStyle: "Bold", fontSize: 32, textCase: "upper", lineHeight: { value: 120, unit: "percent" } } });
  });

  it("übernimmt Pfade und boolesche Formen in Knotenkoordinaten", () => {
    const line = n("Linie");
    expect(doc.paths[line.derived!.fillGeometry![0]!.pathId]).toBe("M0 50C30 0 70 0 100 0L100 50");
    expect(line.stroke).toMatchObject({ cap: "round", weight: 1 });
    const bool = n("Vereint");
    expect(bool).toMatchObject({ type: "boolean", booleanOp: "subtract" });
    expect(doc.paths[bool.derived!.fillGeometry![0]!.pathId]).toBe("M0 0L30 0L30 20Z");
  });

  it("übernimmt Texte mit Absätzen und Abschnitten", () => {
    const t = n("Überschrift");
    expect(t.text!.characters).toBe("Guten Tag\nzweite Zeile");
    expect(t.text!.autoResize).toBe("height");
    expect(t.text!.style).toMatchObject({ fontFamily: "Inter", fontStyle: "Bold", fontWeight: 700, fontSize: 20, textAlign: "center", verticalAlign: "center", lineHeight: { value: 150, unit: "percent" } });
    expect(t.text!.runs).toEqual([
      { start: 6, end: 9, style: { fontStyle: "Italic", fontWeight: 400 }, fills: [expect.objectContaining({ color: expect.objectContaining({ r: 0.8 }) })] },
      { start: 10, end: 22, style: { fontFamily: "Source Sans Pro", fontStyle: "Regular", fontWeight: 400, fontSize: 14 } },
    ]);
  });

  it("übernimmt Bilder, Masken, Flex-Layout und Komponenten", () => {
    const foto = n("Foto");
    const hash = (foto.fills[0] as { imageHash: string }).imageHash;
    expect(r.images.get(hash)?.length).toBeGreaterThan(0);
    expect(n("Maske").isMask).toBe(true);
    expect(n("Maskiert").type).toBe("group");
    expect(n("Zeile").autoLayout).toEqual({
      direction: "horizontal", spacing: 8, padding: { top: 4, right: 6, bottom: 4, left: 6 }, primaryAlign: "space-between", counterAlign: "center",
      primarySizing: "hug", counterSizing: "fixed", wrap: false,
    });
    expect(n("Zeile").clipsContent).toBe(false);
    expect(n("Button").type).toBe("component");
  });

  it("übernimmt Interaktionen", () => {
    expect(n("Zeile").prototype!.interactions).toEqual([{ trigger: "click", actions: [{ type: "navigate", target: "F-2", transition: { type: "slide-in", duration: 0.4, direction: "right" } }] }]);
    expect(n("Button").prototype!.interactions).toEqual([{ trigger: "after-delay", delay: 1.5, actions: [{ type: "back" }] }]);
  });

  it("lehnt andere ZIP-Dateien ab", () => {
    expect(() => importPenpot(new Uint8Array([0x50, 0x4b, 3, 4]))).toThrow(/Penpot/);
  });
});
