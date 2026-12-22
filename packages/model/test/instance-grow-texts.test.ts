import { describe, expect, it } from "vitest";
import { applyPlan, findByAddress, planOps, type AutoLayout, type MoqliDocument, type Node } from "../src/index.ts";

// Tabellenzelle (Designsystem „DataGrid cell“) mit Text-Eigenschaft, eingefügt mit „Füllen“: der Text wird mit der Breite
// gesetzt, die die Zelle nach dem Layout hat – nicht mit der Breite der Komponente (sonst endet er früh mit „…“)

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const al = (extra: Partial<AutoLayout> = {}): AutoLayout => ({
  direction: "horizontal", spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false, ...extra,
});
const style = { fontFamily: "Segoe UI", fontStyle: "Regular", fontSize: 12, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } };
const GROW = { grow: 1, alignSelf: "auto" as const, absolute: false };
// Glyphen merken sich die Breite, mit der gesetzt wurde
const glyphs = (chars: string, w: number) => ({ glyphs: [{ pathId: `${chars}@${w}`, x: 0, y: 0, fontSize: 12 }], layoutSize: { x: w, y: 16 } });
const layoutText = (t: Node) => ({ size: t.size, derived: glyphs(t.text!.characters, t.size.x), paths: {} });

const doc = (): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("cell", "component", "0:1", { size: { x: 200, y: 45 }, autoLayout: al(), componentProps: [{ id: "c#1", name: "Content", type: "text", default: "Content" }] }),
    node("cc", "frame", "cell", { size: { x: 200, y: 45 }, autoLayout: al(), layoutChild: GROW }),
    node("t", "text", "cc", { size: { x: 200, y: 16 }, layoutChild: GROW, propRefs: { characters: "c#1" }, text: { characters: "Content", autoResize: "none", style }, derived: { text: glyphs("Content", 200) } }),
    node("row", "frame", "0:1", { position: "b", size: { x: 600, y: 45 }, autoLayout: al() }),
  ].map((n) => [n.id, n])),
});
let n = 0;
const newId = () => `x${++n}`;

describe("Instanz mit „Füllen“: Texte mit der Breite nach dem Layout setzen", () => {
  it("zwei Zellen teilen sich 600 px – jeder Text ist mit 300 px gesetzt", () => {
    const d = doc();
    const ops = ["Mündlich am 03.02.", "bestritten"].map((v) => ({ op: "instance" as const, component: "cell", parent: "row", props: { properties: { Content: v }, layoutChild: { grow: 1 } } }));
    const plan = planOps(d, ops, { newId, layoutText });
    const out = applyPlan(d, plan);
    for (const id of Object.keys(out.nodes).filter((k) => out.nodes[k]!.parentId === "row")) {
      const t = findByAddress(out, `${id};cc/t`)!.node;
      expect(t.size.x).toBe(300);
      expect(t.derived?.text?.layoutSize.x).toBe(300);
    }
  });

  it("clone übernimmt props.layers (Text in der Kopie)", () => {
    const d = doc();
    const plan = planOps(d, [
      { op: "instance", component: "cell", parent: "row", ref: "a", props: { properties: { Content: "Zitat" } } },
      { op: "clone", id: "$a", ref: "b", parent: "row", props: { name: "Fundstelle", layers: { "cc/t": { text: "Fundstelle" } } } },
    ], { newId, layoutText });
    const out = applyPlan(d, plan);
    const b = plan.refs.b!;
    expect(out.nodes[b]!.name).toBe("Fundstelle");
    expect(findByAddress(out, `${b};cc/t`)!.node.text!.characters).toBe("Fundstelle");
  });
});
