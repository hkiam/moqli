import { describe, expect, it } from "vitest";
import { bindNumber, detachEditedBindings, numberBindingChanges, numberBindingUses, numberFieldValue, resolveVariableNumber, variableUses, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, ...extra,
}) as Node;
const al = { direction: "horizontal", spacing: 4, padding: { top: 2, right: 2, bottom: 2, left: 2 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed" } as unknown as NonNullable<Node["autoLayout"]>;

const doc = {
  modelVersion: 1, name: "", rootId: "p", paths: {}, styles: {}, assets: {},
  nodes: { a: node("a", { autoLayout: al, cornerRadius: 0 }) },
  variableCollections: { c: { id: "c", name: "Maße", modes: [{ id: "m1", name: "Klein" }, { id: "m2", name: "Groß" }], defaultModeId: "m1" } },
  variables: {
    r: { id: "r", name: "radius/md", type: "number", collectionId: "c", valuesByMode: { m1: 8, m2: 12 } },
    gap: { id: "gap", name: "space/sm", type: "number", collectionId: "c", valuesByMode: { m1: { alias: "base" }, m2: 16 } },
    base: { id: "base", name: "space/base", type: "number", collectionId: "c", valuesByMode: { m1: 6, m2: 6 } },
    op: { id: "op", name: "opacity/dim", type: "number", collectionId: "c", valuesByMode: { m1: 40, m2: 40 } },
  },
} as unknown as MoqliDocument;

describe("Zahlen-Variablen", () => {
  it("löst Aliase und Modes auf", () => {
    expect(resolveVariableNumber(doc, "gap")).toBe(6);
    expect(resolveVariableNumber(doc, "gap", { c: "m2" })).toBe(16);
  });

  it("bindet, zieht nach und löst beim Bearbeiten", () => {
    const p1 = bindNumber(doc, "a", "radius", "r")!;
    expect(p1).toMatchObject({ bindings: { radius: "r" }, cornerRadius: 8 });
    let a = { ...doc.nodes.a!, ...p1 } as Node;
    const p2 = bindNumber({ ...doc, nodes: { a } }, "a", "spacing", "gap")!;
    a = { ...a, ...p2 } as Node;
    expect(a.bindings).toEqual({ radius: "r", spacing: "gap" });
    expect(a.autoLayout!.spacing).toBe(6);
    const p3 = bindNumber({ ...doc, nodes: { a } }, "a", "opacity", "op")!;
    a = { ...a, ...p3 } as Node;
    expect(a.opacity).toBeCloseTo(0.4);
    expect(numberFieldValue(a, "opacity")).toBe(40);

    const d = { ...doc, nodes: { a } } as MoqliDocument;
    expect(numberBindingChanges(d)).toEqual({});
    const big = numberBindingChanges(d, { c: "m2" });
    expect(big.a!.cornerRadius).toBe(12);
    expect(big.a!.autoLayout!.spacing).toBe(16);
    expect(numberBindingUses(d, "r")).toBe(1);
    expect(variableUses(d, "gap").numbers).toBe(1);

    // gleicher Wert bleibt gebunden, anderer Wert löst nur dieses Feld
    expect(detachEditedBindings(a, { cornerRadius: 8 })).toEqual({ cornerRadius: 8 });
    expect(detachEditedBindings(a, { cornerRadius: 3 })).toEqual({ cornerRadius: 3, bindings: { spacing: "gap", opacity: "op" } });
    // Lösen
    expect(bindNumber(d, "a", "radius", undefined)).toEqual({ bindings: { spacing: "gap", opacity: "op" } });
  });

  it("Ecken ersetzen den gemeinsamen Radius", () => {
    const a = { ...doc.nodes.a!, bindings: { radius: "r" }, cornerRadius: 8 } as Node;
    const p = bindNumber({ ...doc, nodes: { a } }, "a", "radiusTopLeft", "op")!;
    expect(p.bindings).toEqual({ radiusTopLeft: "op" });
    expect(p.cornerRadius).toEqual([40, 8, 8, 8]);
  });
});
