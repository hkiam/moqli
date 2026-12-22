/** Sprung aus der Bibliotheksanalyse: Instanzen einer Bibliothekskomponente (auch über Varianten eines Sets) finden */
import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { libraryInstances } from "../src/libusage.ts";

const node = (id: string, parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

describe("libraryInstances", () => {
  it("findet Instanzen von Set und Varianten, nicht die auf internen Seiten", () => {
    const lib = { id: "L", key: "L:set", version: 1 };
    const doc: MoqliDocument = { modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {}, nodes: {
      d: node("d", null, { type: "document" }), p: node("p", "d", { type: "page" }), q: node("q", "d", { type: "page", internal: true }),
      s: node("s", "q", { type: "component-set", name: "Button", library: lib }), v: node("v", "s", { type: "component" }),
      i1: node("i1", "p", { type: "instance", component: { componentId: "v", overrides: [] } }),
      i2: node("i2", "q", { type: "instance", component: { componentId: "v", overrides: [] } }),
      i3: node("i3", "p", { type: "instance", component: { componentId: "s", overrides: [] } }),
    } };
    expect(libraryInstances(doc, "L:set")).toEqual({ ids: ["i1", "i3"], name: "Button" });
    expect(libraryInstances(doc, "L:anders").ids).toEqual([]);
  });
});
