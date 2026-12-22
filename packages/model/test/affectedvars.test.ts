/**
 * Strang Y (docs/19, Entscheidung 27.11.2026): Bindungs-Folgen nur für betroffene Variablen – wie in Figma.
 *
 * - Vergleich: Für die Änderung einer Variable bleibt das Ergebnis an den daran gebundenen Knoten gleich wie beim
 *   bisherigen Abgleich aller Bindungen.
 * - Beabsichtigter Unterschied: abweichende Bindungen an andere Variablen (Altbestand) bleiben unangetastet; sie meldet
 *   die Prüfregel `stale-binding` (`staleBindingVariables`).
 */
import { describe, expect, it } from "vitest";
import {
  affectedVariables, bindingSyncChanges, booleanBindingChanges, changedVariableEntries, colorBindingChanges, MODEL_VERSION, numberBindingChanges,
  staleBindingVariables, syncBindingPatch, transitionBindingChanges, variableChangeFilter, type MoqliDocument, type Node, type TextLayouter, type Variable,
} from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 }, green = { r: 0, g: 1, b: 0, a: 1 };
const solid = (color: typeof red, variableId: string) => ({ type: "solid" as const, color, opacity: 1, visible: true, blendMode: "normal" as const, variable: { variableId } });
const text = (id: string, parentId: string, position: string, fontSize: number, extra: Partial<Node> = {}) => node(id, "text", parentId, position, {
  text: { characters: "Hallo", autoResize: "width-and-height", style: { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize, textAlign: "left", verticalAlign: "top", lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } } as Node["text"],
  ...extra,
});
const layoutText: TextLayouter = (n) => n.text ? { size: { x: n.text.characters.length * n.text.style.fontSize / 2, y: n.text.style.fontSize }, derived: { glyphs: [], baselines: [n.text.style.fontSize] } as never, paths: {} } : undefined;

/**
 * Datei, deren gebundene Werte alle zum aktuellen Stand passen – bis auf zwei Altlasten: `old` (an „Akzent“, gespeichert
 * blau statt grün) und `oldGap` (an „Rand“, gespeichert 4 statt 16).
 */
const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Bindungen", rootId: "d", paths: {}, assets: {}, styles: {},
  variableCollections: {
    c: { id: "c", name: "Tokens", modes: [{ id: "m", name: "Hell" }, { id: "n", name: "Dunkel" }], defaultModeId: "m" },
    b: { id: "b", name: "Basis", modes: [{ id: "bm", name: "Standard" }], defaultModeId: "bm" },
  },
  variables: {
    base: { id: "base", name: "Rot", collectionId: "b", type: "color", valuesByMode: { bm: red } },
    brand: { id: "brand", name: "Marke", collectionId: "c", type: "color", valuesByMode: { m: { alias: "base" }, n: blue } },
    accent: { id: "accent", name: "Akzent", collectionId: "c", type: "color", valuesByMode: { m: green, n: green } },
    gap: { id: "gap", name: "Abstand", collectionId: "c", type: "number", valuesByMode: { m: 8, n: 8 } },
    edge: { id: "edge", name: "Rand", collectionId: "c", type: "number", valuesByMode: { m: 16, n: 16 } },
    size: { id: "size", name: "Größe", collectionId: "c", type: "number", valuesByMode: { m: 12, n: 12 } },
    show: { id: "show", name: "Zeigen", collectionId: "c", type: "boolean", valuesByMode: { m: true, n: true } },
    // berechnet: doppelter Abstand
    gap2: { id: "gap2", name: "Abstand doppelt", collectionId: "c", type: "number", valuesByMode: { m: { expr: { op: "*", args: [{ var: "gap" }, { lit: 2 }] } }, n: 16 } as Variable["valuesByMode"] },
  },
  nodes: {
    d: node("d", "document", null, "!"),
    p: node("p", "page", "d", "a"),
    r1: node("r1", "rectangle", "p", "a", { fills: [solid(red, "brand")] }),
    old: node("old", "rectangle", "p", "b", { fills: [solid(blue, "accent")] }),
    list: node("list", "frame", "p", "c", { bindings: { spacing: "gap" }, autoLayout: { direction: "vertical", spacing: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false } }),
    oldGap: node("oldGap", "frame", "p", "d", { bindings: { paddingTop: "edge" }, autoLayout: { direction: "vertical", spacing: 0, padding: { top: 4, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false } }),
    twice: node("twice", "rectangle", "p", "e", { bindings: { radius: "gap2" }, cornerRadius: 16 }),
    label: text("label", "p", "f", 12, { bindings: { fontSize: "size" }, size: { x: 30, y: 12 } }),
    vis: node("vis", "rectangle", "p", "g", { visibleVariable: "show" }),
  },
});

const withVariables = (doc: MoqliDocument, variables: Record<string, Variable>): MoqliDocument => ({ ...doc, variables: { ...doc.variables, ...variables } });

describe("changedVariableEntries", () => {
  it("zählt nur Änderungen, die aufgelöste Werte ändern können", () => {
    const doc = sample();
    const v = doc.variables["gap"]!;
    const renamed = withVariables(doc, { gap: { ...v, name: "Lücke", scopes: ["GAP"], description: "neu" } });
    expect(changedVariableEntries(doc, renamed)).toEqual({ variables: [], collections: [] });
    const valued = withVariables(doc, { gap: { ...v, valuesByMode: { m: 12, n: 8 } } });
    expect(changedVariableEntries(doc, valued).variables).toEqual(["gap"]);
    // Collection: neuer Name bzw. Breakpoints nein, Standard-Mode ja
    const c = doc.variableCollections["c"]!;
    expect(changedVariableEntries(doc, { ...doc, variableCollections: { ...doc.variableCollections, c: { ...c, name: "X", breakpoints: { m: 0 } } } }).collections).toEqual([]);
    expect(changedVariableEntries(doc, { ...doc, variableCollections: { ...doc.variableCollections, c: { ...c, defaultModeId: "n" } } }).collections).toEqual(["c"]);
    // neue und gelöschte Variablen
    const { size: _s, ...rest } = doc.variables;
    expect(changedVariableEntries(doc, { ...doc, variables: rest }).variables).toEqual(["size"]);
  });
});

describe("affectedVariables", () => {
  it("folgt Aliasen und berechneten Werten, Collections betreffen ihre Variablen", () => {
    const doc = sample();
    expect([...affectedVariables(doc, { variables: ["base"] })].sort()).toEqual(["base", "brand"]);
    expect([...affectedVariables(doc, { variables: ["gap"] })].sort()).toEqual(["gap", "gap2"]);
    expect([...affectedVariables(doc, { collections: ["b"] })].sort()).toEqual(["base", "brand"]);
    expect(affectedVariables(doc, { collections: ["c"] }).size).toBe(7);
  });

  it("Erweiterung einer Collection betrifft die Variablen der Eltern", () => {
    const doc = sample();
    doc.variableCollections["x"] = { id: "x", name: "Marke B", modes: [{ id: "xm", name: "Hell", parentModeId: "m" }], extends: "c", overrides: { accent: { xm: red } } };
    expect(affectedVariables(doc, { collections: ["x"] }).has("accent")).toBe(true);
  });
});

describe("Bindungs-Folgen nur für betroffene Variablen", () => {
  it("Vergleich: an die geänderte Variable gebundene Knoten wie beim Abgleich aller Bindungen", () => {
    const before = sample();
    const after = withVariables(before, { base: { ...before.variables["base"]!, valuesByMode: { bm: blue } }, gap: { ...before.variables["gap"]!, valuesByMode: { m: 10, n: 8 } } });
    const vars = variableChangeFilter(before, after);
    const all = bindingSyncChanges(after, { layoutText });
    const only = bindingSyncChanges(after, { layoutText, vars });
    // betroffen: r1 (über den Alias brand → base), list (gap) und twice (gap2 = gap × 2)
    for (const id of ["r1", "list", "twice"]) expect(only.updated[id]).toEqual(all.updated[id]);
    expect((only.updated["r1"]!.fills![0] as { color: unknown }).color).toEqual(blue);
    expect(only.updated["list"]!.autoLayout!.spacing).toBe(10);
    expect(only.updated["twice"]!.cornerRadius).toBe(20);
  });

  it("beabsichtigter Unterschied: abweichende Bindungen an andere Variablen bleiben unangetastet", () => {
    const before = sample();
    const after = withVariables(before, { gap: { ...before.variables["gap"]!, valuesByMode: { m: 10, n: 8 } } });
    const vars = variableChangeFilter(before, after);
    // bisher (alle Bindungen): auch die Altlasten old und oldGap wurden still nachgezogen
    const all = bindingSyncChanges(after, { layoutText });
    expect(Object.keys(all.updated)).toEqual(expect.arrayContaining(["old", "oldGap"]));
    // jetzt: nur die betroffenen
    const only = bindingSyncChanges(after, { layoutText, vars });
    expect(only.updated["old"]).toBeUndefined();
    expect(only.updated["oldGap"]).toBeUndefined();
    expect(colorBindingChanges(after, vars)).toEqual({});
    expect(Object.keys(numberBindingChanges(after, undefined, vars)).sort()).toEqual(["list", "twice"]);
    expect(booleanBindingChanges({ ...after, variables: { ...after.variables, show: { ...after.variables["show"]!, valuesByMode: { m: false, n: false } } } }, undefined, vars)).toEqual({});
  });

  it("Wechsel des Standard-Modes zieht alle Bindungen der Collection nach", () => {
    const before = sample();
    const after: MoqliDocument = { ...before, variableCollections: { ...before.variableCollections, c: { ...before.variableCollections["c"]!, defaultModeId: "n" } } };
    const r = bindingSyncChanges(after, { layoutText, vars: variableChangeFilter(before, after) });
    expect((r.updated["r1"]!.fills![0] as { color: unknown }).color).toEqual(blue);
    // Akzent gehört zur Collection: die Altlast zieht hier mit (wie in Figma beim Moduswechsel)
    expect((r.updated["old"]!.fills![0] as { color: unknown }).color).toEqual(green);
  });

  it("Texte mit gebundener Größe nur bei Änderung ihrer Variable neu setzen", () => {
    const before = sample();
    const after = withVariables(before, { size: { ...before.variables["size"]!, valuesByMode: { m: 20, n: 12 } } });
    const r = bindingSyncChanges(after, { layoutText, vars: variableChangeFilter(before, after) });
    expect(r.updated["label"]!.text!.style.fontSize).toBe(20);
    expect(r.texts).toBe(1);
    const none = bindingSyncChanges(after, { layoutText, vars: variableChangeFilter(before, withVariables(before, {})) });
    expect(none.updated).toEqual({});
  });

  it("Übergänge im Prototyp nur bei Änderung ihrer Variable", () => {
    const doc = sample();
    doc.variables["dur"] = { id: "dur", name: "Dauer", collectionId: "c", type: "number", valuesByMode: { m: 300, n: 300 } };
    doc.nodes["r1"] = { ...doc.nodes["r1"]!, prototype: { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "list", transition: { type: "dissolve", duration: 0.1, easing: [0, 0, 1, 1], bindings: { duration: "dur" } } }] }] } as unknown as Node["prototype"] };
    expect(transitionBindingChanges(doc, (id) => id === "gap")).toEqual({});
    expect(Object.keys(transitionBindingChanges(doc, (id) => id === "dur"))).toEqual(["r1"]);
  });
});

describe("staleBindingVariables (Prüfregel stale-binding)", () => {
  it("meldet nur Bindungen, deren gespeicherter Wert nicht zur Variable passt", () => {
    const doc = sample();
    expect(staleBindingVariables(doc, doc.nodes["old"]!)).toEqual(["accent"]);
    expect(staleBindingVariables(doc, doc.nodes["oldGap"]!)).toEqual(["edge"]);
    for (const id of ["r1", "list", "twice", "label", "vis"]) expect(staleBindingVariables(doc, doc.nodes[id]!)).toEqual([]);
    expect((syncBindingPatch(doc, doc.nodes["old"]!)!.fills![0] as { color: unknown }).color).toEqual(green);
    expect(syncBindingPatch(doc, doc.nodes["r1"]!)).toBeUndefined();
  });

  it("Rundung der Deckkraft gilt nicht als Abweichung", () => {
    const doc = sample();
    doc.variables["op"] = { id: "op", name: "Deckkraft", collectionId: "c", type: "number", valuesByMode: { m: 33.333333, n: 33.333333 } };
    const n = node("o", "rectangle", "p", "h", { bindings: { opacity: "op" }, opacity: 33.333333 / 100 });
    expect(staleBindingVariables(doc, n)).toEqual([]);
  });
});
