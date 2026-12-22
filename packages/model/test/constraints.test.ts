import { describe, expect, it } from "vitest";
import { constrain, scalePathData, type MoqliDocument, type Node } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number, w: number, h: number) => ({ transform: [1, 0, 0, 1, x, y] as Node["transform"], size: { x: w, y: h } });

describe("Constraints", () => {
  it("bewegt, streckt, zentriert und skaliert Kinder; gibt Strecken an Kinder weiter", () => {
    const doc: MoqliDocument = {
      modelVersion: 1, name: "", rootId: "0:0", assets: {}, variables: {}, variableCollections: {},
      paths: { v: "M0 0L10 10Z" },
      nodes: {
        "0:0": base("0:0", "document", null), "0:1": base("0:1", "page", "0:0"),
        f: base("f", "frame", "0:1", at(0, 0, 200, 100)),
        a: base("a", "rectangle", "f", at(10, 10, 20, 20)),
        b: base("b", "rectangle", "f", { ...at(170, 10, 20, 20), constraints: { horizontal: "end", vertical: "end" } }),
        c: base("c", "frame", "f", { ...at(10, 50, 180, 40), constraints: { horizontal: "stretch", vertical: "start" } }),
        c1: base("c1", "rectangle", "c", { ...at(150, 0, 30, 10), constraints: { horizontal: "end", vertical: "start" } }),
        d: base("d", "rectangle", "f", { ...at(90, 40, 20, 20), constraints: { horizontal: "center", vertical: "scale" } }),
        e: base("e", "vector", "f", { ...at(0, 0, 10, 10), constraints: { horizontal: "scale", vertical: "start" }, derived: { fillGeometry: [{ pathId: "v", windingRule: "nonzero" }] } }),
      },
    };
    const r = constrain(doc, "f", { x: 200, y: 100 }, { x: 300, y: 200 });
    expect(r.updated["a"]).toBeUndefined();
    expect(r.updated["b"]!.transform!.slice(4)).toEqual([270, 110]);
    expect(r.updated["c"]!.size).toEqual({ x: 280, y: 40 });
    expect(r.updated["c1"]!.transform!.slice(4)).toEqual([250, 0]);
    expect(r.updated["d"]!.transform!.slice(4)).toEqual([140, 80]);
    expect(r.updated["d"]!.size).toEqual({ x: 20, y: 40 });
    expect(r.updated["e"]!.size).toEqual({ x: 15, y: 10 });
    const pid = r.updated["e"]!.derived!.fillGeometry![0]!.pathId;
    expect(r.paths[pid]).toBe("M0 0L15 10Z");
    expect(scalePathData("M1 2C3 4 5 6 7 8Z", 2, 3)).toBe("M2 6C6 12 10 18 14 24Z");
  });
});
