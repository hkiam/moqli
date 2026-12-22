import { describe, expect, it } from "vitest";
import { evalExpr, formatExpr, parseExpr, planActions, prototypeVariableDoc, springEasing, springFromRatio, springFromResponse, SPRING_PRESETS, EASING_PRESETS, ExprError, type MoqliDocument, type Node, type ProtoValue } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const style = { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 20, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "percent" as const } };
const blue = { r: 0, g: 0, b: 1, a: 1 }, black = { r: 0, g: 0, b: 0, a: 1 }, white = { r: 1, g: 1, b: 1, a: 1 };

const doc = (): MoqliDocument => ({
  modelVersion: 2, name: "", rootId: "0:0", paths: {}, assets: {},
  variableCollections: {
    c: { id: "c", name: "Zustand", modes: [{ id: "m", name: "Standard" }], defaultModeId: "m" },
    t: { id: "t", name: "Thema", modes: [{ id: "hell", name: "Hell" }, { id: "dunkel", name: "Dunkel" }], defaultModeId: "hell" },
  },
  variables: {
    n: { id: "n", name: "Zähler", collectionId: "c", type: "number", valuesByMode: { m: 2 } },
    b: { id: "b", name: "angemeldet", collectionId: "c", type: "boolean", valuesByMode: { m: false } },
    s: { id: "s", name: "Name", collectionId: "c", type: "string", valuesByMode: { m: "Anna" } },
    bg: { id: "bg", name: "Fläche", collectionId: "t", type: "color", valuesByMode: { hell: white, dunkel: black } },
    w: { id: "w", name: "Breite", collectionId: "c", type: "number", valuesByMode: { m: 100 } },
  },
  nodes: {
    "0:0": base("0:0", "document", null),
    "0:1": base("0:1", "page", "0:0"),
    "1:1": base("1:1", "frame", "0:1", { fills: [{ type: "solid", color: white, opacity: 1, visible: true, blendMode: "normal", variable: { variableId: "bg" } }] }),
    "1:2": base("1:2", "text", "1:1", { textVariable: "n", text: { characters: "2", autoResize: "width-and-height", style } }),
    "1:3": base("1:3", "rectangle", "1:1", { visibleVariable: "b", visible: false, bindings: { width: "w" } }),
  },
});

describe("Prototyp-Ausdrücke", () => {
  const d = doc();
  const vals: Record<string, ProtoValue> = { n: 2, b: false, s: "Anna" };
  const ev = (t: string) => evalExpr(parseExpr(t, d), (id) => vals[id]);

  it("rechnet, vergleicht, verknüpft und setzt Texte zusammen", () => {
    expect(ev("{Zähler} + 1")).toBe(3);
    expect(ev("({Zähler} + 1) * 2 - 1,5")).toBe(4.5);
    expect(ev("{Zähler} * 2 + 1")).toBe(5);
    expect(ev("10 / 0")).toBe(0);
    expect(ev("-{Zähler}")).toBe(-2);
    expect(ev("{Zähler} >= 2 && !{angemeldet}")).toBe(true);
    expect(ev("{Zähler} > 5 oder {angemeldet} = wahr")).toBe(false);
    expect(ev('"Hallo " + {Name} + "!"')).toBe("Hallo Anna!");
    expect(ev('{Zähler} == "2"')).toBe(true);
    expect(ev('{Name} == 0')).toBe(false);
    expect(ev("{Zustand/Zähler} != 3")).toBe(true);
  });

  it("meldet Fehler verständlich und schreibt Ausdrücke zurück", () => {
    expect(() => parseExpr("{Gibtsnicht} + 1", d)).toThrow(ExprError);
    expect(() => parseExpr("{Zähler} +", d)).toThrow(/unvollständig/);
    expect(() => parseExpr("hallo", d)).toThrow(/Unbekanntes Wort/);
    expect(() => parseExpr("{Zähler} {Zähler}", d)).toThrow(/Unerwartet: „\{Zähler\}“/);
    expect(formatExpr(parseExpr("({Zähler} + 1) * 2", d), d)).toBe("({Zähler} + 1) * 2");
    expect(formatExpr(parseExpr('{Zähler} > 1 && !{angemeldet} || {Name} == "x"', d), d)).toBe('{Zähler} > 1 && !{angemeldet} || {Name} == "x"');
  });
});

describe("Aktionen planen", () => {
  it("Bedingungen sehen frisch gesetzte Werte, Typen werden angeglichen", () => {
    const d = doc();
    const plan = planActions([
      { type: "set-variable", variableId: "n", value: parseExpr("{Zähler} + 1", d) },
      { type: "conditional", branches: [
        { condition: parseExpr("{Zähler} >= 3", d), actions: [{ type: "navigate", target: "9:9" }, { type: "set-variable", variableId: "b", value: { lit: "ja" } }] },
        { actions: [{ type: "back" }] },
      ] },
      { type: "set-variable", variableId: "s", value: parseExpr("{Zähler} * 10", d) },
    ], d, (id) => ({ n: 2, b: false, s: "Anna" } as Record<string, ProtoValue>)[id]);
    expect(plan.actions.map((a) => a.type)).toEqual(["set-variable", "navigate", "set-variable", "set-variable"]);
    expect(Object.fromEntries(plan.values)).toEqual({ n: 3, b: true, s: "30" });
  });
});

describe("Laufzeitwerte im Dokument", () => {
  it("zieht Farben, Zahlen, Sichtbarkeit und Texte nach", () => {
    const d = doc();
    const r = prototypeVariableDoc(d, new Map<string, ProtoValue>([["n", 7], ["b", true], ["w", 240]]), { t: "dunkel" });
    expect(r.texts).toEqual({ "1:2": "7" });
    expect(r.doc.nodes["1:3"]).toMatchObject({ visible: true, size: { x: 240 } });
    expect((r.doc.nodes["1:1"]!.fills[0] as { color: unknown }).color).toEqual(black);
    expect(prototypeVariableDoc(d, new Map(), {}).doc).toBe(d);
  });
});

describe("Federn", () => {
  it("bewegt sich von 0 nach 1, überschwingt bei wenig Dämpfung und hat eine Dauer", () => {
    const bouncy = springEasing(SPRING_PRESETS.bouncy), gentle = springEasing(SPRING_PRESETS.gentle);
    expect(bouncy.ease(0)).toBe(0);
    expect(bouncy.ease(1)).toBe(1);
    const samples = Array.from({ length: 50 }, (_, i) => bouncy.ease(i / 50));
    expect(Math.max(...samples)).toBeGreaterThan(1.05);
    expect(gentle.duration).toBeGreaterThan(0.3);
    expect(gentle.duration).toBeLessThan(2);
    const over = springEasing({ mass: 1, stiffness: 100, damping: 40 });
    expect(Math.max(...Array.from({ length: 50 }, (_, i) => over.ease(i / 50)))).toBeLessThanOrEqual(1.0001);
  });
});

describe("Plattform-Federn", () => {
  it("SwiftUI response/dampingFraction und Material stiffness/dampingRatio", () => {
    // response 0.5 s → ω = 4π → k = 16π² ≈ 157.9; dampingFraction 1 → c = 2ω = 8π
    expect(springFromResponse(0.5, 1)).toEqual({ mass: 1, stiffness: 157.9, damping: 25.13 });
    expect(springFromRatio(1400, 0.9)).toEqual({ mass: 1, stiffness: 1400, damping: 67.35 });
    // gedämpft ohne Überschwingen, federnd mit
    const smooth = springEasing(SPRING_PRESETS["ios-smooth"]), bouncy = springEasing(SPRING_PRESETS["ios-bouncy"]);
    const peak = (e: { ease: (t: number) => number }) => Math.max(...Array.from({ length: 101 }, (_, i) => e.ease(i / 100)));
    expect(peak(smooth)).toBeLessThanOrEqual(1.001);
    expect(peak(bouncy)).toBeGreaterThan(1.01);
    expect(EASING_PRESETS["material-standard"]).toEqual([0.2, 0, 0, 1]);
  });
});
