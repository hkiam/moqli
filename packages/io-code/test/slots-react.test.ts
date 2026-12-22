import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { generateReact } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

describe("Slots im React-Code", () => {
  it("übergibt Slot-Inhalte als JSX-Prop", () => {
    const doc = {
      modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
      nodes: {
        d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
        card: node("card", "component", "p", "a", { name: "Karte", componentProps: [{ id: "body", name: "Inhalt", type: "slot", default: "" }] }),
        slot: node("slot", "frame", "card", "a", { propRefs: { slot: "body" } }),
        screen: node("screen", "frame", "p", "b", { name: "Seite" }),
        inst: node("inst", "instance", "screen", "a", { component: { componentId: "card", overrides: [] } }),
        a: node("a", "rectangle", "inst", "a", { name: "Bild", slotOf: "body" }),
      },
    } as unknown as MoqliDocument;
    const code = generateReact(doc, "screen", { styling: "tailwind", instances: "component" });
    expect(code).toMatch(/<Karte inhalt=\{<>\n\s+<div [^>]*data-layer="Bild" \/>\n\s+<\/>\}/);
  });
});
