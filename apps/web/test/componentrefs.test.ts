import { describe, expect, it } from "vitest";
import { recordLineage, type MoqliDocument, type Node } from "@moqli/model";
import { componentRefs, instancesOf, onlyUnseenChange } from "../src/componentrefs.ts";
import { dirtyTops } from "../src/editing.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const inst = (id: string, parentId: string, position: string, componentId: string, extra: Partial<Node> = {}) =>
  node(id, parentId, position, { type: "instance", component: { componentId, overrides: [] }, ...extra });
const red = [{ type: "solid" as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const }];

// Seite p: Komponente C (mit Kind c1), Frame a mit Instanz von C, Komponente O mit Instanz von C, Frame b mit Instanz
// von O, Frame e mit getauschter Instanz (Swap auf C), Set S mit Varianten V1/V2, Frame f mit Instanz von V2, Frame g ohne
const base: MoqliDocument = {
  modelVersion: 0, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: Object.fromEntries([
    node("d", null, "!", { type: "document" }), node("p", "d", "a", { type: "page" }), node("q", "d", "b", { type: "page" }),
    node("C", "p", "a", { type: "component" }), node("c1", "C", "a"),
    node("a", "p", "b"), inst("i1", "a", "a", "C"),
    node("O", "p", "c", { type: "component" }), inst("i2", "O", "a", "C"),
    node("b", "p", "d"), inst("i3", "b", "a", "O"),
    node("e", "p", "e"), inst("i4", "e", "a", "X", { component: { componentId: "X", overrides: [{ path: ["k"], props: { swapComponentId: "C" } }] } }),
    node("S", "p", "f", { type: "component-set", componentProps: [] }), node("V1", "S", "a", { type: "component" }), node("V2", "S", "b", { type: "component" }),
    node("f", "p", "g"), inst("i5", "f", "a", "V2"),
    node("g", "p", "h"),
    // auf einer anderen Seite: Instanz von C (betrifft Seite p nicht)
    node("h", "q", "a"), inst("i6", "h", "a", "C"),
  ].map((n) => [n.id, n])),
};
const change = (doc: MoqliDocument, patch: Record<string, Partial<Node>>): MoqliDocument => {
  const next = { ...doc, nodes: { ...doc.nodes } };
  for (const [id, p] of Object.entries(patch)) next.nodes[id] = { ...doc.nodes[id]!, ...p };
  recordLineage(next, doc, new Set(Object.keys(patch)));
  return next;
};

describe("Komponenten-Verweise und betroffene Frames (Einzeländerungen auf großen Seiten)", () => {
  it("Änderung in einer Komponente betrifft nur Frames mit ihren Instanzen, auch verschachtelt und getauscht", () => {
    const next = change(base, { c1: { fills: red } });
    expect(dirtyTops(base, next, ["c1"], "p")).toEqual(new Set(["C", "a", "O", "b", "e"]));
    // die andere Seite hat ihre eigene Szene
    expect(dirtyTops(base, next, ["c1"], "q")).toEqual(new Set(["h"]));
  });

  it("Umbenennen einer Komponente (oder einer Ebene darin) betrifft ihre Instanzen nicht", () => {
    expect(dirtyTops(base, change(base, { C: { name: "Neu" } }), ["C"], "p")).toEqual(new Set(["C"]));
    expect(dirtyTops(base, change(base, { c1: { name: "Neu", locked: true } }), ["c1"], "p")).toEqual(new Set(["C"]));
    expect(onlyUnseenChange(base.nodes.c1, { ...base.nodes.c1!, name: "x" })).toBe(true);
    expect(onlyUnseenChange(base.nodes.c1, { ...base.nodes.c1!, fills: red })).toBe(false);
    expect(onlyUnseenChange(base.nodes.c1, { ...base.nodes.c1!, parentId: "a" })).toBe(false);
  });

  it("Variante betrifft nur ihre Instanzen; das Set selbst alle Varianten", () => {
    expect(dirtyTops(base, change(base, { V1: { fills: red } }), ["V1"], "p")).toEqual(new Set(["S"]));
    expect(dirtyTops(base, change(base, { V2: { fills: red } }), ["V2"], "p")).toEqual(new Set(["S", "f"]));
    const props = [{ id: "x", name: "X", type: "boolean" as const, default: true }];
    expect(dirtyTops(base, change(base, { S: { componentProps: props } }), ["S"], "p")).toEqual(new Set(["S", "f"]));
  });

  it("enthält die Quelle einer Musterfüllung eine Instanz der geänderten Komponente, betrifft es alles", () => {
    const pat = { type: "pattern" as const, sourceId: "a", tile: "rect" as const, scale: 1, spacing: { x: 0, y: 0 }, align: "start" as const, opacity: 1, visible: true, blendMode: "normal" as const };
    const withPattern = change(base, { g: { fills: [pat] } });
    expect(dirtyTops(withPattern, change(withPattern, { c1: { fills: red } }), ["c1"], "p")).toBe("all");
    expect(dirtyTops(withPattern, change(withPattern, { V2: { fills: red } }), ["V2"], "p")).toEqual(new Set(["S", "f"]));
  });

  it("Instanz umgehängt: alter und neuer Frame", () => {
    const next = change(base, { i1: { parentId: "g" } });
    expect(dirtyTops(base, next, ["i1"], "p")).toEqual(new Set(["a", "g"]));
  });

  it("Verweisindex bleibt über Änderungen ohne Verweise derselbe und folgt neuen Instanzen", () => {
    const refs = componentRefs(base);
    expect([...refs.get("C")!].sort()).toEqual(["i1", "i2", "i4", "i6"]);
    const filled = change(base, { c1: { fills: red }, a: { name: "A" } });
    expect(componentRefs(filled)).toBe(refs);
    const swapped = change(filled, { i1: { component: { componentId: "O", overrides: [] } } });
    const r2 = componentRefs(swapped);
    expect(r2).not.toBe(refs);
    expect([...r2.get("C")!].sort()).toEqual(["i2", "i4", "i6"]);
    expect([...r2.get("O")!].sort()).toEqual(["i1", "i3"]);
    expect(instancesOf(swapped, ["O"]).map((n) => n.id).sort()).toEqual(["i1", "i3"]);
  });

  it("Tippen in eine Text-Eigenschaft lässt den Verweisindex stehen, Instance Swap nicht (Review-Korrekturen)", () => {
    const defs = [{ id: "t", name: "Text", type: "text" as const, default: "Hallo" }, { id: "s", name: "Symbol", type: "instance-swap" as const, default: "C" }];
    const withProps = change(base, { O: { componentProps: defs }, i3: { component: { componentId: "O", overrides: [], props: { t: "Hallo", s: "C" } } } });
    const refs = componentRefs(withProps);
    expect(refs.get("Hallo")).toBeUndefined();
    expect(refs.get("C")!.has("i3")).toBe(true);
    const typed = change(withProps, { i3: { component: { componentId: "O", overrides: [], props: { t: "Hallo!", s: "C" } } } });
    expect(componentRefs(typed)).toBe(refs);
    const swapped = change(typed, { i3: { component: { componentId: "O", overrides: [], props: { t: "Hallo!", s: "V1" } } } });
    const r2 = componentRefs(swapped);
    expect(r2).not.toBe(refs);
    expect(r2.get("V1")!.has("i3")).toBe(true);
    expect(r2.get("C")!.has("i3")).toBe(false);
  });

  it("Set geändert: Varianten aus dem Kindindex, auch für den Vorstand (keine Suche über alle Knoten)", () => {
    const children = new Map<string, Node[]>([["S", [base.nodes.V1!, base.nodes.V2!]]]);
    let reads = 0;
    const counted = (d: MoqliDocument): MoqliDocument => ({ ...d, nodes: new Proxy(d.nodes, { ownKeys: (t) => { reads++; return Reflect.ownKeys(t); } }) });
    const props = [{ id: "x", name: "X", type: "boolean" as const, default: true }];
    const prev = counted(base), next = change(base, { S: { componentProps: props } });
    // erster Aufruf füllt die je Stand gemerkten Werte (Musterquellen, Verweisindex)
    dirtyTops(prev, next, ["S"], "p", children);
    reads = 0;
    expect(dirtyTops(prev, next, ["S"], "p", children)).toEqual(new Set(["S", "f"]));
    expect(reads).toBe(0);
  });
});
