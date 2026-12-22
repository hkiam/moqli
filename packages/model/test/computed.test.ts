import { describe, expect, it } from "vitest";
import {
  createsCycle, mapValueVariables, numberBindingChanges, parseExpr, resolveVariableAny, resolveVariableBoolean, resolveVariableColor, resolveVariableNumber,
  resolveVariableValue, textVariableChanges, valueReferences, type MoqliDocument, type Node,
} from "../src/index.ts";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, ...extra,
}) as Node;

const base = {
  modelVersion: 1, name: "", rootId: "p", paths: {}, styles: {}, assets: {},
  nodes: {
    a: node("a", { cornerRadius: 0, bindings: { radius: "r2" } }),
    t: node("t", { type: "text", text: { characters: "", style: {} } as never, textVariable: "full" }),
  },
  variableCollections: {
    c: { id: "c", name: "Maße", modes: [{ id: "m1", name: "Klein" }, { id: "m2", name: "Groß" }], defaultModeId: "m1" },
    p: { id: "p", name: "Person", modes: [{ id: "x", name: "Standard" }] },
  },
  variables: {
    base: { id: "base", name: "Basis", type: "number", collectionId: "c", valuesByMode: { m1: 4, m2: 8 } },
    r2: { id: "r2", name: "Radius", type: "number", collectionId: "c", valuesByMode: { m1: { expr: { op: "*", args: [{ var: "base" }, { lit: 2 }] } }, m2: { expr: { op: "*", args: [{ var: "base" }, { lit: 3 }] } } } },
    first: { id: "first", name: "Vorname", type: "string", collectionId: "p", valuesByMode: { x: "Ada" } },
    last: { id: "last", name: "Nachname", type: "string", collectionId: "p", valuesByMode: { x: "Lovelace" } },
    full: { id: "full", name: "Name", type: "string", collectionId: "p", valuesByMode: { x: { expr: { op: "+", args: [{ op: "+", args: [{ var: "first" }, { lit: " " }] }, { var: "last" }] } } } },
    big: { id: "big", name: "Groß?", type: "boolean", collectionId: "c", valuesByMode: { m1: { expr: { op: ">", args: [{ var: "r2" }, { lit: 10 }] } }, m2: { expr: { op: ">", args: [{ var: "r2" }, { lit: 10 }] } } } },
    loop: { id: "loop", name: "Schleife", type: "number", collectionId: "c", valuesByMode: { m1: { expr: { op: "+", args: [{ var: "loop" }, { lit: 1 }] } } } },
    txt: { id: "txt", name: "Zahltext", type: "number", collectionId: "p", valuesByMode: { x: { expr: { op: "+", args: [{ lit: "3" }, { lit: "4" }] } } } },
  },
} as unknown as MoqliDocument;

describe("Berechnete Variablenwerte", () => {
  it("rechnet in den gewählten Modes", () => {
    expect(resolveVariableNumber(base, "r2")).toBe(8);
    expect(resolveVariableNumber(base, "r2", { c: "m2" })).toBe(24);
    expect(resolveVariableValue(base, "r2", "m2")).toBe(24);
    expect(resolveVariableAny(base, "full")).toBe("Ada Lovelace");
    expect(resolveVariableBoolean(base, "big")).toBe(false);
    expect(resolveVariableBoolean(base, "big", { c: "m2" })).toBe(true);
  });

  it("passt das Ergebnis an den Typ an und bricht Zirkelbezüge ab", () => {
    expect(resolveVariableNumber(base, "txt")).toBe(34);
    expect(resolveVariableNumber(base, "loop")).toBeUndefined();
    expect(createsCycle(base, "base", parseExpr("{Radius} + 1", base))).toBe(true);
    expect(createsCycle(base, "first", parseExpr("{Basis} + 1", base))).toBe(false);
  });

  it("gebundene Ebenen folgen dem berechneten Wert", () => {
    expect(numberBindingChanges(base).a).toMatchObject({ cornerRadius: 8 });
    expect(numberBindingChanges(base, { c: "m2" }).a).toMatchObject({ cornerRadius: 24 });
    expect(textVariableChanges(base).t).toBe("Ada Lovelace");
  });

  it("Farben: nur über Variablen im Ausdruck", () => {
    const doc = {
      ...base,
      variables: {
        ...base.variables,
        red: { id: "red", name: "Rot", type: "color", collectionId: "c", valuesByMode: { m1: { r: 1, g: 0, b: 0, a: 1 }, m2: { r: 0.5, g: 0, b: 0, a: 1 } } },
        pick: { id: "pick", name: "Wahl", type: "color", collectionId: "c", valuesByMode: { m1: { expr: { var: "red" } }, m2: { expr: { var: "red" } } } },
      },
    } as unknown as MoqliDocument;
    expect(resolveVariableColor(doc, "pick", { c: "m2" })).toEqual({ r: 0.5, g: 0, b: 0, a: 1 });
  });

  it("Verweise abbilden (Bibliotheken)", () => {
    const val = base.variables.full!.valuesByMode.x;
    expect(valueReferences(val).sort()).toEqual(["first", "last"]);
    expect(valueReferences(mapValueVariables(val, (id) => `lib:${id}`)).sort()).toEqual(["lib:first", "lib:last"]);
    expect(mapValueVariables({ alias: "a" }, (id) => `x${id}`)).toEqual({ alias: "xa" });
    expect(mapValueVariables(5, (id) => id)).toBe(5);
  });
});
