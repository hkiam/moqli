import { describe, expect, it } from "vitest";
import { boundsOfAddress, measure, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, parentId: string, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

const doc: MoqliDocument = {
  modelVersion: 0, name: "T", rootId: "doc", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    doc: node("doc", "", 0, 0, 0, 0, { type: "document", parentId: null as unknown as string }),
    page: node("page", "doc", 0, 0, 0, 0, { type: "page" }),
    f: node("f", "page", 100, 50, 400, 300),
    a: node("a", "f", 20, 30, 100, 40),
    b: node("b", "f", 200, 30, 100, 40),
  },
};

describe("Geometrie für Maße", () => {
  it("rechnet Boxen in Seitenkoordinaten", () => {
    expect(boundsOfAddress(doc, "f")).toEqual({ x: 100, y: 50, w: 400, h: 300 });
    expect(boundsOfAddress(doc, "a")).toEqual({ x: 120, y: 80, w: 100, h: 40 });
    expect(boundsOfAddress(doc, "fehlt")).toBeUndefined();
  });

  it("misst Lücken zwischen Geschwistern und Innenabstände zum Elternteil", () => {
    const a = boundsOfAddress(doc, "a")!, b = boundsOfAddress(doc, "b")!, f = boundsOfAddress(doc, "f")!;
    expect(measure(a, b)).toEqual([{ x1: 220, y1: 100, x2: 300, y2: 100, value: 80, axis: "x" }]);
    const inner = measure(a, f).map((m) => [m.axis, m.value]);
    expect(inner).toEqual([["x", 20], ["x", 280], ["y", 30], ["y", 230]]);
    expect(measure(a, a)).toEqual([]);
  });
});
