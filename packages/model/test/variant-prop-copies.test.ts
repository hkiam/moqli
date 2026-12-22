import { describe, expect, it } from "vitest";
import { applyPlan, componentPropDefs, planOps, resolveTree, type MoqliDocument, type Node } from "../src/index.ts";

// Figma-Import (z. B. Designsystem „Tree item“): Varianten tragen Kopien der Set-Eigenschaften mit eigenen IDs, die Ebenen
// binden an die IDs des Sets. Werte und Standardwerte müssen trotzdem an den Ebenen ankommen.
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const text = (characters: string) => ({ characters, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } }, autoResize: "width-and-height" }) as never;
const doc = (): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("set", "component-set", "0:1", { name: "Tree item", componentProps: [
      { id: "s-title", name: "Primary text", type: "text", default: "Item title" },
      { id: "s-sub", name: "Subtitle", type: "boolean", default: false },
    ] }),
    node("v", "component", "set", { name: "State=Rest", componentProps: [
      { id: "v-title", name: "Primary text", type: "text", default: "Item title" },
      { id: "v-sub", name: "Subtitle", type: "boolean", default: false },
      { id: "v-own", name: "Nur Variante", type: "boolean", default: true },
    ] }),
    node("t", "text", "v", { name: "Title", text: text("Item title"), propRefs: { characters: "s-title" } }),
    node("st", "text", "v", { name: "Subtitle", position: "b", text: text("Subtitle"), propRefs: { visible: "s-sub" } }),
    node("f", "frame", "0:1", { position: "b", size: { x: 300, y: 300 } }),
    // früher angelegt: Wert unter der ID der Kopie
    node("old", "instance", "f", { component: { componentId: "v", overrides: [], props: { "v-title": "Beiakten" } } }),
  ].map((n) => [n.id, n])),
});
const kids = (d: MoqliDocument, id: string) => resolveTree(d, id)!.children.map((c) => [c.node.name, c.node.text?.characters, c.node.visible]);

describe("Kopien von Set-Eigenschaften an Varianten", () => {
  it("Definitionen: Set maßgeblich, eigene Eigenschaften der Variante bleiben", () => {
    expect(componentPropDefs(doc(), "v").map((d) => d.id)).toEqual(["s-title", "s-sub", "v-own"]);
  });
  it("properties beim Anlegen kommen an den gebundenen Ebenen an, Standardwerte gelten", () => {
    const d = doc();
    const plan = planOps(d, [{ op: "instance", ref: "i", component: "Tree item", parent: "f", props: { properties: { "Primary text": "Hauptakte" } } }], { newId: (() => { let n = 0; return () => `x${++n}`; })() });
    const out = applyPlan(d, plan);
    expect(resolveTree(out, plan.refs.i!, { includeHidden: true })!.children.map((c) => [c.node.name, c.node.text?.characters, c.node.visible]))
      .toEqual([["Title", "Hauptakte", true], ["Subtitle", "Subtitle", false]]);
  });
  it("Wert unter der ID der Kopie (ältere Instanzen) gilt ebenfalls", () => {
    expect(kids(doc(), "old")).toEqual([["Title", "Beiakten", true]]);
  });
});
