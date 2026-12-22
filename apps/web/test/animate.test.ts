import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { bezier, matchLayers, reverseTransition, snapshot, transitionKind, tween } from "../src/animate.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const solid = (r: number) => [{ type: "solid" as const, color: { r, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const }];

// Zwei Bildschirme: „Karte“ wandert und wächst, „Alt“ gibt es nur in a, „Neu“ nur in b
const doc: MoqliDocument = {
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    d: node("d", null, "!", { type: "document" }), p: node("p", "d", "a", { type: "page" }),
    a: node("a", "p", "a", { name: "Screen A", size: { x: 300, y: 200 } }),
    a1: node("a1", "a", "a", { name: "Karte", type: "rectangle", transform: [1, 0, 0, 1, 10, 10], size: { x: 50, y: 50 }, fills: solid(0), cornerRadius: 0 }),
    a2: node("a2", "a", "b", { name: "Alt", transform: [1, 0, 0, 1, 100, 100] }),
    b: node("b", "p", "b", { name: "Screen B", transform: [1, 0, 0, 1, 500, 0], size: { x: 300, y: 200 } }),
    b1: node("b1", "b", "a", { name: "Karte", type: "rectangle", transform: [1, 0, 0, 1, 110, 50], size: { x: 150, y: 50 }, fills: solid(1), cornerRadius: 20 }),
    b2: node("b2", "b", "b", { name: "Neu", type: "ellipse", opacity: 0.8 }),
  },
};

describe("Übergänge", () => {
  it("Verlaufskurven", () => {
    const lin = bezier([0, 0, 1, 1]);
    expect(lin(0.3)).toBeCloseTo(0.3, 3);
    const out = bezier([0, 0, 0.58, 1]);
    expect(out(0)).toBe(0);
    expect(out(1)).toBe(1);
    expect(out(0.5)).toBeGreaterThan(0.5);
    // monoton
    let last = 0;
    for (let x = 0.05; x < 1; x += 0.05) { const v = out(x); expect(v).toBeGreaterThanOrEqual(last); last = v; }
  });

  it("Zurück kehrt die Richtung um", () => {
    expect(reverseTransition({ type: "move-in", duration: 0.3, direction: "right" })).toMatchObject({ type: "move-out", direction: "right" });
    expect(reverseTransition({ type: "push", duration: 0.3, direction: "right" })).toMatchObject({ type: "push", direction: "left" });
    expect(reverseTransition({ type: "slide-out", duration: 0.3, direction: "top" })).toMatchObject({ type: "slide-in", direction: "top" });
    expect(reverseTransition({ type: "dissolve", duration: 0.3 })).toEqual({ type: "dissolve", duration: 0.3 });
  });

  it("erkennt die Art des Wechsels", () => {
    expect(transitionKind(["a"], ["b"])).toBe("screen");
    expect(transitionKind(["a", "o"], ["b"])).toBe("screen");
    expect(transitionKind(["a"], ["a", "o"])).toBe("open");
    expect(transitionKind(["a", "o"], ["a", "p"])).toBe("open");
    expect(transitionKind(["a", "o"], ["a"])).toBe("close");
    expect(transitionKind(["a", "o"], ["a", "o"])).toBe("state");
  });

  it("Smart Animate ordnet Ebenen nach Namen zu und überblendet", () => {
    const from = snapshot(doc, "a"), to = snapshot(doc, "b");
    const match = matchLayers(from, to);
    expect(match.get("b")).toBe("a");
    expect(match.get("b1")).toBe("a1");
    expect(match.has("b2")).toBe(false);

    const half = tween(from, to, match, 0.5);
    const k = half.doc.nodes.b1!;
    expect(k.transform[4]).toBe(60);
    expect(k.transform[5]).toBe(30);
    expect(k.size.x).toBe(100);
    expect(k.cornerRadius).toBe(10);
    expect(k.fills[0]!.type === "solid" && k.fills[0]!.color.r).toBe(0.5);
    // Bildschirm selbst wandert ebenfalls (Bezugspunkt fürs Zeichnen)
    expect(half.doc.nodes.b!.transform[4]).toBe(250);
    // Neu blendet ein, Alt aus
    expect(half.doc.nodes.b2!.opacity).toBeCloseTo(0.4);
    expect(half.leaving.map((l) => [l.node.id, l.node.opacity, l.world[4]])).toEqual([["a2", 0.5, 0]]);
    // Kinderliste enthält die überblendeten Knoten
    expect(half.children.get("b")![0]).toBe(k);

    const end = tween(from, to, match, 1);
    expect(end.doc.nodes.b1!.transform).toEqual(doc.nodes.b1!.transform);
    expect(end.leaving[0]!.node.opacity).toBe(0);
  });
});
