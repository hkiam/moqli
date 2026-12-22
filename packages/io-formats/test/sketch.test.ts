import { describe, expect, it } from "vitest";
import { buildChildIndex, type Node } from "@moqli/model";
import { byName, fontFromPostScript, gradientMatrix, importSketch, isSketchFile } from "../src/index.ts";
import { buildSketchFixture } from "./sketch-fixture.ts";

describe("Sketch-Import", () => {
  const bytes = buildSketchFixture();
  const r = importSketch(bytes, { fileName: "Test.sketch" });
  const doc = r.document;
  const n = (name: string) => byName(doc, name)!;

  it("erkennt Sketch-Dateien", () => {
    expect(isSketchFile(bytes)).toBe(true);
    expect(isSketchFile(new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it("bildet Seiten, Zeichenflächen und Bericht ab", () => {
    const kids = buildChildIndex(doc);
    const pages = kids.get(doc.rootId)!;
    expect(pages.map((p) => p.name)).toEqual(["Start", "Symbole"]);
    expect(kids.get(pages[0]!.id)!.map((a) => [a.type, a.name])).toEqual([["frame", "Anmeldung"], ["frame", "Willkommen"]]);
    const ab = n("Anmeldung");
    expect(ab.clipsContent).toBe(true);
    expect(ab.fills[0]).toMatchObject({ type: "solid", color: { r: 1, g: 1, b: 1 } });
    expect(ab.prototype?.start).toEqual({ name: "Anmeldung" });
    expect(n("Willkommen").transform).toEqual([1, 0, 0, 1, 475, 0]);
    expect(r.report.source).toMatchObject({ kind: "sketch", version: 150, app: "Sketch 2025.1" });
    expect(r.report.pages).toHaveLength(2);
    expect(r.report.unsupported).toMatchObject({ Slice: 1 });
    expect(r.report.fonts.map((f) => `${f.family} ${f.style}`)).toEqual(expect.arrayContaining(["Inter Bold", "Inter Regular", "Inter Semi Bold"]));
    expect(r.thumbnail?.length).toBeGreaterThan(0);
    // Kinder in Reihenfolge (unterste zuerst)
    expect(kids.get(ab.id)!.map((k) => k.name)).toEqual(["Karte", "Avatar", "Dreieck", "Titel", "Foto", "Button breit", "Ring", "Maskiert"]);
  });

  it("übernimmt Formen, Stile und Constraints", () => {
    const card = n("Karte");
    expect(card).toMatchObject({ type: "rectangle", cornerRadius: 12, size: { x: 343, y: 200 }, transform: [1, 0, 0, 1, 16, 80] });
    expect(card.stroke).toMatchObject({ weight: 1, align: "inside" });
    expect(card.effects[0]).toMatchObject({ type: "drop-shadow", offset: { x: 0, y: 4 }, radius: 12 });
    expect(card.constraints).toEqual({ horizontal: "stretch", vertical: "scale" });
    const avatar = n("Avatar");
    expect(avatar.type).toBe("ellipse");
    expect(avatar.fills[0]).toMatchObject({ type: "linear-gradient", stops: [{ position: 0 }, { position: 1 }] });
    const tri = n("Dreieck");
    expect(tri.type).toBe("vector");
    expect(tri.vector!.anchors).toHaveLength(3);
    expect(doc.paths[tri.derived!.fillGeometry![0]!.pathId]).toBe("M20 0C20 0 40 15 40 30L0 30L20 0Z");
    // um 90° gedreht: um die Mitte (120, 115)
    const [a, b, c, d, e, f] = tri.transform;
    expect([a, b, c, d].map((v) => Math.round(v))).toEqual([0, -1, 1, 0]);
    expect(e + a * 20 + c * 15).toBeCloseTo(120);
    expect(f + b * 20 + d * 15).toBeCloseTo(115);
    // Farbfeld wird Variable
    const bg = n("Hintergrund");
    const v = doc.variables[(bg.fills[0] as Extract<Node["fills"][number], { type: "solid" }>).variable!.variableId]!;
    expect(v.name).toBe("Marke/Primär");
    expect(doc.variableCollections[v.collectionId]!.name).toBe("Farbfelder");
    expect(Object.values(doc.styles!).map((s) => [s.type, s.name])).toEqual(expect.arrayContaining([["paint", "Karte/Standard"], ["text", "Überschrift"]]));
  });

  it("übernimmt Texte mit Stilabschnitten", () => {
    const t = n("Titel");
    expect(t.text).toMatchObject({ characters: "Hallo Welt", autoResize: "width-and-height", style: { fontFamily: "Inter", fontStyle: "Bold", fontWeight: 700, fontSize: 24 } });
    expect(t.text!.runs).toEqual([{ start: 6, end: 10, style: { fontStyle: "Regular", fontWeight: 400 }, fills: [expect.objectContaining({ color: expect.objectContaining({ r: 0.9 }) })] }]);
    const label = n("Beschriftung");
    expect(label.text!.style).toMatchObject({ fontStyle: "Semi Bold", textAlign: "center", verticalAlign: "center", lineHeight: { value: 20, unit: "px" } });
    expect(label.text!.autoResize).toBe("height");
  });

  it("übernimmt Bilder, boolesche Gruppen und Masken", () => {
    const foto = n("Foto");
    expect(foto.fills[0]).toMatchObject({ type: "image", scaleMode: "fill" });
    const hash = (foto.fills[0] as { imageHash: string }).imageHash;
    expect(r.images.get(hash)?.length).toBeGreaterThan(0);
    expect(doc.assets[hash]).toMatchObject({ mime: "image/png" });
    const ring = n("Ring");
    expect(ring).toMatchObject({ type: "boolean", booleanOp: "subtract" });
    expect(buildChildIndex(doc).get(ring.id)!.map((k) => k.type)).toEqual(["ellipse", "ellipse"]);
    expect(n("Maske")).toMatchObject({ isMask: true, maskType: "outline" });
    expect(n("Maskiert").type).toBe("group");
  });

  it("verknüpft Symbole als Komponenten und Instanzen mit Overrides und Constraints", () => {
    const master = n("Button");
    expect(master.type).toBe("component");
    const inst = n("Button breit");
    expect(inst.component!.componentId).toBe(master.id);
    expect(inst.component!.overrides).toEqual([{ path: ["BTN-LABEL"], props: { text: expect.objectContaining({ characters: "Jetzt anmelden" }) } }]);
    // 120 → 240 breit: Hintergrund und Beschriftung strecken sich
    const derived = inst.derived!.instance!;
    expect(derived.find((d) => d.path[0] === "BTN-BG")!.props.size).toEqual({ x: 240, y: 40 });
    expect(derived.find((d) => d.path[0] === "BTN-LABEL")!.props.size).toEqual({ x: 200, y: 20 });
  });

  it("übernimmt Prototyp-Verknüpfungen", () => {
    expect(n("Button breit").prototype!.interactions).toEqual([{ trigger: "click", actions: [{ type: "navigate", target: "AB-2", transition: { type: "slide-in", duration: 0.3, direction: "right" } }] }]);
    expect(n("Zurück").prototype!.interactions![0]!.actions).toEqual([{ type: "back" }]);
  });

  it("liest Schriftnamen und Verlaufsrichtungen", () => {
    expect(fontFromPostScript("OpenSans-SemiBoldItalic")).toEqual({ family: "Open Sans", style: "Semi Bold Italic", weight: 600 });
    expect(fontFromPostScript("SFProText-Regular")).toEqual({ family: "SF Pro Text", style: "Regular", weight: 400 });
    expect(fontFromPostScript("Helvetica")).toEqual({ family: "Helvetica", style: "Regular", weight: 400 });
    expect(fontFromPostScript("Roboto-BlackItalic").style).toBe("Black Italic");
    // senkrechter Verlauf oben → unten: (0, 0.5) ↦ (0.5, 0), (1, 0.5) ↦ (0.5, 1)
    const m = gradientMatrix("linear", { x: 0.5, y: 0 }, { x: 0.5, y: 1 }, { x: 100, y: 100 });
    const ap = (u: number, w: number) => [m[0] * u + m[2] * w + m[4], m[1] * u + m[3] * w + m[5]];
    expect(ap(0, 0.5)).toEqual([0.5, 0]);
    expect(ap(1, 0.5)).toEqual([0.5, 1]);
  });

  it("lehnt kaputte Dateien verständlich ab", () => {
    expect(() => importSketch(new Uint8Array([0x50, 0x4b, 3, 4]))).toThrow(/Sketch/);
  });
});
