import { describe, expect, it } from "vitest";
import { buildChildIndex, resolveTree, swapAlias, type MoqliDocument, type Node, type Paint } from "../src/index.ts";

// Instanztausch: Overrides an der Ebene des ursprünglichen Symbols (z. B. Farbe) gelten nach dem Tausch weiter – wie in Figma

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 24, y: 24 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[]): MoqliDocument =>
  ({ modelVersion: 5, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {} });
const solid = (r: number, g: number, b: number): Paint => ({ type: "solid", visible: true, opacity: 1, blendMode: "normal", color: { r, g, b, a: 1 } }) as Paint;
const grau = solid(0.14, 0.14, 0.14), blau = solid(0.07, 0.37, 0.64), rot = solid(1, 0, 0);

/**
 * Wie im Designsystem: Platzhalter und Postfach haben je eine Ebene „Shape“ (andere IDs); die Kachel färbt die Shape des
 * Platzhalters blau (Override an der Symbol-Instanz). Postfach hat zusätzlich einen Punkt, das Haus nennt seine Form „Vector“.
 */
const kit = () => docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("ph", "component", "0:1", { name: "Placeholder" }), node("ph-s", "vector", "ph", { name: "Shape", fills: [grau] }),
  node("post", "component", "0:1", { name: "Mail Inbox" }), node("post-s", "vector", "post", { name: "Shape", fills: [grau] }),
  node("post-dot", "ellipse", "post", { name: "Dot", position: "b", fills: [grau] }),
  node("haus", "component", "0:1", { name: "Home" }), node("haus-v", "vector", "haus", { name: "Vector", fills: [grau] }),
  node("kachel", "component", "0:1", { name: "Kachel", componentProps: [{ id: "sym#1", name: "Symbol", type: "instance-swap", default: "ph" }] }),
  node("k-icon", "instance", "kachel", { name: "Icon", component: { componentId: "ph", overrides: [{ path: ["ph-s"], props: { fills: [blau] } }] }, propRefs: { swap: "sym#1" } }),
  node("f", "frame", "0:1", { size: { x: 400, y: 400 } }),
]);
const shapeOf = (d: MoqliDocument, inst: string) => resolveTree(d, inst)!.children[0]!.children;

describe("Overrides bleiben beim Tausch erhalten", () => {
  it("Farbe der Kachel gilt für das getauschte Symbol (gleicher Ebenenname)", () => {
    const d = kit();
    d.nodes["i"] = node("i", "instance", "f", { component: { componentId: "kachel", overrides: [], props: { "sym#1": "post" } } });
    const [shape, dot] = shapeOf(d, "i");
    expect(shape!.node.id).toBe("post-s");
    expect(shape!.node.fills).toEqual([blau]);
    // Ebene ohne Gegenstück im Platzhalter behält ihre eigene Farbe
    expect(dot!.node.fills).toEqual([grau]);
  });

  it("einzige Ebene gleichen Typs gehört auch bei anderem Namen zusammen", () => {
    const d = kit();
    d.nodes["i"] = node("i", "instance", "f", { component: { componentId: "kachel", overrides: [], props: { "sym#1": "haus" } } });
    expect(shapeOf(d, "i")[0]!.node.fills).toEqual([blau]);
  });

  it("Tausch per Override und äußere Overrides an der alten Ebene", () => {
    const d = kit();
    // Override der Instanz an der Platzhalter-Shape (rot) schlägt die Kachel; Tausch per swapComponentId
    d.nodes["i"] = node("i", "instance", "f", { component: { componentId: "kachel", overrides: [
      { path: ["k-icon"], props: { swapComponentId: "post" } }, { path: ["k-icon", "ph-s"], props: { fills: [rot] } },
    ] } });
    expect(shapeOf(d, "i")[0]!.node.fills).toEqual([rot]);
  });

  it("ein Override an der neuen Ebene selbst hat Vorrang; Größe und Geometrie werden nicht übertragen", () => {
    const d = kit();
    d.nodes["k-icon"] = { ...d.nodes["k-icon"]!, component: { componentId: "ph", overrides: [{ path: ["ph-s"], props: { fills: [blau], size: { x: 5, y: 5 } } }] } };
    d.nodes["i"] = node("i", "instance", "f", { component: { componentId: "kachel", overrides: [{ path: ["k-icon", "post-s"], props: { fills: [rot] } }], props: { "sym#1": "post" } } });
    const s = shapeOf(d, "i")[0]!.node;
    expect(s.fills).toEqual([rot]);
    expect(s.size).toEqual({ x: 24, y: 24 });
  });

  it("ohne Tausch ändert sich nichts", () => {
    const d = kit();
    d.nodes["i"] = node("i", "instance", "f", { component: { componentId: "kachel", overrides: [] } });
    expect(shapeOf(d, "i")[0]!.node.fills).toEqual([blau]);
    expect(swapAlias(d, buildChildIndex(d), "post", "ph")).toEqual(new Map([["post-s", "ph-s"]]));
  });
});
