import { describe, expect, it } from "vitest";
import { applyPlan, planOps, summarizePlan, type MoqliDocument, type Node } from "../src/index.ts";

// Wie im Designsystem „Tree item“: die Eigenschaften „Primary text“ und „Subtitle“ sind definiert, aber an keine Ebene gebunden –
// ein gesetzter Wert bewirkt nichts. Das wird gemeldet (auch für Tree items in einer TreeList).
const base = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (characters: string) => ({ characters, autoResize: "none" as const, style: { fontFamily: "Roboto", fontStyle: "Regular", fontSize: 12, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } } });
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    "0:0": base("0:0", "document", null), "0:1": base("0:1", "page", "0:0"),
    set: base("set", "component-set", "0:1", "a", { name: "Tree item", componentProps: [
      { id: "pt#1", name: "Primary text", type: "text", default: "Item title" },
      { id: "sub#2", name: "Subtitle", type: "boolean", default: true },
      { id: "chev#3", name: "Chevron", type: "boolean", default: true },
    ] }),
    rest: base("rest", "component", "set", "a", { name: "State=Rest" }),
    title: base("title", "text", "rest", "a", { name: "Title", text: text("Item title") }),
    subtitle: base("subtitle", "text", "rest", "b", { name: "Subtitle", text: text("Subtitle") }),
    chev: base("chev", "frame", "rest", "c", { name: "Chevron", propRefs: { visible: "chev#3" } }),
    list: base("list", "component", "0:1", "b", { name: "TreeList" }),
    item: base("item", "instance", "list", "a", { name: "Item", component: { componentId: "rest", overrides: [] } }),
    screen: base("screen", "frame", "0:1", "c", { name: "Screen", size: { x: 400, y: 300 } }),
  },
});
let n = 0;
const newId = () => `n${++n}`;

describe("Eigenschaft ohne gebundene Ebene", () => {
  it("einzelne Instanz: ungebundene Eigenschaften werden gemeldet, gebundene nicht", () => {
    const plan = planOps(doc(), [{ op: "instance", component: "Tree item", parent: "screen", props: { properties: { "Primary text": "Hauptakte", Subtitle: false, Chevron: false } } }], { newId });
    expect(plan.warnings).toHaveLength(2);
    expect(plan.warnings![0]).toMatch(/„Primary text“ .* an keine Ebene gebunden/);
    expect(plan.warnings![1]).toMatch(/„Subtitle“/);
    expect(summarizePlan(plan).warnings).toEqual(plan.warnings);
  });

  it("Tree item in einer TreeList (verschachtelt über Instanz;Pfad)", () => {
    const d0 = doc();
    const p1 = planOps(d0, [{ op: "instance", ref: "tl", component: "TreeList", parent: "screen" }], { newId });
    const d1 = applyPlan(d0, p1);
    const tl = p1.refs["tl"]!;
    const plan = planOps(d1, [{ op: "update", id: `${tl};item`, props: { properties: { "Primary text": "Hauptakte", Chevron: true } } }], { newId });
    expect(plan.warnings).toEqual([expect.stringMatching(/„Primary text“ an Item/)]);
  });

  it("gebundene Eigenschaft: keine Meldung", () => {
    const d = doc();
    d.nodes["title"] = { ...d.nodes["title"]!, propRefs: { characters: "pt#1" } };
    const plan = planOps(d, [{ op: "instance", component: "Tree item", parent: "screen", props: { properties: { "Primary text": "Hauptakte" } } }], { newId });
    expect(plan.warnings).toBeUndefined();
  });
});
