import { describe, expect, it } from "vitest";
import type { Paint, Style, Variable } from "@moqli/model";
import { assetStyleGroups, assetVariableGroups, deepestHitAt, fillWithVariable, styleKindFor } from "../src/stylepick.ts";

const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 };
const solid = (c = red, visible = true): Paint => ({ type: "solid", color: c, opacity: 1, visible, blendMode: "normal" });

describe("Assets-Panel: Stile und Variablen (Welle 9.6)", () => {
  it("ordnet Stilarten Verknüpfungen zu (Text nur an Texten, Raster nur an Rahmen)", () => {
    expect(styleKindFor({ type: "rectangle" }, "paint")).toBe("fill");
    expect(styleKindFor({ type: "text" }, "paint")).toBe("fill");
    expect(styleKindFor({ type: "rectangle" }, "text")).toBeUndefined();
    expect(styleKindFor({ type: "text" }, "text")).toBe("text");
    expect(styleKindFor({ type: "frame" }, "grid")).toBe("grid");
    expect(styleKindFor({ type: "ellipse" }, "grid")).toBeUndefined();
    expect(styleKindFor({ type: "ellipse" }, "effect")).toBe("effect");
  });

  it("bindet die oberste sichtbare Vollfarbe, sonst kommt eine Füllung dazu", () => {
    const img: Paint = { type: "image", imageHash: "h", scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" };
    const r = fillWithVariable({ fills: [solid(), solid(red, false), img] }, "v1", blue);
    expect(r.fills[0]).toMatchObject({ color: blue, variable: { variableId: "v1" } });
    expect(r.fills[1]).toEqual(solid(red, false));
    expect(fillWithVariable({ fills: [img] }, "v1", blue).fills).toHaveLength(2);
    expect(fillWithVariable({ fills: [] }, "v1", blue).fills[0]).toMatchObject({ type: "solid", color: blue, variable: { variableId: "v1" } });
  });

  it("gruppiert Stile nach Art in Anzeigereihenfolge, ohne versteckte, mit Suche", () => {
    const st = (id: string, name: string, type: Style["type"], position?: string): Style => ({ id, name, type, ...(position ? { position } : {}) });
    const list = [st("a", "Marke/Blau", "paint", "b"), st("b", "Marke/Rot", "paint", "a"), st("c", "H1", "text"), st("d", "Intern/_Hilfe", "paint")];
    const g = assetStyleGroups(list);
    expect(g.map((x) => [x.type, x.items.map((i) => i.id)])).toEqual([["paint", ["b", "a"]], ["text", ["c"]]]);
    expect(assetStyleGroups(list, "rot").map((x) => x.items.map((i) => i.id))).toEqual([["b"]]);
  });

  it("gruppiert Variablen je Collection; unveröffentlichte nur auf Wunsch, Suche auch nach Collection", () => {
    const v = (id: string, name: string, collectionId: string, extra: Partial<Variable> = {}): Variable => ({ id, name, collectionId, type: "color", valuesByMode: {}, ...extra });
    const vars = [v("1", "Primär", "c1"), v("2", "Geheim", "c1", { hiddenFromPublishing: true }), v("3", "Abstand", "c2", { type: "number" })];
    const cols = { c1: { name: "Farben" }, c2: { name: "Abstände" } };
    expect(assetVariableGroups(vars, cols).map((g) => [g.name, g.items.map((x) => x.id)])).toEqual([["Abstände", ["3"]], ["Farben", ["1"]]]);
    expect(assetVariableGroups(vars, cols, "", { withHidden: true }).find((g) => g.id === "c1")!.items).toHaveLength(2);
    expect(assetVariableGroups(vars, cols, "farb").map((g) => g.id)).toEqual(["c1"]);
  });

  it("findet das tiefste passende Ziel unter dem Zeiger (Instanz für ⌥-Ziehen)", () => {
    const h = (address: string, depth: number, x: number, w: number, type = "frame") => ({ address, depth, bounds: { x, y: 0, w, h: 100 }, node: { type } });
    const hits = [h("f", 0, 0, 200), h("i", 1, 10, 100, "instance"), h("i;a", 2, 20, 50, "instance"), h("r", 1, 150, 40, "rectangle")];
    expect(deepestHitAt(hits, 30, 10, (x) => x.node.type === "instance")?.address).toBe("i;a");
    expect(deepestHitAt(hits, 100, 10, (x) => x.node.type === "instance")?.address).toBe("i");
    expect(deepestHitAt(hits, 160, 10, (x) => x.node.type === "instance")).toBeUndefined();
    expect(deepestHitAt(hits, 30, 10, (x) => !x.address.includes(";"))?.address).toBe("i");
  });
});
