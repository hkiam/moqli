/** Reactions an Ebenen in Instanzen (Figma symbolOverrides.prototypeInteractions) → Prototyp-Override (Welle 18) */
import { describe, expect, it } from "vitest";
import { importDecoded } from "../src/import.ts";
import type { DecodedFig } from "../src/decode.ts";
import { findByAddress } from "@moqli/model";

const g = (s: number, l: number) => ({ sessionID: s, localID: l });
const click = (target: unknown) => ({ event: { interactionType: "ON_CLICK" }, actions: [{ transitionNodeID: target, connectionType: "INTERNAL_NODE", navigationType: "NAVIGATE" }] });
const inst = (l: number, parent: unknown, position: string, reactions: unknown[]) => ({
  guid: g(6, l), type: "INSTANCE", name: "Nav", parentIndex: { guid: parent, position }, size: { x: 50, y: 50 },
  symbolData: { symbolID: g(5, 1), symbolOverrides: [{ guidPath: { guids: [g(5, 2)] }, prototypeInteractions: reactions }] },
});
const decoded = {
  archive: { images: new Map(), version: 106 }, schema: {},
  message: {
    nodeChanges: [
      { guid: g(0, 0), type: "DOCUMENT", name: "Doc" },
      { guid: g(0, 1), type: "CANVAS", name: "Seite", parentIndex: { guid: g(0, 0), position: "!" } },
      { guid: g(1, 1), type: "FRAME", name: "Ziel A", parentIndex: { guid: g(0, 1), position: "a" }, size: { x: 100, y: 100 } },
      { guid: g(1, 2), type: "FRAME", name: "Ziel B", parentIndex: { guid: g(0, 1), position: "b" }, size: { x: 100, y: 100 } },
      { guid: g(5, 1), type: "SYMBOL", name: "Nav", parentIndex: { guid: g(0, 1), position: "c" }, size: { x: 50, y: 50 } },
      { guid: g(5, 2), type: "RECTANGLE", name: "Kachel", parentIndex: { guid: g(5, 1), position: "a" }, size: { x: 50, y: 50 }, prototypeInteractions: [click(g(1, 1))] },
      inst(1, g(1, 1), "a", [click(g(1, 2))]),
      inst(2, g(1, 2), "a", [{ isDeleted: true }]),
      inst(3, g(1, 2), "b", [{ event: {}, actions: [{}] }]),
    ],
  },
} as unknown as DecodedFig;

describe("Figma-Import: Reactions an Ebenen in Instanzen", () => {
  it("übernimmt Overrides; nur gelöschte = keine; unlesbare lassen den Master gelten", () => {
    const { document: doc } = importDecoded(decoded);
    expect(doc.nodes["5:2"]!.prototype?.interactions?.[0]!.actions[0]).toMatchObject({ type: "navigate", target: "1:1" });
    expect(doc.nodes["6:1"]!.component!.overrides[0]!.props.prototype).toEqual({ interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "1:2" }] }] });
    expect(findByAddress(doc, "6:1;5:2")!.node.prototype?.interactions?.[0]!.actions[0]!.target).toBe("1:2");
    expect(doc.nodes["6:2"]!.component!.overrides[0]!.props.prototype).toEqual({ interactions: [] });
    expect(findByAddress(doc, "6:2;5:2")!.node.prototype).toBeUndefined();
    expect(doc.nodes["6:3"]!.component!.overrides[0]?.props.prototype).toBeUndefined();
    expect(findByAddress(doc, "6:3;5:2")!.node.prototype?.interactions?.[0]!.actions[0]!.target).toBe("1:1");
  });
});
