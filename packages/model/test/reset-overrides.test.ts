import { describe, expect, it } from "vitest";
import { applyPlan, planOps, resolveTree, type MoqliDocument, type Node } from "../src/index.ts";

// reset: Overrides per Befehl zurücksetzen (wie „Änderungen zurücksetzen“ in Figma) – an der Instanz alle, an „Instanz;Pfad“ nur dort

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 68, y: 56 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[]): MoqliDocument =>
  ({ modelVersion: 5, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {} });
const solid = (r: number, g: number, b: number) => ({ type: "solid", visible: true, opacity: 1, blendMode: "normal", color: { r, g, b, a: 1 } }) as Node["fills"][number];
const blau = solid(0, 0.4, 0.8);

/** Wie die Designsystem-Seitennavigation: Kachel-Set (Selected=No/Yes) mit Markierung; Navigation mit zwei Kacheln, die Auswahl ist mit Overrides nachgebaut */
const kit = () => docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("set", "component-set", "0:1", { name: "Nav tile" }),
  node("no", "component", "set", { name: "Selected=No" }), node("no-bar", "rectangle", "no", { name: "Active indicator", visible: false }),
  node("yes", "component", "set", { name: "Selected=Yes", position: "b" }), node("yes-bar", "rectangle", "yes", { name: "Active indicator", fills: [blau] }),
  node("nav", "component", "0:1", { name: "Sidenav", position: "b", size: { x: 68, y: 112 } }),
  node("t1", "instance", "nav", { name: "Start", component: { componentId: "yes", overrides: [] } }),
  node("t2", "instance", "nav", { name: "Postkörbe", position: "b", component: { componentId: "no", overrides: [] } }),
  node("f", "frame", "0:1", { position: "c", size: { x: 400, y: 400 } }),
  node("i", "instance", "f", { component: { componentId: "nav", overrides: [
    { path: ["t1", "yes-bar"], props: { visible: false } },
    { path: ["t2", "no-bar"], props: { visible: true, fills: [blau] } },
    { path: ["t2"], props: { opacity: 0.9 } },
  ] } }),
]);
let n = 0;
const newId = () => `x${++n}`;
const tiles = (d: MoqliDocument) => resolveTree(d, "i")!.children;

describe("reset: Overrides zurücksetzen", () => {
  it("an „Instanz;Pfad“ nur die Overrides dieser Ebene und darunter, danach Variante wählen", () => {
    const d = kit();
    const plan = planOps(d, [
      { op: "update", id: "i;Start", props: { reset: true, variant: { Selected: "No" } } },
      { op: "update", id: "i;Postkörbe", props: { reset: true, variant: { Selected: "Yes" } } },
    ], { newId });
    const out = applyPlan(d, plan);
    // nachgebaute Auswahl weg, echte Variante gesetzt
    expect(out.nodes["i"]!.component!.overrides.filter((o) => !("swapComponentId" in o.props))).toEqual([]);
    const [start, post] = tiles(out);
    expect(start!.node.component!.componentId).toBe("no");
    expect(post!.node.component!.componentId).toBe("yes");
    expect(post!.node.opacity).toBe(1);
    expect(post!.children[0]!.node.visible).toBe(true);
    expect(post!.children[0]!.node.fills).toEqual([blau]);
  });

  it("andere Ebenen behalten ihre Overrides", () => {
    const d = kit();
    const out = applyPlan(d, planOps(d, [{ op: "update", id: "i;Start", props: { reset: true } }], { newId }));
    expect(out.nodes["i"]!.component!.overrides.map((o) => o.path.join("/"))).toEqual(["t2/no-bar", "t2"]);
  });

  it("an der Instanz alle Overrides; auch in layers", () => {
    const d = kit();
    const all = applyPlan(d, planOps(d, [{ op: "update", id: "i", props: { reset: true } }], { newId }));
    expect(all.nodes["i"]!.component!.overrides).toEqual([]);
    const viaLayers = applyPlan(d, planOps(d, [{ op: "update", id: "i", props: { layers: { "Postkörbe": { reset: true } } } }], { newId }));
    expect(viaLayers.nodes["i"]!.component!.overrides.map((o) => o.path.join("/"))).toEqual(["t1/yes-bar"]);
  });

  it("reset an einer Ebene, die keine Instanz ist, ist ein Fehler", () => {
    const d = kit();
    expect(() => planOps(d, [{ op: "update", id: "f", props: { reset: true } }], { newId })).toThrow(/reset nur für Instanzen/);
  });
});
