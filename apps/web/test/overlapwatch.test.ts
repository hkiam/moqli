import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { freshOverlaps, overlapMessage, topOf } from "../src/overlapwatch.ts";

const node = (id: string, type: Node["type"], parentId: string | null, x = 0, y = 0, w = 100, h = 100): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, fills: [], effects: [], clipsContent: false, isMask: false,
});

describe("Hinweis auf neue Überlappungen (Editor)", () => {
  const list = [node("a", "frame", "p", 0, 0, 390, 800), node("b", "frame", "p", 200, 700, 300, 400)];
  it("meldet nur neue Paare an Ebenen der Auswahl", () => {
    const r = freshOverlaps(new Set(), list, new Set(["b"]));
    expect(r.fresh).toHaveLength(1);
    expect(overlapMessage(r.fresh, new Set(["b"]))).toBe("„b“ überdeckt jetzt „a“ um 190 × 100 px – verschieben oder in eine eigene Section legen.");
    expect(freshOverlaps(r.keys, list, new Set(["b"])).fresh).toHaveLength(0);
    expect(freshOverlaps(new Set(), list, new Set(["x"])).fresh).toHaveLength(0);
  });
  it("findet die oberste Ebene einer Adresse", () => {
    const doc = { nodes: Object.fromEntries([node("d", "document", null), node("p", "page", "d"), ...list, node("c", "rectangle", "b")].map((n) => [n.id, n])) } as unknown as MoqliDocument;
    expect(topOf(doc, "c")).toBe("b");
    expect(topOf(doc, "b;x/y")).toBe("b");
    expect(topOf(doc, "p")).toBeUndefined();
  });
});
