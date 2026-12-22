/** Figma-Export (Plugin-Paket): Prototyp-Overrides an Ebenen in Instanzen werden zu Reactions am Override (Welle 18) */
import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { buildFigmaBundle } from "../src/index.ts";
import type { FNode } from "../src/figma-bundle.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

describe("Figma-Export: Prototyp-Override", () => {
  it("schreibt reactions an den Override, leer bleibt leer", () => {
    const d: MoqliDocument = {
      modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
      nodes: {
        d: node("d", "document", null), p: node("p", "page", "d"),
        nav: node("nav", "component", "p", "a"), tile: node("tile", "rectangle", "nav", "a", { prototype: { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "s2" }] }] } }),
        s1: node("s1", "frame", "p", "b"), s2: node("s2", "frame", "p", "c"),
        i1: node("i1", "instance", "s1", "a", { component: { componentId: "nav", overrides: [
          { path: ["tile"], props: { prototype: { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "s1" }] }] } } },
        ] } }),
      },
    };
    const bundle = buildFigmaBundle(d, new Map());
    const all: FNode[] = [];
    const walk = (l: FNode[]) => { for (const f of l) { all.push(f); walk(f.children ?? []); } };
    for (const p of bundle.pages) walk(p.nodes);
    const i1 = all.find((f) => f.id === "i1")!;
    expect(i1.overrides).toEqual([{ path: ["tile"], reactions: [{ trigger: { type: "ON_CLICK" }, actions: [{ type: "NODE", destinationId: "s1", navigation: "NAVIGATE", transition: null }] }] }]);
  });
});
