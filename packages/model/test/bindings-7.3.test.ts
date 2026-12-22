/**
 * Welle 7.3: neu bindbare Felder – Farbstopps von Verläufen, Effekte (Farbe, Unschärfe, Ausbreitung, Versatz),
 * Absatzabstand und Zahlen in Instanzen (als Override). Auflösen, Mode-Wechsel, Lösen beim Bearbeiten, Bibliotheks-
 * und Ersatz-Verweise.
 */
import { describe, expect, it } from "vitest";
import {
  bindEffect, bindOverrideNumber, boundVariableIds, colorBindingChanges, colorModeCollections, detachEditedBindings, detachEditedEffect, effectsWithVariables,
  mapBoundVariables, modePainter, numberFieldValue, paintsWithVariables, resolveTree, responsivePatch, variableUses,
  type Effect, type MoqliDocument, type Node, type Paint,
} from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;

const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 }, black = { r: 0, g: 0, b: 0, a: 0.25 }, white = { r: 1, g: 1, b: 1, a: 1 };
const gradient = (stops: Extract<Paint, { stops: unknown }>["stops"]): Paint => ({ type: "linear-gradient", stops, transform: [1, 0, 0, 1, 0, 0], opacity: 1, visible: true, blendMode: "normal" });
const shadow = (extra: Partial<Extract<Effect, { type: "drop-shadow" | "inner-shadow" }>> = {}): Effect => ({ type: "drop-shadow", color: black, offset: { x: 0, y: 2 }, radius: 4, spread: 0, visible: true, blendMode: "normal", ...extra });
const style = { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, lineHeight: { value: 20, unit: "px" as const }, letterSpacing: { value: 0, unit: "px" as const } };

function doc(nodes: Node[]): MoqliDocument {
  return {
    modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {},
    nodes: Object.fromEntries([base("0:0", "document", ""), base("p", "page", "0:0"), ...nodes].map((n) => [n.id, n])),
    variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "hell", name: "Hell" }, { id: "dunkel", name: "Dunkel" }], defaultModeId: "hell" } },
    variables: {
      brand: { id: "brand", name: "Marke/Primär", collectionId: "c", type: "color", valuesByMode: { hell: red, dunkel: white } },
      shade: { id: "shade", name: "Schatten/Farbe", collectionId: "c", type: "color", valuesByMode: { hell: black, dunkel: blue } },
      blur: { id: "blur", name: "Schatten/Unschärfe", collectionId: "c", type: "number", valuesByMode: { hell: 12, dunkel: 24 } },
      y: { id: "y", name: "Schatten/Y", collectionId: "c", type: "number", valuesByMode: { hell: 6, dunkel: 6 } },
      gap: { id: "gap", name: "Abstand/Absatz", collectionId: "c", type: "number", valuesByMode: { hell: 10, dunkel: 16 } },
      r8: { id: "r8", name: "Radius/8", collectionId: "c", type: "number", valuesByMode: { hell: 8, dunkel: 8 } },
    },
  } as unknown as MoqliDocument;
}

describe("Farbstopps an Farbvariablen", () => {
  const stops = [{ position: 0, color: blue, variable: { variableId: "brand" } }, { position: 1, color: white }];

  it("zieht gebundene Stopps nach und lässt ungebundene stehen", () => {
    const d = doc([base("a", "rectangle", "p", { fills: [gradient(stops)] })]);
    const ch = colorBindingChanges(d);
    const g = ch.a!.fills![0] as Extract<Paint, { stops: unknown }>;
    expect(g.stops[0]).toEqual({ position: 0, color: red, variable: { variableId: "brand" } });
    expect(g.stops[1]!.color).toEqual(white);
    // nach dem Nachziehen nichts mehr zu tun
    expect(colorBindingChanges(doc([base("a", "rectangle", "p", { fills: [g] })]))).toEqual({});
  });

  it("folgt dem Mode an der Ebene (Zeichnen) und zählt die Collection als farbsteuernd", () => {
    const d = doc([base("a", "rectangle", "p", { fills: [gradient([{ ...stops[0]!, color: red }, stops[1]!])] })]);
    const painted = modePainter(d, { c: "dunkel" })(d.nodes.a!)!;
    expect((painted.fills[0] as Extract<Paint, { stops: unknown }>).stops[0]!.color).toEqual(white);
    expect(colorModeCollections(d)).toEqual(["c"]);
    expect(paintsWithVariables([gradient([{ ...stops[0]!, color: red }])], () => undefined)).toBeUndefined();
  });

  it("zählt als Verwendung und wandert beim Umschreiben (Bibliothek, Ersatz) mit", () => {
    const a = base("a", "rectangle", "p", { fills: [gradient(stops)] });
    expect(boundVariableIds(a)).toEqual(["brand"]);
    expect(variableUses(doc([a]), "brand").numbers).toBe(1);
    const p = mapBoundVariables(a, (id) => `lib:${id}`);
    expect((p.fills![0] as Extract<Paint, { stops: unknown }>).stops[0]!.variable).toEqual({ variableId: "lib:brand" });
  });
});

describe("Effekte an Variablen", () => {
  it("bindet Farbe und Zahlen, übernimmt den Wert und löst wieder", () => {
    let e = bindEffect(shadow(), "color", "shade", blue);
    expect(e).toMatchObject({ color: blue, bindings: { color: "shade" } });
    e = bindEffect(e, "radius", "blur", 12);
    expect(e).toMatchObject({ radius: 12, bindings: { color: "shade", radius: "blur" } });
    e = bindEffect(e, "offsetY", "y", 6);
    expect((e as Extract<Effect, { type: "drop-shadow" | "inner-shadow" }>).offset).toEqual({ x: 0, y: 6 });
    // Lösen lässt den Wert stehen
    const loose = bindEffect(e, "radius", undefined);
    expect(loose).toMatchObject({ radius: 12, bindings: { color: "shade", offsetY: "y" } });
    // Rauschen und Glas haben keine bindbaren Felder; Unschärfe nur den Radius
    const noise: Effect = { type: "noise", noise: "mono", color: black, size: 1, density: 0.5, opacity: 1, visible: true };
    expect(bindEffect(noise, "color", "shade", blue)).toBe(noise);
    const blurFx: Effect = { type: "layer-blur", radius: 2, visible: true };
    expect(bindEffect(blurFx, "radius", "blur", 12)).toEqual({ type: "layer-blur", radius: 12, visible: true, bindings: { radius: "blur" } });
    expect(bindEffect(blurFx, "spread", "blur", 12)).toBe(blurFx);
  });

  it("löst beim Bearbeiten nur das geänderte Feld", () => {
    const e = shadow({ radius: 12, color: blue, bindings: { color: "shade", radius: "blur" } });
    expect(detachEditedEffect(e, { ...e, radius: 12 } as Effect)).toEqual(e);
    expect(detachEditedEffect(e, { ...e, radius: 3 } as Effect)).toMatchObject({ radius: 3, bindings: { color: "shade" } });
    expect((detachEditedEffect(e, { ...e, color: red } as Effect) as { bindings?: unknown }).bindings).toEqual({ radius: "blur" });
    // Binden selbst (andere Bindungen) bleibt unangetastet
    const rebound = bindEffect(e, "radius", "y", 6);
    expect(detachEditedEffect(e, rebound)).toBe(rebound);
  });

  it("zieht Werte bei Variablenänderung nach (Standard-Mode), im Mode an der Ebene nur die Farbe", () => {
    const e = shadow({ bindings: { color: "shade", radius: "blur" } });
    const d = doc([base("a", "frame", "p", { effects: [e] })]);
    expect(colorBindingChanges(d).a!.effects![0]).toMatchObject({ color: black, radius: 12 });
    const painted = modePainter(d, { c: "dunkel" })(d.nodes.a!)!;
    expect(painted.effects[0]).toMatchObject({ color: blue, radius: 4 });
    expect(effectsWithVariables([e], () => undefined, () => undefined)).toBeUndefined();
    // Breakpoints/Modes: Farbe und Zahlen
    expect(responsivePatch(d, d.nodes.a!, { c: "dunkel" })!.patch.effects![0]).toMatchObject({ color: blue, radius: 24 });
  });

  it("zählt als Verwendung und schreibt Verweise um", () => {
    const a = base("a", "frame", "p", { effects: [shadow({ bindings: { color: "shade", radius: "blur" } })] });
    expect(boundVariableIds(a).sort()).toEqual(["blur", "shade"]);
    expect(mapBoundVariables(a, (id) => `x:${id}`).effects![0]).toMatchObject({ bindings: { color: "x:shade", radius: "x:blur" } });
  });
});

describe("Absatzabstand", () => {
  it("hat einen Feldwert, damit eine Änderung von Hand die Bindung löst", () => {
    const t = base("t", "text", "p", { text: { characters: "A", autoResize: "width-and-height", style, paragraphSpacing: 10 }, bindings: { paragraphSpacing: "gap" } });
    expect(numberFieldValue(t, "paragraphSpacing")).toBe(10);
    expect(numberFieldValue({ ...t, text: { ...t.text!, paragraphSpacing: undefined } } as Node, "paragraphSpacing")).toBe(0);
    expect(detachEditedBindings(t, { text: { ...t.text!, paragraphSpacing: 10 } })).not.toHaveProperty("bindings");
    expect(detachEditedBindings(t, { text: { ...t.text!, paragraphSpacing: 4 } }).bindings).toBeUndefined();
    // Mode-Wechsel setzt den Absatzabstand (Neusatz nötig)
    const r = responsivePatch(doc([t]), t, { c: "dunkel" })!;
    expect(r.text).toBe(true);
    expect(r.patch.text!.paragraphSpacing).toBe(16);
  });
});

describe("Zahlen in Instanzen binden (Override)", () => {
  const nodes = [
    base("comp", "component", "p"),
    base("box", "rectangle", "comp", { cornerRadius: 2 }),
    base("label", "text", "comp", { text: { characters: "OK", autoResize: "width-and-height", style } }),
    base("inst", "instance", "p", { component: { componentId: "comp", overrides: [] } }),
  ];
  const d = doc(nodes);
  const resolved = (address: string) => {
    const stack = [resolveTree(d, "inst", { includeHidden: true })];
    while (stack.length) { const r = stack.pop()!; if (r.address === address) return r.node; stack.push(...r.children); }
    throw new Error(address);
  };

  it("schreibt Wert und eigene Bindung als Override; Lösen behält den Wert", () => {
    const box = resolved("inst;box");
    const props = bindOverrideNumber(d, box, {}, "radius", "r8");
    expect(props).toEqual({ cornerRadius: 8, bindings: { radius: "r8" } });
    // je Ecke ersetzt den gemeinsamen Radius
    const corner = bindOverrideNumber(d, box, props, "radiusTopLeft", "r8");
    expect(corner.bindings).toEqual({ radiusTopLeft: "r8" });
    expect(bindOverrideNumber(d, box, props, "radius", undefined)).toEqual({ bindings: undefined });
  });

  it("setzt Textfelder als Textstil- bzw. Textfeld-Override", () => {
    const label = resolved("inst;label");
    expect(bindOverrideNumber(d, label, {}, "paragraphSpacing", "gap")).toEqual({ textProps: { paragraphSpacing: 10 }, bindings: { paragraphSpacing: "gap" } });
    const lh = bindOverrideNumber(d, label, {}, "lineHeight", "gap");
    expect(lh.textStyle).toEqual({ lineHeight: { value: 10, unit: "px" } });
    expect(lh).not.toHaveProperty("text");
  });

  it("bindet keine Felder, die Instanzen nicht überschreiben (Min/Max)", () => {
    const box = resolved("inst;box");
    expect(bindOverrideNumber(d, box, {}, "minWidth", "r8")).toEqual({});
  });
});
