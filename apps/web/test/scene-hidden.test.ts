/** Ausgeblendete Ebenen bleiben aus der Ebenenliste wählbar (MOQLI-T298), werden aber nicht gezeichnet oder getroffen */
import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { collectHits } from "../src/scene.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

describe("Szene mit ausgeblendeten Ebenen", () => {
  it("trennt sichtbare und ausgeblendete Treffer; sichtbare Bäume ohne ausgeblendete Kinder", () => {
    const doc: MoqliDocument = {
      modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
      nodes: {
        d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
        karte: node("karte", "frame", "p", "a", { size: { x: 100, y: 100 } }),
        titel: node("titel", "rectangle", "karte", "a"),
        hinweis: node("hinweis", "frame", "karte", "b", { visible: false }),
        innen: node("innen", "rectangle", "hinweis", "a"),
      },
    };
    const { hits, hidden } = collectHits({ doc, children: buildChildIndex(doc) }, doc.nodes.karte!);
    expect(hits.map((h) => h.address)).toEqual(["karte", "titel"]);
    expect(hits[0]!.resolved.children.map((c) => c.address)).toEqual(["titel"]);
    expect(hidden.map((h) => [h.address, h.hidden, h.depth])).toEqual([["hinweis", true, 1], ["innen", true, 2]]);
    expect(hidden[0]!.topAddress).toBe("karte");
  });
});
