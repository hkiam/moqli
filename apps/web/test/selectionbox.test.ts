import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { resizeGroup, rotateGroup } from "../src/selectionbox.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const doc: MoqliDocument = {
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: Object.fromEntries([
    node("d", "document", null), node("p", "page", "d"),
    node("f", "frame", "p", { transform: at(100, 100), size: { x: 400, y: 400 } }),
    node("a", "rectangle", "f", { transform: at(0, 0), size: { x: 50, y: 50 } }),
    node("b", "frame", "p", { transform: at(150, 150), size: { x: 50, y: 50 } }),
    node("b1", "rectangle", "b", { transform: at(40, 0), size: { x: 10, y: 10 }, constraints: { horizontal: "end", vertical: "start" } }),
  ].map((n) => [n.id, n])),
};
// a liegt auf der Seite bei (100,100), b bei (150,150): gemeinsamer Rahmen 100,100 – 200,200
const items = [{ id: "a", world: [1, 0, 0, 1, 100, 100] as Node["transform"] }, { id: "b", world: at(150, 150) }];
const box = { x: 100, y: 100, w: 100, h: 100 };

describe("Gemeinsamer Auswahlrahmen (Welle 6.3)", () => {
  it("skaliert Lage und Größe anteilig, Lagen im eigenen Elternknoten, Kinder folgen ihren Constraints", () => {
    const r = resizeGroup(doc, items, box, { x: 100, y: 100, w: 200, h: 100 }, buildChildIndex(doc));
    expect(r.updated.a).toEqual({ size: { x: 100, y: 50 } }); // Lage im Frame unverändert (0,0)
    expect(r.updated.b!.transform!.slice(4)).toEqual([200, 150]);
    expect(r.updated.b!.size).toEqual({ x: 100, y: 50 });
    expect(r.updated.b1!.transform!.slice(4)).toEqual([90, 0]);
  });
  it("Ziehen am linken Griff verschiebt den Rahmen mit", () => {
    const r = resizeGroup(doc, items, box, { x: 50, y: 100, w: 150, h: 100 }, buildChildIndex(doc));
    expect(r.updated.a!.transform!.slice(4)).toEqual([-50, 0]);
    expect(r.updated.b!.transform!.slice(4)).toEqual([125, 150]);
  });
  it("dreht um die Rahmenmitte", () => {
    const r = rotateGroup(doc, items, { x: 150, y: 150 }, 90);
    // a: Ursprung (100,100) → (200,100), im Frame (100,0)
    expect(r.a!.transform).toEqual([0, 1, -1, 0, 100, 0]);
    expect(r.b!.transform).toEqual([0, 1, -1, 0, 150, 150]);
  });
});
