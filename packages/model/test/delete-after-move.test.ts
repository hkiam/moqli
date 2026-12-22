import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { deleteNodes, fromYDoc, planOps, toYDoc, updateNodes, type MoqliDocument, type Node } from "../src/index.ts";

// Im selben Änderungssatz: Ebene aus einem Rahmen herausschieben, dann den Rahmen löschen – die Ebene bleibt.
const base = (id: string, type: Node["type"], parentId: string | null, position = "a"): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false,
});
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: { "0:0": base("0:0", "document", null), "0:1": base("0:1", "page", "0:0"), old: base("old", "frame", "0:1", "a"), keep: base("keep", "rectangle", "old", "a"), gone: base("gone", "rectangle", "old", "b"), target: base("target", "frame", "0:1", "b") },
});

describe("Löschen nach Verschieben", () => {
  it("verschobene Ebene überlebt das Löschen des alten Elternteils", () => {
    const d = doc();
    const yd: Y.Doc = toYDoc(d);
    let n = 0;
    const plan = planOps(d, [{ op: "move", id: "keep", parent: "target" }, { op: "delete", id: "old" }], { newId: () => `n${++n}` });
    expect(plan.deleted.sort()).toEqual(["gone", "old"]);
    yd.transact(() => {
      updateNodes(yd, plan.updated);
      deleteNodes(yd, d, plan.deleted);
    });
    const after = fromYDoc(yd);
    expect(after.nodes["keep"]?.parentId).toBe("target");
    expect(after.nodes["old"]).toBeUndefined();
    expect(after.nodes["gone"]).toBeUndefined();
  });
});
