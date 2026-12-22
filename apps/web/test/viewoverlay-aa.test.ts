import { describe, expect, it } from "vitest";
import { applyModes, buildChildIndex, type MoqliDocument, type Node, type Paint } from "@moqli/model";
import { layeredPaths, modeView, plainDocument, viewChildren } from "../src/viewoverlay.ts";

const fill = (variableId?: string): Paint => ({ type: "solid", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const node = (id: string, parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 20, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

const doc = (): MoqliDocument => ({
  rootId: "r", paths: { a: "M0 0" }, styles: {}, assets: {},
  nodes: {
    r: node("r", null, { type: "document" as Node["type"] }),
    p: node("p", "r", { type: "page" }),
    a: node("a", "p", { fills: [fill("bg")] }),
    b: node("b", "p", { fills: [fill()] }),
    c: node("c", "a", { fills: [fill("bg")] }),
  },
  variableCollections: { T: { id: "T", name: "Theme", modes: [{ id: "light", name: "Hell" }, { id: "dark", name: "Dunkel" }], defaultModeId: "light" } },
  variables: { bg: { id: "bg", name: "bg", collectionId: "T", type: "color", valuesByMode: { light: { r: 1, g: 1, b: 1, a: 1 }, dark: { r: 0, g: 0, b: 0, a: 1 } } } },
}) as unknown as MoqliDocument;

describe("Mode- und Sprachansicht als Überlagerung (Strang AA)", () => {
  it("liest dieselben Farben wie die bisherige Kopie, ohne die Tabelle zu kopieren", () => {
    const d = doc();
    const view = modeView(d, { T: "dark" });
    const copy = applyModes(d, { T: "dark" });
    expect(JSON.parse(JSON.stringify(view.nodes))).toEqual(JSON.parse(JSON.stringify(copy.nodes)));
    expect(view.nodes["a"]!.fills[0]).toMatchObject({ color: { r: 0, g: 0, b: 0 } });
    // ungebundene Knoten bleiben dieselben Objekte, gebundene werden einmal umgefärbt
    expect(view.nodes["b"]).toBe(d.nodes["b"]);
    expect(view.nodes["a"]).toBe(view.nodes["a"]);
    expect(Object.keys(view.nodes)).toEqual(Object.keys(d.nodes));
    // Änderungen der geteilten Tabelle (Live-Spiegel) sind sofort sichtbar
    d.nodes["e"] = node("e", "p", { fills: [fill("bg")] });
    expect(view.nodes["e"]!.fills[0]).toMatchObject({ color: { r: 0, g: 0, b: 0 } });
    expect(() => { (view.nodes as Record<string, Node>)["x"] = node("x", "p"); }).toThrow();
    expect(modeView(d, {})).toBe(d);
  });

  it("Kindindex der Ansicht über dem Index des Grunddokuments", () => {
    const d = doc();
    const base = buildChildIndex(d);
    const view = modeView(d, { T: "dark" });
    const kids = viewChildren(view, d, base)!;
    expect(kids).toBeInstanceOf(Map);
    expect(kids.get("p")!.map((n) => n.id)).toEqual(["a", "b"]);
    expect(kids.get("p")![0]).toBe(view.nodes["a"]);
    expect(kids.get("a")![0]!.fills[0]).toMatchObject({ color: { r: 0, g: 0, b: 0 } });
    // Listen ohne gebundene Farben bleiben dieselben Arrays
    expect(kids.get("r")).toBe(base.get("r"));
    expect([...kids.keys()].sort()).toEqual([...base.keys()].sort());
    expect(kids.size).toBe(base.size);
    // andere Grundlage (z. B. Vorschlag darüber): kein Überlagerungsindex
    expect(viewChildren(view, { ...d }, base)).toBeUndefined();
    expect(viewChildren(d, d, base)).toBeUndefined();
  });

  it("Pfade der Sprachansicht über denen des Dokuments; für den Export klonbar", () => {
    const d = doc();
    const own = layeredPaths(d.paths);
    own["g1"] = "M1 1";
    expect(d.paths["g1"]).toBeUndefined();
    const view = { ...modeView(d, { T: "dark" }), paths: layeredPaths(d.paths, own) };
    expect(view.paths["a"]).toBe("M0 0");
    expect(view.paths["g1"]).toBe("M1 1");
    expect("g1" in view.paths && "a" in view.paths).toBe(true);
    expect(Object.keys(view.paths).sort()).toEqual(["a", "g1"]);
    expect(() => structuredClone(view)).toThrow();
    const plain = plainDocument(view);
    expect(structuredClone(plain).nodes["a"]!.fills[0]).toMatchObject({ color: { r: 0, g: 0, b: 0 } });
    expect(structuredClone(plain).paths).toEqual({ a: "M0 0", g1: "M1 1" });
    expect(plainDocument(d)).toBe(d);
  });
});
