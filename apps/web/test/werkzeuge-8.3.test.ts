import { describe, expect, it } from "vitest";
import type { Matrix, MoqliDocument, Node } from "@moqli/model";
import { scaleFactor, scaleGroup, scaleOne } from "../src/scaletool.ts";
import { adoptIntoSection } from "../src/sectiontool.ts";
import { newShape } from "../src/editing.ts";
import { COMMANDS, matches } from "../src/shortcuts.ts";

// Welle 8.3: Werkzeugleiste wie UI3 – Skalieren (K), Section (⇧S), Slice (S), Hand (H)
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const docOf = (...nodes: Node[]): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: Object.fromEntries([node("d", "document", null), node("p", "page", "d"), ...nodes].map((n) => [n.id, n])),
});
const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({ key: k, code: `Key${k.toUpperCase()}`, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

describe("Skalieren-Werkzeug", () => {
  it("Faktor folgt der längeren Seite und bleibt in vernünftigen Grenzen", () => {
    expect(scaleFactor({ x: 100, y: 1 }, { x: 200, y: 2 })).toBe(2);
    expect(scaleFactor({ x: 0, y: 50 }, { x: 0, y: 25 })).toBe(0.5);
    expect(scaleFactor({ x: 10, y: 10 }, { x: 0, y: 0 })).toBe(0.01);
  });

  it("eine Ebene: Kontur, Radius und Kinder wachsen mit, die Lage kommt vom Griff", () => {
    const f = node("f", "frame", "p", { size: { x: 100, y: 50 }, transform: [1, 0, 0, 1, 10, 20], cornerRadius: 8, stroke: { paints: [], weight: 2, align: "inside", join: "miter", cap: "none" } });
    const k = node("k", "rectangle", "f", { size: { x: 20, y: 10 }, transform: [1, 0, 0, 1, 30, 10] });
    const r = scaleOne(docOf(f, k), "f", { transform: [1, 0, 0, 1, 5, 20], size: { x: 200, y: 100 } });
    expect(r.factor).toBe(2);
    expect(r.updated.f).toMatchObject({ size: { x: 200, y: 100 }, cornerRadius: 16, transform: [1, 0, 0, 1, 5, 20] });
    expect(r.updated.f!.stroke!.weight).toBe(4);
    expect(r.updated.k).toMatchObject({ size: { x: 40, y: 20 }, transform: [1, 0, 0, 1, 60, 20] });
  });

  it("Text: Schriftgröße wird mitskaliert (setzt der Viewer am Ende neu)", () => {
    const t = node("t", "text", "p", { size: { x: 50, y: 20 }, text: { characters: "Hallo", style: { fontSize: 16, lineHeight: { unit: "auto", value: 0 }, letterSpacing: { unit: "percent", value: 0 } } } as unknown as Node["text"] });
    const r = scaleOne(docOf(t), "t", { transform: [1, 0, 0, 1, 0, 0], size: { x: 75, y: 30 } });
    expect(r.texts).toEqual([expect.objectContaining({ id: "t", style: expect.objectContaining({ fontSize: 24 }) })]);
  });

  it("Mehrfachauswahl skaliert um die feste Ecke des Rahmens", () => {
    const a = node("a", "rectangle", "p", { size: { x: 10, y: 10 }, transform: [1, 0, 0, 1, 0, 0] });
    const b = node("b", "rectangle", "p", { size: { x: 10, y: 10 }, transform: [1, 0, 0, 1, 30, 10] });
    const W = (n: Node): Matrix => n.transform;
    // Rahmen 0,0 40×20 → Griff unten rechts auf 80×40 (oben links bleibt)
    const r = scaleGroup(docOf(a, b), [{ id: "a", world: W(a) }, { id: "b", world: W(b) }], { x: 0, y: 0, w: 40, h: 20 }, { x: 0, y: 0, w: 80, h: 40 });
    expect(r.updated.a).toMatchObject({ size: { x: 20, y: 20 }, transform: [1, 0, 0, 1, 0, 0] });
    expect(r.updated.b).toMatchObject({ size: { x: 20, y: 20 }, transform: [1, 0, 0, 1, 60, 20] });
  });
});

describe("Section aufziehen", () => {
  it("nimmt Geschwister auf, die ganz darin liegen, und rechnet ihre Lage um", () => {
    const sec = newShape("section", "p", "z", [1, 0, 0, 1, 0, 0], { x: 100, y: 100, w: 300, h: 200 }, 1);
    const a = node("a", "frame", "p", { position: "a", size: { x: 50, y: 50 }, transform: [1, 0, 0, 1, 120, 150] });
    const b = node("b", "frame", "p", { position: "b", size: { x: 50, y: 50 }, transform: [1, 0, 0, 1, 380, 150] });
    const doc = docOf(a, b, sec);
    const bounds = (n: Node) => ({ x: n.transform[4], y: n.transform[5], w: n.size.x, h: n.size.y });
    const r = adoptIntoSection(doc, sec, [1, 0, 0, 1, 0, 0], { x: 100, y: 100, w: 300, h: 200 }, (id) => ({ world: doc.nodes[id]!.transform, bounds: bounds(doc.nodes[id]!) }));
    expect(Object.keys(r)).toEqual(["a"]);
    expect(r.a).toMatchObject({ parentId: sec.id, transform: [1, 0, 0, 1, 20, 50] });
  });

  it("neue Section ist hellgrau, ein Slice ohne Füllung mit Exporteinstellung", () => {
    const sec = newShape("section", "p", "a", [1, 0, 0, 1, 0, 0], { x: 0, y: 0, w: 10, h: 10 }, 2);
    expect(sec).toMatchObject({ type: "section", name: "Section 2", clipsContent: false });
    expect(sec.fills[0]).toMatchObject({ color: { r: 0.96 } });
    const sl = newShape("slice", "p", "a", [1, 0, 0, 1, 0, 0], { x: 0, y: 0, w: 10, h: 10 }, 1);
    expect(sl).toMatchObject({ type: "slice", name: "Slice 1", fills: [] });
    expect(sl.exportSettings?.[0]?.format).toBe("png");
  });
});

describe("Kürzel der Werkzeugleiste", () => {
  it("H Hand, K Skalieren, S Slice, ⇧S Section; Proportional skalieren … ohne Standardkürzel", () => {
    expect(matches(key("h"), "tool.hand")).toBe(true);
    expect(matches(key("k"), "tool.scale")).toBe(true);
    expect(matches(key("s"), "tool.slice")).toBe(true);
    expect(matches(key("S", { shiftKey: true }), "tool.section")).toBe(true);
    expect(COMMANDS.find((c) => c.id === "arrange.scale")?.keys).toEqual([]);
  });
});
