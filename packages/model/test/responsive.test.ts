import { describe, expect, it } from "vitest";
import { breakpointDocument, booleanBindingChanges, breakpointModes, clearBreakpointValue, createBreakpointCollection, responsiveValues, setBreakpointValue, type MoqliDocument, type Node } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const style = { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 20, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "percent" as const } };
const al = { direction: "vertical" as const, spacing: 10, padding: { top: 40, right: 40, bottom: 40, left: 40 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "hug" as const, counterSizing: "fixed" as const, wrap: false };
const flow = { grow: 0, alignSelf: "stretch" as const, absolute: false };

/** Seite 1280 breit: Auto Layout mit Überschrift, Seitenleiste und Inhalt */
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: {
    "0:0": base("0:0", "document", null),
    "0:1": base("0:1", "page", "0:0"),
    "1:1": base("1:1", "frame", "0:1", "a", { name: "Seite", size: { x: 1280, y: 400 }, autoLayout: al }),
    "1:2": base("1:2", "text", "1:1", "a", { name: "Überschrift", size: { x: 1200, y: 24 }, layoutChild: flow, text: { characters: "Titel", autoResize: "height", style } }),
    "1:3": base("1:3", "rectangle", "1:1", "b", { name: "Seitenleiste", size: { x: 1200, y: 100 }, layoutChild: flow }),
    "1:4": base("1:4", "rectangle", "1:1", "c", { name: "Inhalt", size: { x: 1200, y: 50 }, layoutChild: flow }),
  },
});
const fakeText = (n: Node) => {
  const h = Math.round(n.text!.style.fontSize * 1.2);
  return { size: { x: n.size.x, y: h }, derived: { glyphs: [], layoutSize: { x: n.size.x, y: h } }, paths: {}, contentHeight: h };
};
let next = 0;
const newId = () => `v${++next}`;
const apply = (d: MoqliDocument, e: ReturnType<typeof setBreakpointValue>, nodeId: string): MoqliDocument => {
  if (typeof e === "string") throw new Error(e);
  return {
    ...d,
    variables: { ...d.variables, ...e.variables }, variableCollections: { ...d.variableCollections, ...e.collections },
    nodes: e.node ? { ...d.nodes, [nodeId]: { ...d.nodes[nodeId]!, ...e.node } } : d.nodes,
  };
};

describe("Responsives Design: Mode „Breite“", () => {
  it("legt Werte je Breakpoint an und wendet sie in der Breakpoint-Ansicht an", () => {
    let d = doc();
    const c = createBreakpointCollection([{ name: "Desktop", minWidth: 1024 }, { name: "Mobil", minWidth: 0 }, { name: "Tablet", minWidth: 600 }], newId, { designWidth: 1280 });
    expect(c.modes.map((m) => m.name)).toEqual(["Mobil", "Tablet", "Desktop"]);
    const [mobil, tablet, desktop] = c.modes.map((m) => m.id);
    expect(c.defaultModeId).toBe(desktop);
    d = { ...d, variableCollections: { [c.id]: c } };
    expect(breakpointModes(d, 375)[c.id]).toBe(mobil);
    expect(breakpointModes(d, 800)[c.id]).toBe(tablet);

    // Mobil: kleinere Schrift, weniger Innenabstand, Seitenleiste ausgeblendet
    d = apply(d, setBreakpointValue(d, "1:2", "fontSize", c.id, mobil!, 14, newId), "1:2");
    d = apply(d, setBreakpointValue(d, "1:1", "paddingLeft", c.id, mobil!, 16, newId), "1:1");
    d = apply(d, setBreakpointValue(d, "1:1", "paddingRight", c.id, mobil!, 16, newId), "1:1");
    d = apply(d, setBreakpointValue(d, "1:3", "visible", c.id, mobil!, false, newId), "1:3");
    // Tablet: Abstand größer
    d = apply(d, setBreakpointValue(d, "1:1", "spacing", c.id, tablet!, 24, newId), "1:1");
    // Standard (Desktop) bleibt am Knoten
    expect(d.nodes["1:2"]!.text!.style.fontSize).toBe(20);
    expect(d.nodes["1:3"]!.visible).toBe(true);
    expect(Object.values(d.variables).map((v) => v.name).sort()).toEqual(["seite/abstand", "seite/innen-links", "seite/innen-rechts", "seitenleiste/sichtbar", "uberschrift/schriftgroesse"]);
    // zweiter Wert für dieselbe Ebene benutzt dieselbe Variable
    const before = Object.keys(d.variables).length;
    d = apply(d, setBreakpointValue(d, "1:2", "fontSize", c.id, tablet!, 17, newId), "1:2");
    expect(Object.keys(d.variables).length).toBe(before);
    expect(responsiveValues(d, d.nodes["1:2"]!, c.id)).toEqual([{ field: "fontSize", variableId: d.nodes["1:2"]!.bindings!.fontSize, values: { [mobil!]: 14, [tablet!]: 17, [desktop!]: 20 } }]);

    const bp = breakpointDocument(d, "1:1", [1280, 375, 800], fakeText)!;
    const n = (i: number, id: string) => bp.doc.nodes[`bp${i}:${id}`]!;
    expect(bp.frames.map((f) => f.modes?.[0]?.name)).toEqual(["Desktop", "Mobil", "Tablet"]);
    // Desktop unverändert
    expect(n(1, "1:2").text!.style.fontSize).toBe(20);
    // Mobil: Schrift 14 → Höhe 17, Seitenleiste fehlt, Innenabstand 16
    expect(n(2, "1:2").text!.style.fontSize).toBe(14);
    expect(n(2, "1:2").size.y).toBe(17);
    expect(n(2, "1:3").visible).toBe(false);
    expect(n(2, "1:4").transform[4]).toBe(16);
    expect(n(2, "1:4").size.x).toBe(375 - 32);
    expect(n(2, "1:4").transform[5]).toBe(40 + 17 + 10);
    // Tablet: Abstand 24
    expect(n(3, "1:3").transform[5]).toBe(40 + 20 + 24);

    // Sichtbarkeit folgt dem Standard-Mode, wenn er wechselt
    const mob = { ...d, variableCollections: { [c.id]: { ...c, defaultModeId: mobil } } };
    expect(booleanBindingChanges(mob)).toEqual({ "1:3": { visible: false } });

    // wieder für alle Breiten gleich
    const cl = clearBreakpointValue(d, "1:3", "visible", c.id);
    expect(cl).toEqual({ node: { visibleVariable: undefined } });
    expect(setBreakpointValue(d, "1:3", "fontSize", c.id, mobil!, 3, newId)).toMatch(/gibt es an dieser Ebene nicht/);
  });
});
