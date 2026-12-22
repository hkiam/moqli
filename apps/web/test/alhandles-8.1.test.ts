import { describe, expect, it } from "vitest";
import type { AutoLayout, Node } from "@moqli/model";
import { autoLayoutHandles, dragDelta, dragHandle, flowStep, handleAt, handleLabel, insertionLine, type AlHandle } from "../src/alhandles.ts";

const al = (p: Partial<AutoLayout> = {}): AutoLayout => ({
  direction: "horizontal", spacing: 10, padding: { top: 8, right: 12, bottom: 8, left: 12 },
  primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "hug", wrap: false, ...p,
});
const node = (id: string, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId: "f", position: id, visible: true, locked: false,
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, ...extra,
} as Node);
const frame = (a: AutoLayout, w = 124, h = 36): Node => ({ ...node("f", 0, 0, w, h), type: "frame", parentId: "p", autoLayout: a } as Node);

describe("Auto-Layout-Griffe (Welle 8.1)", () => {
  // drei 20×20-Kinder, Abstand 10, Innenabstand 12/8 → Breite 12+20+10+20+10+20+12 = 104
  const kids = [node("a", 12, 8, 20, 20), node("b", 42, 8, 20, 20), node("c", 72, 8, 20, 20)];

  it("liefert vier Innenabstände und die Abstände zwischen den Kindern", () => {
    const hs = autoLayoutHandles(frame(al(), 104, 36), kids);
    expect(hs.filter((h) => h.kind === "padding").map((h) => [h.kind === "padding" && h.side, h.value])).toEqual([["top", 8], ["bottom", 8], ["left", 12], ["right", 12]]);
    const gaps = hs.filter((h) => h.kind === "gap");
    expect(gaps).toHaveLength(2);
    expect(gaps[0]!.rect).toEqual({ x: 32, y: 8, w: 10, h: 20 });
    expect(gaps[1]!.rect).toEqual({ x: 62, y: 8, w: 10, h: 20 });
  });

  it("„Auto“-Abstand misst den tatsächlichen Abstand und zeigt „Auto“", () => {
    const a = al({ primaryAlign: "space-between" });
    const hs = autoLayoutHandles(frame(a, 200, 36), [node("a", 12, 8, 20, 20), node("b", 168, 8, 20, 20)]);
    const g = hs.find((h) => h.kind === "gap")!;
    expect(g.value).toBe(136);
    expect(handleLabel(g, a)).toBe("Auto");
    // beim Ziehen wird er fest, Ausrichtung zurück auf „Anfang“
    expect(dragHandle(g, a, { x: -6, y: 0 }, { alt: false, shift: false })).toEqual({ spacing: 130, primaryAlign: "start" });
  });

  it("bei Umbruch keine Abstandsfläche zwischen den Zeilen", () => {
    const hs = autoLayoutHandles(frame(al({ wrap: true }), 70, 70), [node("a", 12, 8, 20, 20), node("b", 42, 8, 20, 20), node("c", 12, 38, 20, 20)]);
    expect(hs.filter((h) => h.kind === "gap")).toHaveLength(1);
  });

  it("Innenabstand wächst nach innen, ⌥ setzt die Gegenseite mit, ⇧ rastet auf 10er", () => {
    const a = al();
    const top = autoLayoutHandles(frame(a, 104, 36), kids).find((h) => h.kind === "padding" && h.side === "top")!;
    expect(dragHandle(top, a, { x: 0, y: 5 }, { alt: false, shift: false }).padding).toEqual({ top: 13, right: 12, bottom: 8, left: 12 });
    expect(dragHandle(top, a, { x: 0, y: 5 }, { alt: true, shift: false }).padding).toEqual({ top: 13, right: 12, bottom: 13, left: 12 });
    expect(dragHandle(top, a, { x: 0, y: 5 }, { alt: false, shift: true }).padding!.top).toBe(10);
    expect(dragHandle(top, a, { x: 0, y: -50 }, { alt: false, shift: false }).padding!.top).toBe(0);
    const right = autoLayoutHandles(frame(a, 104, 36), kids).find((h) => h.kind === "padding" && h.side === "right")!;
    // rechts: nach links ziehen = mehr Innenabstand
    expect(dragHandle(right, a, { x: -4, y: 0 }, { alt: true, shift: false }).padding).toEqual({ top: 8, right: 16, bottom: 8, left: 16 });
  });

  it("Abstand folgt dem Zeiger entlang der Hauptachse", () => {
    const a = al({ direction: "vertical" });
    const g: AlHandle = { kind: "gap", index: 0, rect: { x: 12, y: 28, w: 20, h: 10 }, value: 10, auto: false };
    expect(dragHandle(g, a, { x: 30, y: 7.4 }, { alt: false, shift: false })).toEqual({ spacing: 17 });
  });

  it("findet Steg vor Fläche, Abstände vor Innenabständen", () => {
    const a = al();
    const hs = autoLayoutHandles(frame(a, 104, 36), kids);
    expect(handleAt(hs, a, { x: 37, y: 18 }, 3)).toMatchObject({ handle: { kind: "gap", index: 0 }, onBar: true });
    expect(handleAt(hs, a, { x: 37, y: 9 }, 3)).toMatchObject({ handle: { kind: "gap", index: 0 }, onBar: false });
    expect(handleAt(hs, a, { x: 80, y: 2 }, 3)).toMatchObject({ handle: { kind: "padding", side: "top" }, onBar: false });
    expect(handleAt(hs, a, { x: 22, y: 18 }, 3)).toBeUndefined();
    // zu kurze Flächen haben keinen greifbaren Steg
    expect(handleAt(hs, a, { x: 37, y: 18 }, 3, 30)).toMatchObject({ onBar: false });
  });
});

describe("Einfügestrich im Auto Layout (Welle 8.1)", () => {
  const f = frame(al(), 104, 36);
  const kids = [node("a", 12, 8, 20, 20), node("b", 42, 8, 20, 20), node("c", 72, 8, 20, 20)];
  it("liegt mittig zwischen den Nachbarn quer über den Inhaltsbereich", () => {
    expect(insertionLine(f, kids, "b")).toEqual({ a: { x: 37, y: 8 }, b: { x: 37, y: 28 } });
  });
  it("am Anfang vor dem ersten, am Ende hinter dem letzten Kind", () => {
    expect(insertionLine(f, kids, "a")!.a.x).toBe(7);
    expect(insertionLine(f, kids, undefined)!.a.x).toBe(97);
  });
  it("vertikal waagerecht", () => {
    const v = frame(al({ direction: "vertical" }), 44, 100);
    expect(insertionLine(v, [node("a", 12, 8, 20, 20), node("b", 12, 38, 20, 20)], "b")).toEqual({ a: { x: 12, y: 33 }, b: { x: 32, y: 33 } });
  });
});

describe("Pfeiltasten sortieren im Auto Layout um (Welle 8.1)", () => {
  const f = frame(al());
  const sibs = [node("a", 0, 0, 1, 1, { position: "a" }), node("b", 0, 0, 1, 1, { position: "b" }), node("x", 0, 0, 1, 1, { position: "c", layoutChild: { absolute: true } } as Partial<Node>), node("c", 0, 0, 1, 1, { position: "d" })];
  const order = (pos: Record<string, string>) => sibs.map((n) => ({ ...n, position: pos[n.id] ?? n.position })).filter((n) => !n.layoutChild?.absolute).sort((a, b) => (a.position < b.position ? -1 : 1)).map((n) => n.id).join("");

  it("eine Stelle weiter, absolute Ebenen werden übersprungen", () => {
    expect(order(flowStep(f, sibs, new Set(["b"]), 1))).toBe("acb");
    expect(order(flowStep(f, sibs, new Set(["c"]), -1))).toBe("acb");
    expect(order(flowStep(f, sibs, new Set(["b"]), -1))).toBe("bac");
  });
  it("am Rand passiert nichts", () => {
    expect(flowStep(f, sibs, new Set(["c"]), 1)).toEqual({});
    expect(flowStep(f, sibs, new Set(["a"]), -1)).toEqual({});
  });
  it("mehrere benachbarte wandern gemeinsam", () => {
    expect(order(flowStep(f, sibs, new Set(["a", "b"]), 1))).toBe("cab");
    expect(flowStep(f, sibs, new Set(["b", "c"]), 1)).toEqual({});
  });
});

describe("Ziehen folgt dem Zeiger 1:1 (Welle 8.1, Nachbesserung)", () => {
  const a = al({ spacing: 133 });
  const g: AlHandle = { kind: "gap", index: 0, rect: { x: 0, y: 0, w: 133, h: 20 }, value: 133, auto: false };
  it("Weg in Dokument-Einheiten, unabhängig vom Zoom (Seitenkoordinaten sind schon durch den Zoom geteilt)", () => {
    // 30 Bildschirm-px bei 90 % = 33,3 Einheiten auf der Seite
    const from = { x: 500, y: 100 }, to = { x: 500 - 30 / 0.9, y: 100 };
    expect(dragHandle(g, a, dragDelta([1, 0, 0, 1, -36, 239], from, to), { alt: false, shift: false })).toEqual({ spacing: 100 });
  });
  it("Rahmen wandert beim Ziehen (Hug, zentriert): nur die Start-Matrix zählt, keine Rückkopplung", () => {
    const W0 = [1, 0, 0, 1, 200, 50];
    // viele kleine Schritte; der Rahmen würde dazwischen verschoben, die Rechnung nutzt aber stets Start und Zeiger
    let last = {};
    for (let x = 499; x >= 470; x--) last = dragHandle(g, a, dragDelta(W0, { x: 500, y: 0 }, { x, y: 0 }), { alt: false, shift: false });
    expect(last).toEqual({ spacing: 103 });
  });
  it("gedrehter bzw. skalierter Rahmen: Weg in Rahmenrichtung", () => {
    // um 90° gedreht: Seiten-y entspricht Rahmen-x
    expect(dragDelta([0, 1, -1, 0, 0, 0], { x: 0, y: 0 }, { x: 0, y: 10 })).toEqual({ x: 10, y: 0 });
    // doppelt skaliert: 10 Seiten-Einheiten = 5 Rahmen-Einheiten
    expect(dragDelta([2, 0, 0, 2, 0, 0], { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual({ x: 5, y: 0 });
  });
});
