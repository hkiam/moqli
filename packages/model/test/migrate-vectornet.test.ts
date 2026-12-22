import { describe, expect, it } from "vitest";
import { fromYDoc, geometryFromFull, migrateDocument, migrateYDoc, MODEL_VERSION, networkFillGeometry, toYDoc, type MoqliDocument, type Node } from "../src/index.ts";

// Migration 3 → 4: Vektoren ohne vorberechnete Geometrie (Bibliothekssymbole aus .fig) aus dem Vektornetz zeichnen

const vec = (id: string, extra: Partial<Node> = {}): Node => ({
  id, type: "vector", name: "Shape", parentId: "0:1", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 18, y: 18 }, fills: [{ type: "solid", visible: true, opacity: 1, blendMode: "normal", color: { r: 0, g: 0, b: 0, a: 1 } }],
  effects: [], clipsContent: false, isMask: false,
  ext: { figma: { vectorData: { paths: [
    { windingRule: "NONZERO", d: "M0 0L18 0L18 18Z" },
    { windingRule: "EVENODD", d: "M2 2L4 2L4 4Z" },
    { windingRule: "NONE", d: "M0 9L18 9" },
  ] } } }, ...extra,
}) as unknown as Node;
const doc = (nodes: Node[]): MoqliDocument => ({
  modelVersion: 3, name: "", rootId: "0:0", paths: { b1: "M0 0L1 1Z" }, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([{ id: "0:0", type: "document", parentId: null } as unknown as Node, ...nodes].map((n) => [n.id, n])),
});

describe("Migration 3 → 4: Geometrie aus Vektornetzen", () => {
  it("leitet die Füllgeometrie aus geschlossenen Bereichen ab (offene Linien nicht)", () => {
    const g = networkFillGeometry(vec("v"))!;
    expect(g.fillGeometry).toEqual([{ pathId: "vn:v:0", windingRule: "nonzero" }, { pathId: "vn:v:1", windingRule: "evenodd" }]);
    expect(g.paths).toEqual({ "vn:v:0": "M0 0L18 0L18 18Z", "vn:v:1": "M2 2L4 2L4 4Z" });
  });

  it("lässt vorhandene Geometrie, ungefüllte Vektoren und Knoten ohne Netz unverändert", () => {
    expect(networkFillGeometry(vec("a", { derived: { fillGeometry: [{ pathId: "b1", windingRule: "nonzero" }] } }))).toBeUndefined();
    expect(networkFillGeometry(vec("b", { fills: [] }))).toBeUndefined();
    expect(networkFillGeometry(vec("c", { ext: undefined }))).toBeUndefined();
  });

  it("migrateDocument und migrateYDoc ergänzen Geometrie und Pfade", () => {
    const d = doc([vec("v"), vec("w", { fills: [] })]);
    const out = migrateDocument(d);
    expect(out.modelVersion).toBe(MODEL_VERSION);
    expect(out.nodes["v"]!.derived!.fillGeometry!.map((g) => g.pathId)).toEqual(["vn:v:0", "vn:v:1"]);
    expect(out.nodes["w"]!.derived).toBeUndefined();
    expect(out.paths).toMatchObject({ b1: "M0 0L1 1Z", "vn:v:0": "M0 0L18 0L18 18Z" });

    const yd = toYDoc(d);
    yd.getMap<unknown>("meta").set("modelVersion", 3);
    expect(migrateYDoc(yd)).toBe(true);
    const live = fromYDoc(yd);
    expect(live.nodes["v"]!.derived!.fillGeometry).toHaveLength(2);
    expect(live.paths["vn:v:1"]).toBe("M2 2L4 2L4 4Z");
  });

  it("geometryFromFull überträgt Geometrie in ein Dokument ohne Rohdaten (nur gleiche ID und Größe)", () => {
    const full = doc([vec("v"), vec("w"), vec("x", { fills: [] })]);
    const { ext: _a, ...v } = full.nodes["v"]!;
    const { ext: _b, ...w } = full.nodes["w"]!;
    const live = { ...doc([]), modelVersion: 4, nodes: { ...doc([]).nodes, v: v as Node, w: { ...(w as Node), size: { x: 30, y: 18 } } } };
    const patch = geometryFromFull(full, live)!;
    expect(Object.keys(patch.derived)).toEqual(["v"]);
    expect(patch.derived["v"]!.fillGeometry).toHaveLength(2);
    expect(patch.paths).toEqual({ "vn:v:0": "M0 0L18 0L18 18Z", "vn:v:1": "M2 2L4 2L4 4Z" });
    expect(geometryFromFull(full, { ...live, nodes: { ...live.nodes, v: { ...(v as Node), derived: { fillGeometry: [{ pathId: "b1", windingRule: "nonzero" }] } }, w: live.nodes["w"]! } })).toBeUndefined();
  });
});
