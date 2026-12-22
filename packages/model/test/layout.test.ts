import { describe, expect, it } from "vitest";
import { inferAutoLayout, reflow, type AutoLayout, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, parentId: string | null, position: string, size: [number, number], extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: size[0], y: size[1] }, fills: [], effects: [], ...extra,
} as Node);
const al = (p: Partial<AutoLayout> = {}): AutoLayout => ({ direction: "horizontal", spacing: 10, padding: { top: 5, right: 5, bottom: 5, left: 5 }, primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "hug", wrap: false, ...p });
const docOf = (list: Node[]): MoqliDocument => ({ modelVersion: 1, name: "", rootId: "r", nodes: Object.fromEntries([node("r", null, "a", [0, 0], { type: "document" }), ...list].map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {} });
const apply = (d: MoqliDocument, ch: Record<string, Partial<Node>>) => { for (const [id, p] of Object.entries(ch)) d.nodes[id] = { ...d.nodes[id]!, ...p }; return d; };

describe("Auto Layout", () => {
  it("legt Kinder hintereinander und passt die Größe an (Hug)", () => {
    const d = docOf([node("f", "r", "a", [1, 1], { autoLayout: al({ counterAlign: "center" }) }), node("a", "f", "a", [40, 20]), node("b", "f", "b", [60, 30])]);
    const ch = reflow(d, ["a"]);
    expect(ch["f"]?.size).toEqual({ x: 5 + 40 + 10 + 60 + 5, y: 40 });
    expect(ch["a"]?.transform?.slice(4)).toEqual([5, 10]);
    expect(ch["b"]?.transform?.slice(4)).toEqual([55, 5]);
    // stabil: zweiter Lauf ändert nichts
    expect(reflow(apply(d, ch), ["a", "b", "f"])).toEqual({});
  });

  it("füllt und streckt in festen Rahmen, verteilt mit space-between", () => {
    const d = docOf([
      node("f", "r", "a", [200, 50], { autoLayout: al({ primarySizing: "fixed", counterSizing: "fixed" }) }),
      node("a", "f", "a", [40, 20], { layoutChild: { grow: 1, alignSelf: "stretch", absolute: false } }),
      node("b", "f", "b", [60, 30]),
      node("abs", "f", "c", [5, 5], { layoutChild: { grow: 0, alignSelf: "auto", absolute: true }, transform: [1, 0, 0, 1, 99, 99] }),
    ]);
    const ch = reflow(d, ["b"]);
    expect(ch["a"]?.size).toEqual({ x: 200 - 10 - 10 - 60, y: 40 });
    expect(ch["b"]?.transform?.slice(4)).toEqual([5 + 120 + 10, 5]);
    expect(ch["abs"]).toBeUndefined();
    const s = docOf([node("f", "r", "a", [200, 50], { autoLayout: al({ primarySizing: "fixed", counterSizing: "fixed", primaryAlign: "space-between" }) }), node("a", "f", "a", [40, 20]), node("b", "f", "b", [60, 30])]);
    expect(reflow(s, ["a"])["b"]?.transform?.slice(4)).toEqual([135, 5]);
  });

  it("gestreckte Kinder mit veralteter Größe blähen die Hülle nicht auf (eingeblendeter Text im Eingabefeld)", () => {
    // wie im Designsystem „Text“: Cursor 20 hoch, eingeblendeter Text gestreckt mit gespeicherten 40 aus dem ausgeblendeten Zustand
    const stretch = { layoutChild: { grow: 0, alignSelf: "stretch" as const, absolute: false } };
    const d = docOf([
      node("f", "r", "a", [70, 32], { autoLayout: al({ spacing: 0, padding: { top: 6, right: 2, bottom: 6, left: 2 } }) }),
      node("cursor", "f", "a", [1, 20]),
      node("t", "f", "b", [66, 40], { ...stretch, type: "text", text: { characters: "Alles", autoResize: "none" } as Node["text"], derived: { text: { glyphs: [], layoutSize: { x: 34, y: 20 } } } }),
    ]);
    const ch = reflow(d, ["t"]);
    expect(ch["f"]?.size?.y ?? 32).toBe(32);
    expect(ch["t"]?.size).toEqual({ x: 66, y: 20 });
    // andere gestreckte Kinder zählen weiter mit ihrer bisherigen Größe (wie Figma)
    const g = docOf([node("f", "r", "a", [70, 32], { autoLayout: al({ spacing: 0 }) }), node("t", "f", "a", [66, 40], stretch)]);
    expect(reflow(g, ["t"])["f"]?.size?.y).toBe(50);
  });

  it("wächst über verschachtelte Rahmen nach außen und streckt nach innen", () => {
    const d = docOf([
      node("outer", "r", "a", [1, 1], { autoLayout: al({ direction: "vertical", spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 } }) }),
      node("row", "outer", "a", [1, 1], { autoLayout: al({ spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 } }) }),
      node("txt", "row", "a", [80, 20]),
      node("bar", "outer", "b", [10, 4], { layoutChild: { grow: 0, alignSelf: "stretch", absolute: false }, autoLayout: al({ counterSizing: "fixed", padding: { top: 0, right: 0, bottom: 0, left: 0 } }) }),
      node("dot", "bar", "a", [4, 4]),
    ]);
    const ch = reflow(d, ["txt"]);
    expect(ch["row"]?.size).toEqual({ x: 80, y: 20 });
    expect(ch["outer"]?.size).toEqual({ x: 80, y: 24 });
    // gestreckt: Breite vom Elternknoten, nicht „Hug“
    expect(ch["bar"]?.size).toEqual({ x: 80, y: 4 });
    expect(ch["bar"]?.transform?.slice(4)).toEqual([0, 20]);
    expect(reflow(apply(d, ch), Object.keys(ch))).toEqual({});
  });

  const lc = (p: Partial<NonNullable<Node["layoutChild"]>>) => ({ layoutChild: { grow: 0, alignSelf: "auto" as const, absolute: false, ...p } });

  it("Verteilen: gespeicherter Abstand gilt nicht, Füllen bekommt den ganzen Rest (Figma Fluent „Attachment“)", () => {
    const d = docOf([
      node("f", "r", "a", [300, 32], { autoLayout: al({ primarySizing: "fixed", counterSizing: "fixed", primaryAlign: "space-between", spacing: 71, padding: { top: 0, right: 0, bottom: 0, left: 0 } }) }),
      node("name", "f", "a", [100, 32], lc({ grow: 1 })),
      node("btn", "f", "b", [20, 32]),
    ]);
    const ch = reflow(d, ["name"]);
    expect(ch["name"]?.size).toEqual({ x: 280, y: 32 });
    expect(ch["btn"]?.transform?.slice(4)).toEqual([280, 0]);
    // Überlauf: Abstand 0 statt negativ
    const o = docOf([node("f", "r", "a", [50, 10], { autoLayout: al({ primarySizing: "fixed", counterSizing: "fixed", primaryAlign: "space-between", padding: { top: 0, right: 0, bottom: 0, left: 0 } }) }), node("a", "f", "a", [40, 10]), node("b", "f", "b", [40, 10])]);
    expect(reflow(o, ["a"])["b"]?.transform?.slice(4)).toEqual([40, 0]);
    // ein einzelnes Kind steht mittig
    const one = docOf([node("f", "r", "a", [28, 24], { autoLayout: al({ primarySizing: "fixed", primaryAlign: "space-between", padding: { top: 0, right: 0, bottom: 0, left: 0 } }) }), node("a", "f", "a", [24, 24])]);
    expect(reflow(one, ["a"])["a"]?.transform?.slice(4)).toEqual([2, 0]);
  });

  it("Überlauf behält die Ausrichtung, auch quer (Figma Fluent „Rail“)", () => {
    const d = docOf([
      node("f", "r", "a", [100, 20], { autoLayout: al({ primarySizing: "fixed", counterSizing: "fixed", primaryAlign: "center", counterAlign: "center", padding: { top: 11, right: 0, bottom: 11, left: 0 } }) }),
      node("a", "f", "a", [140, 2]),
    ]);
    d.nodes["f"]!.size = { x: 100, y: 2 };
    expect(reflow(d, ["a"])["a"]?.transform?.slice(4)).toEqual([-20, 0]);
  });

  it("Höchst- und Mindestmaße bremsen Strecken, Füllen und Hug; gebremste Kinder richten sich aus (Basis, Fluent)", () => {
    const d = docOf([
      node("f", "r", "a", [1201, 812], { autoLayout: al({ direction: "vertical", primarySizing: "fixed", counterSizing: "fixed", counterAlign: "center", padding: { top: 32, right: 32, bottom: 32, left: 32 } }) }),
      node("a", "f", "a", [500, 100], { ...lc({ alignSelf: "stretch" }), sizeLimits: { maxWidth: 736 } }),
      node("b", "f", "b", [500, 100], { ...lc({ alignSelf: "stretch" }), sizeLimits: { maxWidth: 2000 } }),
    ]);
    const ch = reflow(d, ["a"]);
    expect(ch["a"]?.size).toEqual({ x: 736, y: 100 });
    expect(ch["a"]?.transform?.slice(4)).toEqual([232.5, 32]);
    expect(ch["b"]?.size).toEqual({ x: 1137, y: 100 });
    expect(ch["b"]?.transform?.slice(4)).toEqual([32, 142]);
    const g = docOf([node("f", "r", "a", [400, 20], { autoLayout: al({ primarySizing: "fixed", counterSizing: "fixed", padding: { top: 0, right: 0, bottom: 0, left: 0 } }) }), node("a", "f", "a", [10, 20], { ...lc({ grow: 1 }), sizeLimits: { maxWidth: 120 } })]);
    expect(reflow(g, ["a"])["a"]?.size).toEqual({ x: 120, y: 20 });
    const h = docOf([node("f", "r", "a", [1, 1], { autoLayout: al(), sizeLimits: { minWidth: 200, maxHeight: 25 } }), node("a", "f", "a", [40, 20])]);
    expect(reflow(h, ["a"])["f"]?.size).toEqual({ x: 200, y: 25 });
  });

  it("ausgeblendete Rahmen und leerer Zeilenabstand (NaN) bleiben stabil", () => {
    const d = docOf([node("f", "r", "a", [300, 300], { visible: false, autoLayout: al() }), node("a", "f", "a", [40, 20])]);
    expect(reflow(d, ["a"])).toEqual({});
    const n = docOf([node("f", "r", "a", [320, 56], { autoLayout: al({ primarySizing: "fixed", counterSpacing: NaN, spacing: 0, padding: { top: 8, right: 0, bottom: 0, left: 0 } }) }), node("a", "f", "a", [320, 48], { transform: [1, 0, 0, 1, 0, 8] })]);
    expect(reflow(n, ["a"])).toEqual({});
  });
});

describe("Auto Layout ableiten", () => {
  const at = (id: string, pos: string, x: number, y: number, w: number, h: number) => node(id, "f", pos, [w, h], { transform: [1, 0, 0, 1, x, y] });
  const frame = node("f", "r", "a", [300, 200]);

  it("waagerecht: Reihenfolge nach Lage, Median-Abstand, Innenabstand, gemeinsame Mitte", () => {
    // Ebenenreihenfolge absichtlich anders als die Lage
    const kids = [at("c", "a", 200, 80, 40, 40), at("a", "b", 16, 90, 50, 20), at("b", "c", 80, 70, 100, 60)];
    const r = inferAutoLayout(frame, kids);
    expect(r.order).toEqual(["a", "b", "c"]);
    expect(r.autoLayout).toMatchObject({ direction: "horizontal", spacing: 17, padding: { left: 16, top: 70, right: 60, bottom: 70 }, counterAlign: "center" });
  });

  it("senkrecht mit linker Kante; ohne Kinder senkrecht mit Standardabständen 16", () => {
    const kids = [at("a", "a", 24, 24, 200, 30), at("b", "b", 24, 62, 120, 30), at("c", "c", 24, 100, 80, 30)];
    expect(inferAutoLayout(frame, kids).autoLayout).toMatchObject({ direction: "vertical", spacing: 8, counterAlign: "start", padding: { top: 24, left: 24, right: 76, bottom: 70 } });
    expect(inferAutoLayout(frame, []).autoLayout).toMatchObject({ direction: "vertical", spacing: 16, padding: { top: 16, left: 16, right: 16, bottom: 16 }, primarySizing: "fixed" });
  });

  it("ergibt nach dem Neuberechnen (fast) dieselbe Lage", () => {
    const kids = [at("a", "a", 24, 24, 200, 30), at("b", "b", 24, 62, 120, 30)];
    const r = inferAutoLayout(frame, kids);
    const d = docOf([{ ...frame, autoLayout: r.autoLayout }, ...kids]);
    const ch = reflow(d, ["f"]);
    expect(ch["a"]?.transform?.slice(4) ?? [24, 24]).toEqual([24, 24]);
    expect(ch["b"]?.transform?.slice(4) ?? [24, 62]).toEqual([24, 62]);
  });
});
