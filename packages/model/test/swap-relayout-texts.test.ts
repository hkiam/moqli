import { describe, expect, it } from "vitest";
import { applyPlan, findByAddress, planOps, type MoqliDocument, type Node } from "../src/index.ts";

// Variantenwechsel per Befehl: Texte unter der getauschten Instanz werden neu gesetzt – auch an Text-Eigenschaften
// gebundene Beschriftungen und Overrides innerer Komponenten (Designsystem-Seitennavigation: „Start“ nach Selected=No)

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 60, y: 14 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const style = { fontFamily: "Segoe UI", fontStyle: "Regular", fontSize: 10, textAlign: "center" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } };
const glyphs = (tag: string) => ({ glyphs: [{ pathId: tag, x: 0, y: 0, fontSize: 10 }], layoutSize: { x: 30, y: 14 } });
const label = (id: string, parent: string, bound: boolean) =>
  node(id, "text", parent, { name: "Label", text: { characters: "Text", autoResize: "none", style }, derived: { text: glyphs("Text") }, ...(bound ? { propRefs: { characters: "label#1" } } : {}) });
const doc = (bound: boolean): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("set", "component-set", "0:1", { name: "Nav tile" }),
    node("no", "component", "set", { name: "Selected=No", ...(bound ? { componentProps: [{ id: "label#1", name: "Label", type: "text", default: "Text" }] } : {}) }), label("no-l", "no", bound),
    node("yes", "component", "set", { name: "Selected=Yes", position: "b", ...(bound ? { componentProps: [{ id: "label#1", name: "Label", type: "text", default: "Text" }] } : {}) }), label("yes-l", "yes", bound),
    // Hub-Kachel: Yes-Kachel mit „Start“ – als Text-Eigenschaft bzw. als Override der Hub-Komponente
    node("hub", "component", "0:1", { name: "Hub tile", position: "b" }),
    node("hub-t", "instance", "hub", { name: "Nav tile", component: bound
      ? { componentId: "yes", overrides: [], props: { "label#1": "Start" } }
      : { componentId: "yes", overrides: [{ path: ["yes-l"], props: { text: { characters: "Start" } as never } }] },
      derived: { instance: [{ path: ["yes-l"], props: { derived: { text: glyphs("Start") } } }] } as never }),
    node("f", "frame", "0:1", { position: "c" }),
    node("i", "instance", "f", { component: { componentId: "hub", overrides: [] } }),
  ].map((n) => [n.id, n])),
});
let n = 0;
const newId = () => `x${++n}`;
const layoutText = (t: Node) => ({ size: t.size, derived: glyphs(t.text!.characters), paths: {} });

describe("Variantenwechsel setzt Texte der getauschten Instanz neu", () => {
  it.each([["Text-Eigenschaft", true], ["Override der inneren Komponente", false]])("%s", (_name, bound) => {
    const d = doc(bound);
    const out = applyPlan(d, planOps(d, [{ op: "update", id: "i;hub-t", props: { variant: { Selected: "No" } } }], { newId, layoutText }));
    const t = findByAddress(out, "i;hub-t/no-l")!.node;
    expect(t.text!.characters).toBe("Start");
    expect(t.derived?.text?.glyphs[0]!.pathId).toBe("Start");
  });
});
