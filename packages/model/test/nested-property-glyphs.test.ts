import { describe, expect, it } from "vitest";
import { applyPlan, findByAddress, planOps, type AutoLayout, type MoqliDocument, type Node } from "../src/index.ts";

// Eigenschaft einer verschachtelten Instanz setzen (Designsystem „Viewer“ → „AnnotationCard“, Eigenschaft „Title“):
// der gebundene Text bekommt neue Glyphen – sonst zeichnet der Renderer weiter den alten Text

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const al = (extra: Partial<AutoLayout> = {}): AutoLayout => ({
  direction: "vertical", spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false, ...extra,
});
const style = { fontFamily: "Segoe UI", fontStyle: "Regular", fontSize: 12, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } };
const glyphs = (chars: string) => ({ glyphs: [{ pathId: chars, x: 0, y: 0, fontSize: 12 }], layoutSize: { x: 200, y: 16 } });
const layoutText = (t: Node) => ({ size: t.size, derived: glyphs(t.text!.characters), paths: {} });

const doc = (): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("card", "component", "0:1", { size: { x: 200, y: 40 }, autoLayout: al(), componentProps: [{ id: "t#1", name: "Title", type: "text", default: "Notiz" }] }),
    node("title", "text", "card", { size: { x: 200, y: 16 }, propRefs: { characters: "t#1" }, text: { characters: "Notiz", autoResize: "none", style }, derived: { text: glyphs("Notiz") } }),
    node("viewer", "component", "0:1", { position: "b", size: { x: 200, y: 40 }, autoLayout: al() }),
    node("ci", "instance", "viewer", { size: { x: 200, y: 40 }, component: { componentId: "card", overrides: [], props: {} } }),
    node("v1", "instance", "0:1", { position: "c", size: { x: 200, y: 40 }, component: { componentId: "viewer", overrides: [], props: {} } }),
  ].map((n) => [n.id, n])),
});
let n = 0;
const newId = () => `x${++n}`;

describe("Eigenschaft einer verschachtelten Instanz", () => {
  it("setzt den gebundenen Text mit neuen Glyphen", () => {
    const d = doc();
    const plan = planOps(d, [{ op: "update", id: "v1;ci", props: { properties: { Title: "Notiz · Dr. Berger" } } }], { newId, layoutText });
    const out = applyPlan(d, plan);
    const t = findByAddress(out, "v1;ci/title")!.node;
    expect(t.text!.characters).toBe("Notiz · Dr. Berger");
    expect(t.derived?.text?.glyphs[0]!.pathId).toBe("Notiz · Dr. Berger");
  });
});
