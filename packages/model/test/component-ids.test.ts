import { describe, expect, it } from "vitest";
import { findComponent, stripLibraryPrefix, type MoqliDocument, type Node } from "../src/index.ts";

// Komponenten-IDs in Befehlen: mit Präfix der übernommenen Kopie (wie get_node sie nennt) und ohne (wie list_components)
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 20, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const lib = (key: string) => ({ library: { id: "bcccab3e-937e", key, version: 8 } }) as Partial<Node>;
const doc: MoqliDocument = {
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    // aus Figma: Schlüssel ist ein Figma-Hash
    node("Lbcccab3e~21:7949", "component-set", "0:1", { name: "Calendar", ...lib("9f2c1e0a77d1") }),
    node("Lbcccab3e~21:7950", "component", "Lbcccab3e~21:7949", { name: "Size=20, Theme=Regular", ...lib("4b7a0c9e11aa") }),
    // in Moqli angelegt: Schlüssel <Bibliothek>:<ID>
    node("Lbcccab3e~aWwipTDta1g", "component-set", "0:1", { name: "Send", ...lib("bcccab3e-937e:aWwipTDta1g") }),
    // Variante einer Teil-Übernahme: ohne eigenes library-Feld
    node("Lbcccab3e~aWwipTDta18", "component", "Lbcccab3e~aWwipTDta1g", { name: "Size=20, Theme=Regular" }),
  ].map((n) => [n.id, n])),
};

describe("Komponenten-IDs mit und ohne Präfix", () => {
  it.each(["21:7950", "Lbcccab3e~21:7950", "aWwipTDta18", "Lbcccab3e~aWwipTDta18", "aWwipTDta1g", "Lbcccab3e~aWwipTDta1g"])("%s", (key) => {
    expect(findComponent(doc, key)?.id).toBe(`Lbcccab3e~${stripLibraryPrefix(key)}`);
  });
  it("unbekannte ID bleibt unbekannt", () => {
    expect(findComponent(doc, "99:1")).toBeUndefined();
  });
});
