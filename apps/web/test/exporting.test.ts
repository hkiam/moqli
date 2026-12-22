import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node, type ResolvedNode } from "@moqli/model";
import { addExportRow, fileAssets, fileNameFor, formatSize, markedAssets, parseSize, scaleFor, uniqueNames } from "../src/exporting.ts";

const node = (id: string, x: number, y: number, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

describe("Export-Einstellungen", () => {
  it("„+“ startet mit 1x PNG und zählt dann die Stufe hoch (wie Figma)", () => {
    const one = addExportRow([]);
    expect(one).toEqual([{ format: "png", constraint: { type: "scale", value: 1 }, suffix: "" }]);
    const two = addExportRow(one);
    expect(two[1]).toEqual({ format: "png", constraint: { type: "scale", value: 2 }, suffix: "@2x" });
    expect(addExportRow([{ format: "svg", constraint: { type: "width", value: 512 }, suffix: "-w" }])[1]).toEqual({ format: "svg", constraint: { type: "scale", value: 2 }, suffix: "" });
    // bestehende Zeilen bleiben unverändert (gespeichertes Format an der Ebene)
    expect(two[0]).toBe(one[0]);
  });

  it("Größenangaben wie in Figma", () => {
    expect(parseSize("2x")).toEqual({ type: "scale", value: 2 });
    expect(parseSize("0,5x")).toEqual({ type: "scale", value: 0.5 });
    expect(parseSize("3")).toEqual({ type: "scale", value: 3 });
    expect(parseSize("512w")).toEqual({ type: "width", value: 512 });
    expect(parseSize(" 320 H ")).toEqual({ type: "height", value: 320 });
    expect([parseSize("abc"), parseSize("0x"), parseSize("50x")]).toEqual([undefined, undefined, undefined]);
    expect([formatSize({ type: "scale", value: 1.5 }), formatSize({ type: "width", value: 512 })]).toEqual(["1,5x", "512w"]);
    expect([scaleFor({ type: "width", value: 512 }, 256, 100), scaleFor({ type: "height", value: 50 }, 256, 100)]).toEqual([2, 0.5]);
  });

  it("Dateinamen mit Suffix, Ordnern aus „/“ und eindeutigen Namen", () => {
    expect(fileNameFor("Icons/Arrow: left", { format: "png", constraint: { type: "scale", value: 2 }, suffix: "@2x" }, true)).toBe("Icons/Arrow_ left@2x.png");
    expect(fileNameFor("Icons/Arrow", { format: "svg", constraint: { type: "scale", value: 1 }, suffix: "" })).toBe("Icons_Arrow.svg");
    expect(uniqueNames(["a.png", "a.png", "b.png", "a.png"])).toEqual(["a.png", "a 2.png", "b.png", "a 3.png"]);
  });

  it("sammelt markierte Ebenen mit Weltlage", () => {
    const s = [{ format: "png" as const, constraint: { type: "scale" as const, value: 1 }, suffix: "" }];
    const leaf: ResolvedNode = { node: node("c", 5, 5, { exportSettings: s }), address: "c", children: [] };
    const mid: ResolvedNode = { node: node("b", 10, 20), address: "b", children: [leaf] };
    const root: ResolvedNode = { node: node("a", 100, 100), address: "a", children: [mid] };
    const m = markedAssets(root, [1, 0, 0, 1, 100, 100]);
    expect(m.map((x) => x.resolved.address)).toEqual(["c"]);
    expect(m[0]!.world).toEqual([1, 0, 0, 1, 115, 125]);
  });

  it("sammelt markierte Ebenen der ganzen Datei, Seite für Seite (ohne ausgeblendete)", () => {
    const s = [{ format: "svg" as const, constraint: { type: "scale" as const, value: 1 }, suffix: "" }];
    const nodes: Record<string, Node> = {
      root: node("root", 0, 0, { type: "document", parentId: undefined as unknown as string }),
      p1: node("p1", 0, 0, { type: "page", parentId: "root", position: "a" }),
      p2: node("p2", 0, 0, { type: "page", parentId: "root", position: "b" }),
      f1: node("f1", 50, 60, { parentId: "p1", exportSettings: s }),
      i1: node("i1", 2, 3, { parentId: "f1", position: "a", exportSettings: s }),
      f2: node("f2", 0, 0, { parentId: "p2", exportSettings: s }),
      hid: node("hid", 0, 0, { parentId: "p2", position: "b", visible: false, exportSettings: s }),
    };
    const doc = { modelVersion: 1, name: "t", rootId: "root", nodes, paths: {}, variables: {}, variableCollections: {}, assets: {} } as MoqliDocument;
    const list = fileAssets(doc, buildChildIndex(doc), [{ id: "p2", name: "Zwei" }, { id: "p1", name: "Eins" }]);
    expect(list.map((a) => `${a.pageName}:${a.resolved.node.id}`)).toEqual(["Zwei:f2", "Eins:f1", "Eins:i1"]);
    expect(list[2]!.world).toEqual([1, 0, 0, 1, 52, 63]);
  });
});
