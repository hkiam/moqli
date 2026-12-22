import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, Paint } from "@moqli/model";
import { modeVarsCss, nodeToCss } from "../src/index.ts";

const fill = (variableId: string): Paint => ({ type: "solid", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal", variable: { variableId } });
const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: "p", position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 20, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = {
  rootId: "p", paths: {}, styles: {}, assets: {},
  nodes: { a: node("a", { fills: [fill("bg")], bindings: { paddingTop: "gap" } }), b: node("b", { variableModes: { T: "dark" } }) },
  variableCollections: { T: { id: "T", name: "Theme", modes: [{ id: "light", name: "Hell" }, { id: "dark", name: "Dunkel" }], defaultModeId: "light" } },
  variables: {
    bg: { id: "bg", name: "Surface/Background", collectionId: "T", type: "color", valuesByMode: { light: { r: 1, g: 1, b: 1, a: 1 }, dark: { r: 0, g: 0, b: 0, a: 1 } } },
    gap: { id: "gap", name: "Gap", collectionId: "T", type: "number", valuesByMode: { light: 8, dark: 8 } },
    unused: { id: "unused", name: "Unused", collectionId: "T", type: "color", valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 }, dark: { r: 0, g: 0, b: 1, a: 1 } } },
  },
} as unknown as MoqliDocument;

describe("Variablen-Mode an der Ebene im Code", () => {
  it("setzt nur verwendete Variablen, die sich im Mode ändern, als Custom Properties", () => {
    expect(modeVarsCss(doc, { T: "dark" })).toEqual({ "--surface-background": "#000000" });
    expect(modeVarsCss(doc, { T: "light" })).toEqual({});
    expect(nodeToCss(doc, doc.nodes.b!)["--surface-background"]).toBe("#000000");
    expect(nodeToCss(doc, doc.nodes.a!)["--surface-background"]).toBeUndefined();
  });
});
