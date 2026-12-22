/**
 * Welle 9.7: Variablentypen Timing (ms) und Easing (cubic-bezier) – Lesen und Schreiben der Werte, Auflösen über
 * Aliase, Bindung an Prototyp-Übergänge (Dauer, Kurve) samt Nachziehen bei Variablenänderungen.
 */
import { describe, expect, it } from "vitest";
import {
  bindTransition, boundVariableIds, easingCurve, easingLabel, formatEasing, isBezier, mapBoundVariables, parseEasing, parseTiming, resolveVariableEasing, resolveVariableTiming, transitionBindingChanges,
  type MoqliDocument, type Node, type PrototypeTransition, type Variable,
} from "../src/index.ts";

const col = { id: "c", name: "Bewegung", modes: [{ id: "m1", name: "Standard" }, { id: "m2", name: "Ruhig" }], defaultModeId: "m1" };
const variable = (id: string, type: Variable["type"], m1: unknown, m2: unknown = m1): Variable => ({ id, name: id, collectionId: "c", type, valuesByMode: { m1, m2 } });
const frame = (id: string, transition: PrototypeTransition): Node => ({
  id, type: "frame", name: id, parentId: "page", transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, visible: true, opacity: 1, fills: [], children: [],
  prototype: { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "x", transition }, { type: "conditional", branches: [{ actions: [{ type: "overlay", target: "y", transition }] }] }] }] },
} as unknown as Node);
const doc = (vars: Variable[], nodes: Node[] = []): MoqliDocument => ({
  modelVersion: 1, name: "t", rootId: "root", paths: {}, assets: {},
  nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
  variables: Object.fromEntries(vars.map((v) => [v.id, v])),
  variableCollections: { c: col },
} as unknown as MoqliDocument);

describe("Easing-Werte", () => {
  it("liest CSS-Namen, deutsche Namen, cubic-bezier, Zahlenlisten, Arrays und Objekte", () => {
    expect(parseEasing("ease-out")).toEqual([0, 0, 0.58, 1]);
    expect(parseEasing("Abbremsen")).toEqual([0, 0, 0.58, 1]);
    expect(parseEasing("cubic-bezier(0.2, 0, 0, 1)")).toEqual([0.2, 0, 0, 1]);
    expect(parseEasing("0.25 0.1 0.25 1")).toEqual([0.25, 0.1, 0.25, 1]);
    expect(parseEasing([0.4, 0, 0.2, 1])).toEqual([0.4, 0, 0.2, 1]);
    expect(parseEasing({ x1: 0.4, y1: 0, x2: 0.2, y2: 1 })).toEqual([0.4, 0, 0.2, 1]);
  });
  it("lehnt Kurven mit x außerhalb von 0…1 und Unsinn ab, y darf überschwingen", () => {
    expect(parseEasing("cubic-bezier(1.2, 0, 0, 1)")).toBeUndefined();
    expect(parseEasing("schnell")).toBeUndefined();
    expect(parseEasing([0.45, 1.45, 0.8, 1])).toEqual([0.45, 1.45, 0.8, 1]);
    expect(isBezier([0, 0, 1])).toBe(false);
  });
  it("schreibt Standardkurven als Namen, sonst cubic-bezier; deutsche Bezeichnung", () => {
    expect(formatEasing([0.42, 0, 0.58, 1])).toBe("ease-in-out");
    expect(formatEasing([0.2, 0, 0, 1])).toBe("cubic-bezier(0.2, 0, 0, 1)");
    expect(easingLabel([0, 0, 1, 1])).toBe("Linear");
    expect(easingCurve([0.25, 0.1, 0.25, 1])?.key).toBe("ease");
  });
});

describe("Timing-Werte", () => {
  it("liest ms, s, Zahlen und DTCG-Objekte", () => {
    expect(parseTiming("300")).toBe(300);
    expect(parseTiming("300ms")).toBe(300);
    expect(parseTiming("0,25 s")).toBe(250);
    expect(parseTiming({ value: 0.2, unit: "s" })).toBe(200);
    expect(parseTiming({ value: 150, unit: "ms" })).toBe(150);
    expect(parseTiming("-5")).toBeUndefined();
    expect(parseTiming("schnell")).toBeUndefined();
  });
});

describe("Auflösen", () => {
  const d = doc([variable("fast", "timing", 150, 400), variable("dur", "timing", { alias: "fast" }), variable("ease", "easing", [0.2, 0, 0, 1]), variable("ease2", "easing", { alias: "ease" })]);
  it("folgt Aliasen und wählt den Mode", () => {
    expect(resolveVariableTiming(d, "dur")).toBe(150);
    expect(resolveVariableTiming(d, "dur", { c: "m2" })).toBe(400);
    expect(resolveVariableEasing(d, "ease2")).toEqual([0.2, 0, 0, 1]);
  });
  it("liefert nichts für fehlende oder falsche Typen", () => {
    expect(resolveVariableEasing(d, "fast")).toBeUndefined();
    expect(resolveVariableTiming(d, "nope")).toBeUndefined();
  });
});

describe("Übergänge binden", () => {
  const vars = [variable("fast", "timing", 150), variable("ease", "easing", [0.2, 0, 0, 1])];
  it("übernimmt den Wert beim Binden (Sekunden) und ersetzt eine Feder durch die Kurve", () => {
    const d = doc(vars);
    let t: PrototypeTransition = { type: "dissolve", duration: 0.3, spring: { mass: 1, stiffness: 300, damping: 20 } };
    t = bindTransition(d, t, "duration", "fast");
    expect(t.duration).toBeCloseTo(0.15);
    expect(t.bindings).toEqual({ duration: "fast" });
    t = bindTransition(d, t, "easing", "ease");
    expect(t.easing).toEqual([0.2, 0, 0, 1]);
    expect(t.spring).toBeUndefined();
    t = bindTransition(d, t, "duration", undefined);
    expect(t.bindings).toEqual({ easing: "ease" });
    expect(t.duration).toBeCloseTo(0.15);
    t = bindTransition(d, t, "easing", undefined);
    expect(t.bindings).toBeUndefined();
  });
  it("zieht gebundene Werte nach – auch in Wenn/Sonst-Zweigen – und meldet Unverändertes nicht", () => {
    const t: PrototypeTransition = { type: "dissolve", duration: 0.15, easing: [0.2, 0, 0, 1], bindings: { duration: "fast", easing: "ease" } };
    expect(transitionBindingChanges(doc(vars, [frame("f", t)]))).toEqual({});
    const changed = doc([variable("fast", "timing", 500), variable("ease", "easing", [0, 0, 1, 1])], [frame("f", t)]);
    const patch = transitionBindingChanges(changed)["f"]!;
    const acts = patch.prototype!.interactions![0]!.actions;
    expect(acts[0]!.transition).toMatchObject({ duration: 0.5, easing: [0, 0, 1, 1] });
    expect(acts[1]!.branches![0]!.actions[0]!.transition).toMatchObject({ duration: 0.5, easing: [0, 0, 1, 1] });
  });
  it("zählt Übergangs-Bindungen als Verwendung und bildet sie beim Übernehmen ab", () => {
    const n = frame("f", { type: "dissolve", duration: 0.3, bindings: { duration: "fast", easing: "ease" } });
    expect(boundVariableIds(n)).toEqual(["fast", "ease", "fast", "ease"]);
    const p = mapBoundVariables(n, (id) => `lib:${id}`);
    expect(p.prototype!.interactions![0]!.actions[0]!.transition!.bindings).toEqual({ duration: "lib:fast", easing: "lib:ease" });
  });
});
