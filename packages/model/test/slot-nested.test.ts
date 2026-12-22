import { describe, expect, it } from "vitest";
import { applyPlan, planOps, resolveTree, type MoqliDocument, type Node } from "../src/index.ts";

// Slots in verschachtelten Instanzen (wie Figma): Die App Shell enthält ein Navigation Panel mit Slot „Content“;
// eine Shell-Instanz füllt diesen Slot, ohne Panel oder Shell abzulösen
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const vertical = { direction: "vertical", spacing: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false } as const;
const kit = (): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("panel", "component", "0:1", { name: "Navigation Panel", size: { x: 300, y: 800 },
      componentProps: [{ id: "slot#1", name: "Content", type: "slot", default: "" }] }),
    node("panel-c", "frame", "panel", { name: "Content", propRefs: { slot: "slot#1" }, autoLayout: vertical, size: { x: 300, y: 760 }, transform: [1, 0, 0, 1, 0, 40] }),
    node("shell", "component", "0:1", { name: "App Shell", position: "b", size: { x: 1920, y: 1080 },
      componentProps: [{ id: "slot#2", name: "Content", type: "slot", default: "" }] }),
    node("shell-p", "instance", "shell", { name: "Navigation Panel", component: { componentId: "panel", overrides: [] } }),
    node("shell-c", "frame", "shell", { name: "content", position: "b", propRefs: { slot: "slot#2" } }),
    node("knoten", "component", "0:1", { name: "Tree item", position: "c", size: { x: 300, y: 32 } }),
    node("f", "frame", "0:1", { name: "Screen", position: "d", size: { x: 1920, y: 1080 } }),
    // Objektseite: Auto Layout, Inhalt gestreckt – breiter als der Slot
    node("page", "component", "0:1", { name: "Object Page", position: "e", size: { x: 400, y: 400 }, autoLayout: vertical }),
    node("page-col", "frame", "page", { name: "Colums", size: { x: 400, y: 400 }, layoutChild: { grow: 1, alignSelf: "stretch", absolute: false } }),
  ].map((n) => [n.id, n])),
});
let n = 0;
const newId = () => `x${++n}`;
const names = (d: MoqliDocument, inst: string) => {
  const panel = resolveTree(d, inst)!.children.find((c) => c.node.name === "Navigation Panel")!;
  return panel.children.find((c) => c.node.name === "Content")!.children.map((c) => c.node.name);
};

describe("Slots in verschachtelten Instanzen", () => {
  it("parent als Adresse der inneren Instanz: Inhalt landet im Slot des Panels, Auto Layout des Slots gilt", () => {
    const d = kit();
    const plan = planOps(d, [
      { op: "instance", ref: "s", component: "App Shell", parent: "f" },
      { op: "instance", ref: "a", component: "Tree item", parent: "$s;shell-p", slot: "Content", props: { name: "Hauptakte" } },
      { op: "instance", ref: "b", component: "Tree item", parent: "$s;shell-p", slot: "Content", props: { name: "Beiakten" } },
    ], { newId });
    const out = applyPlan(d, plan);
    const a = out.nodes[plan.refs.a!]!, b = out.nodes[plan.refs.b!]!;
    expect([a.parentId, a.slotOf]).toEqual([plan.refs.s, "shell-p|slot#1"]);
    expect(b.transform[5]).toBe(a.transform[5] + 32 + 4);
    expect(names(out, plan.refs.s!)).toEqual(["Hauptakte", "Beiakten"]);
    // der eigene Slot der Shell bleibt davon unberührt
    expect(resolveTree(out, plan.refs.s!)!.children.find((c) => c.node.name === "content")!.children).toEqual([]);
  });
  it("slot als „pfad|Name“ und Fehler mit Hinweis", () => {
    const d = kit();
    const plan = planOps(d, [
      { op: "instance", ref: "s", component: "App Shell", parent: "f" },
      { op: "create", ref: "t", type: "text", parent: "$s", slot: "shell-p|Content", props: { name: "Titel", text: "Akte" } },
    ], { newId });
    expect(names(applyPlan(d, plan), plan.refs.s!)).toEqual(["Titel"]);
    const pre = applyPlan(d, planOps(d, [{ op: "instance", ref: "s", component: "App Shell", parent: "f" }], { newId: () => "s1" }));
    expect(() => planOps(pre, [{ op: "create", type: "text", parent: "s1;shell-p" }], { newId })).toThrow(/slot angeben/);
    expect(() => planOps(pre, [{ op: "create", type: "text", parent: "s1;shell-p", slot: "Gibtsnicht" }], { newId })).toThrow(/vorhanden: Content/);
  });
  it("Instanz im Slot, die ihn füllt: Innenleben folgt der neuen Größe", () => {
    const d = kit();
    const plan = planOps(d, [
      { op: "instance", ref: "s", component: "App Shell", parent: "f" },
      { op: "instance", ref: "p", component: "Object Page", parent: "$s;shell-p", slot: "Content", props: { layoutChild: { grow: 1, alignSelf: "stretch" } } },
    ], { newId });
    const out = applyPlan(d, plan);
    expect(out.nodes[plan.refs.p!]!.size).toEqual({ x: 300, y: 760 });
    const col = resolveTree(out, plan.refs.p!)!.children.find((c) => c.node.name === "Colums")!;
    expect(col.node.size).toEqual({ x: 300, y: 760 });
  });
});
