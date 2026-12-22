import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { lerpEffects, lerpStroke, matchLayers, snapshot, tween } from "../src/animate.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const solid = (r: number) => [{ type: "solid" as const, color: { r, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const }];
const stroke = (r: number, weight: number) => ({ paints: solid(r), weight, align: "inside" as const, join: "miter" as const, cap: "none" as const });
const shadow = (radius: number, y: number, a = 0.5) => ({ type: "drop-shadow" as const, color: { r: 0, g: 0, b: 0, a }, offset: { x: 0, y }, radius, spread: 0, visible: true, blendMode: "normal" as const });
const text = (characters: string, fontSize: number) => ({ characters, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } }, autoResize: "width-and-height" as const });
const base = (nodes: Node[]): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: Object.fromEntries([node("d", null, "!", { type: "document" }), node("p", "d", "a", { type: "page" }), ...nodes].map((n) => [n.id, n])),
});

describe("Smart Animate (Welle 12.4)", () => {
  it("ordnet toleranter zu: Name unter zugeordnetem Eltern, Komponenten-Herkunft, Typ und Größe", () => {
    const doc = base([
      node("a", "p", "a", { name: "A" }),
      // Eltern umbenannt → Namenspfad bricht, Typ+Größe findet ihn, darin trägt der Name
      node("ag", "a", "a", { name: "Karte alt", size: { x: 80, y: 40 } }),
      node("at", "ag", "a", { name: "Titel", type: "text" }),
      node("ax", "a", "b", { name: "Zufall", type: "ellipse", size: { x: 5, y: 5 } }),
      node("b", "p", "b", { name: "B" }),
      node("bg", "b", "a", { name: "Karte neu", size: { x: 80, y: 40 } }),
      node("bt", "bg", "a", { name: "Titel", type: "text" }),
      node("bx", "b", "b", { name: "Anders", type: "rectangle", size: { x: 5, y: 5 } }),
    ]);
    const m = matchLayers(snapshot(doc, "a"), snapshot(doc, "b"));
    expect(m.get("bg")).toBe("ag");
    expect(m.get("bt")).toBe("at");
    // anderer Typ: keine Zuordnung
    expect(m.has("bx")).toBe(false);
  });

  it("ordnet Instanzen derselben Komponentenset-Herkunft einander zu", () => {
    const doc = base([
      node("set", "p", "z", { type: "component-set", name: "Knopf" }),
      node("v1", "set", "a", { type: "component", name: "Zustand=Aus", size: { x: 40, y: 20 } }),
      node("v2", "set", "b", { type: "component", name: "Zustand=An", size: { x: 60, y: 20 } }),
      node("a", "p", "a", { name: "A" }),
      node("ai", "a", "a", { type: "instance", name: "Aus", size: { x: 40, y: 20 }, component: { componentId: "v1", overrides: [] } }),
      node("b", "p", "b", { name: "B" }),
      node("bi", "b", "a", { type: "instance", name: "An", size: { x: 60, y: 20 }, component: { componentId: "v2", overrides: [] } }),
    ]);
    const f = snapshot(doc, "a"), t = snapshot(doc, "b");
    expect(f.origins?.get("ai")).toBe("set");
    expect(matchLayers(f, t).get("bi")).toBe("ai");
  });

  it("vergibt jede Ausgangs-Ebene nur einmal und bevorzugt den Namenspfad", () => {
    const doc = base([
      node("a", "p", "a", { name: "A" }), node("a1", "a", "a", { name: "X" }),
      node("b", "p", "b", { name: "B" }), node("b1", "b", "a", { name: "X" }), node("b2", "b", "b", { name: "Y" }),
    ]);
    const m = matchLayers(snapshot(doc, "a"), snapshot(doc, "b"));
    expect(m.get("b1")).toBe("a1");
    expect(m.has("b2")).toBe(false);
  });

  it("ordnet über Typ und Größe nur eindeutige Paare zu", () => {
    const doc = base([
      node("a", "p", "a", { name: "A" }), node("a1", "a", "a", { name: "P" }), node("a2", "a", "b", { name: "Q" }),
      node("b", "p", "b", { name: "B" }), node("b1", "b", "a", { name: "R" }), node("b2", "b", "b", { name: "S" }),
    ]);
    expect(matchLayers(snapshot(doc, "a"), snapshot(doc, "b")).size).toBe(1);
  });

  it("überblendet Konturen in Farbe und Stärke, auch beim Hinzukommen und Wegfallen", () => {
    const half = lerpStroke(stroke(0, 2), stroke(1, 6), 0.5)!;
    expect(half.weight).toBe(4);
    expect(half.paints[0]!.type === "solid" && half.paints[0]!.color.r).toBe(0.5);
    expect(lerpStroke(undefined, stroke(1, 4), 0.25)!.weight).toBe(1);
    expect(lerpStroke(stroke(1, 4), undefined, 0.75)!.weight).toBe(1);
    expect(lerpStroke(stroke(1, 4), undefined, 1)).toBeUndefined();
    const sides = lerpStroke({ ...stroke(0, 2), sides: { top: 0, right: 2, bottom: 4, left: 2 } }, stroke(0, 2), 0.5)!;
    expect(sides.sides).toEqual({ top: 1, right: 2, bottom: 3, left: 2 });
  });

  it("überblendet Schatten und Unschärfe", () => {
    const [s] = lerpEffects([shadow(4, 2)], [shadow(20, 10, 0.1)], 0.5);
    expect(s).toMatchObject({ radius: 12, offset: { x: 0, y: 6 } });
    expect(s!.type === "drop-shadow" && s!.color.a).toBeCloseTo(0.3);
    // neuer Schatten wächst aus dem Nichts
    const [n] = lerpEffects([], [shadow(10, 4)], 0.5);
    expect(n).toMatchObject({ radius: 5, offset: { y: 2 } });
    expect(n!.type === "drop-shadow" && n!.color.a).toBeCloseTo(0.25);
    // wegfallende Unschärfe vergeht, am Ende ist sie weg
    expect(lerpEffects([{ type: "layer-blur", radius: 8, visible: true }], [], 0.25)).toEqual([{ type: "layer-blur", radius: 6, visible: true }]);
    expect(lerpEffects([{ type: "layer-blur", radius: 8, visible: true }], [], 1)).toEqual([]);
    // verschiedene Arten: Umschalten zur Mitte
    expect(lerpEffects([{ type: "layer-blur", radius: 8, visible: true }], [shadow(1, 1)], 0.4)[0]!.type).toBe("layer-blur");
  });

  it("überblendet Kontur, Effekte und Textgröße im Zwischenstand; geänderten Text per Überblenden", () => {
    const glyphs = { glyphs: [{ pathId: "g", x: 10, y: 20, fontSize: 20 }], layoutSize: { x: 40, y: 24 } };
    const doc = base([
      node("a", "p", "a", { name: "A" }),
      node("ak", "a", "a", { name: "Karte", stroke: stroke(0, 1), effects: [shadow(0, 0)] }),
      node("at", "a", "b", { name: "Titel", type: "text", fills: solid(0), text: text("Hallo", 10) }),
      node("al", "a", "c", { name: "Label", type: "text", text: text("Aus", 12), transform: [1, 0, 0, 1, 0, 0] }),
      node("b", "p", "b", { name: "B" }),
      node("bk", "b", "a", { name: "Karte", stroke: stroke(1, 3), effects: [shadow(10, 4)] }),
      node("bt", "b", "b", { name: "Titel", type: "text", fills: solid(1), text: text("Hallo", 20), derived: { text: glyphs } }),
      node("bl", "b", "c", { name: "Label", type: "text", text: text("An", 12), transform: [1, 0, 0, 1, 20, 0] }),
    ]);
    const f = snapshot(doc, "a"), t = snapshot(doc, "b");
    const half = tween(f, t, matchLayers(f, t), 0.5);
    const k = half.doc.nodes.bk!;
    expect(k.stroke!.weight).toBe(2);
    expect(k.effects[0]).toMatchObject({ radius: 5, offset: { y: 2 } });
    const tt = half.doc.nodes.bt!;
    expect(tt.fills[0]!.type === "solid" && tt.fills[0]!.color.r).toBe(0.5);
    expect(tt.text!.style.fontSize).toBe(15);
    expect(tt.derived!.text!.glyphs[0]).toMatchObject({ x: 7.5, y: 15, fontSize: 15 });
    // Label: neuer Inhalt blendet ein, alter blendet an derselben (wandernden) Stelle aus
    expect(half.doc.nodes.bl!.opacity).toBeCloseTo(0.5);
    const old = half.leaving.find((l) => l.node.id === "al")!;
    expect(old.node.opacity).toBeCloseTo(0.5);
    expect(old.node.transform[4]).toBe(10);
  });
});
