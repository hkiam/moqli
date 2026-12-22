/** Knoten ohne fills/effects im Live-Dokument dürfen Leser nicht zum Absturz bringen */
import { describe, expect, it } from "vitest";

import { DocMirror, fromYDoc, setNodeFields, toYDoc, Y, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, parentId: string | null, type: Node["type"]): Node => ({
  id, type, name: id, parentId: parentId as string, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false,
});

describe("Pflichtlisten im Live-Dokument", () => {
  it("fehlende fills/effects gelten als leer, Löschen leert statt zu entfernen", () => {
    const doc: MoqliDocument = { modelVersion: 0, name: "T", rootId: "doc", paths: {}, assets: {}, variableCollections: {}, variables: {},
      nodes: { doc: node("doc", null, "document"), page: node("page", "doc", "page"), x: node("x", "page", "rectangle") } };
    const yd = toYDoc(doc);
    const mirror = new DocMirror(yd);
    const page = { id: "x" };
    const m = (yd.getMap("nodes") as Y.Map<Y.Map<unknown>>).get(page.id)!;
    m.delete("fills");
    m.delete("effects");
    const n = fromYDoc(yd).nodes[page.id]!;
    expect(n.fills).toEqual([]);
    expect(n.effects).toEqual([]);
    expect(mirror.doc.nodes["x"]!.fills).toEqual([]);
    setNodeFields(yd, page.id, { fills: undefined });
    expect(m.get("fills")).toEqual([]);
  });
});
