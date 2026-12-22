/**
 * Strang Q (docs/19): Abgleich gebundener Werte ohne Browser – Farben, Zahlen (Auto Layout zieht nach), Texte mit
 * gebundener Größe (neu gesetzt), Texte in Instanzen, Begrenzung auf freigegebene Knoten.
 */
import { describe, expect, it } from "vitest";
import { bindingSyncChanges, MODEL_VERSION, type MoqliDocument, type Node, type TextLayouter } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 };
const text = (id: string, parentId: string, position: string, fontSize: number, extra: Partial<Node> = {}) => node(id, "text", parentId, position, {
  text: { characters: "Hallo", autoResize: "width-and-height", style: { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize, textAlign: "left", verticalAlign: "top", lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } } as Node["text"],
  ...extra,
});

const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Bindungen", rootId: "d", paths: {}, assets: {}, styles: {},
  variableCollections: { c: { id: "c", name: "Tokens", modes: [{ id: "m", name: "Standard" }], defaultModeId: "m" } },
  variables: {
    brand: { id: "brand", name: "Marke", collectionId: "c", type: "color", valuesByMode: { m: red } },
    gap: { id: "gap", name: "Abstand", collectionId: "c", type: "number", valuesByMode: { m: 24 } },
    size: { id: "size", name: "Größe", collectionId: "c", type: "number", valuesByMode: { m: 20 } },
  },
  nodes: {
    d: node("d", "document", null, "!"),
    a: node("a", "page", "d", "a"),
    b: node("b", "page", "d", "b"),
    // Seite a: Komponente mit gebundener Textgröße (12 statt 20) und Instanz davon
    comp: node("comp", "component", "a", "a", { size: { x: 100, y: 40 } }),
    label: text("label", "comp", "a", 12, { bindings: { fontSize: "size" } }),
    inst: node("inst", "instance", "a", "b", { size: { x: 100, y: 40 }, component: { componentId: "comp", overrides: [] }, derived: { instance: [{ path: ["label"], props: { derived: { text: { glyphs: [], baselines: [] } as never } } }] } }),
    // Seite b: Auto-Layout-Liste mit gebundenem Abstand (8 statt 24), Farbe noch blau
    list: node("list", "frame", "b", "a", { size: { x: 100, y: 56 }, bindings: { spacing: "gap" }, autoLayout: { direction: "vertical", spacing: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "fixed", wrap: false } }),
    r1: node("r1", "rectangle", "list", "a", { size: { x: 100, y: 24 }, fills: [{ type: "solid", color: blue, opacity: 1, visible: true, blendMode: "normal", variable: { variableId: "brand" } }] }),
    r2: node("r2", "rectangle", "list", "b", { size: { x: 100, y: 24 }, transform: [1, 0, 0, 1, 0, 32] }),
  },
});

/** Textsatz zum Testen: Breite = Zeichen × Größe/2, Höhe = Größe */
const layoutText: TextLayouter = (n) => n.text ? { size: { x: n.text.characters.length * n.text.style.fontSize / 2, y: n.text.style.fontSize }, derived: { glyphs: [], baselines: [n.text.style.fontSize] } as never, paths: { [`p-${n.id}-${n.text.style.fontSize}`]: "M0 0" } } : undefined;

describe("bindingSyncChanges", () => {
  it("zieht Farben, Zahlen samt Auto Layout und Texte (auch in Instanzen) nach", () => {
    const r = bindingSyncChanges(sample(), { layoutText });
    expect((r.updated["r1"]!.fills![0] as { color: unknown }).color).toEqual(red);
    expect(r.updated["list"]!.autoLayout!.spacing).toBe(24);
    // Auto Layout: zweite Zeile rückt nach, Liste wächst (hug)
    expect(r.updated["r2"]!.transform![5]).toBe(48);
    expect(r.updated["list"]!.size!.y).toBe(72);
    // Text mit gebundener Größe neu gesetzt
    expect(r.updated["label"]!.text!.style.fontSize).toBe(20);
    expect(r.updated["label"]!.size).toEqual({ x: 50, y: 20 });
    expect(r.paths["p-label-20"]).toBe("M0 0");
    // Glyphen der Instanz stammen vom Text der Komponente
    const d = r.updated["inst"]!.derived!.instance!.find((o) => o.path.join("/") === "label")!;
    expect(d.props.size).toEqual({ x: 50, y: 20 });
    expect(r.texts).toBe(2);
  });

  it("schreibt nur freigegebene Knoten, rechnet aber gegen das ganze Dokument", () => {
    const doc = sample();
    const onB = new Set(["list", "r1", "r2"]);
    const r = bindingSyncChanges(doc, { only: (id) => onB.has(id), layoutText });
    expect(Object.keys(r.updated).sort()).toEqual(["list", "r1", "r2"]);
    // erneut auf dem Ergebnis: nichts mehr zu tun
    const after: MoqliDocument = { ...doc, nodes: { ...doc.nodes } };
    for (const [id, p] of Object.entries(bindingSyncChanges(doc, { layoutText }).updated)) after.nodes[id] = { ...after.nodes[id]!, ...p };
    expect(Object.keys(bindingSyncChanges(after, { layoutText }).updated)).toEqual([]);
  });
});
