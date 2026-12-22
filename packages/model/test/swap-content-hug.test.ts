import { describe, expect, it } from "vitest";
import { applyPlan, planOps, resolveTree, type AutoLayout, type MoqliDocument, type Node, type ResolvedNode } from "../src/index.ts";

// Wie der Designsystem-Dialog in der App Shell: der Dialog umschließt seinen Inhalt (Höhe „Hug“), der Inhalt ist ein Instance-Swap
// („Content swap“) und gestreckt. Wird der Inhalt per Eigenschaft getauscht, muss er die Breite des Dialogs behalten und
// die Höhe der neuen Komponente bekommen – und der Dialog wächst mit.
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const al = (direction: "horizontal" | "vertical", extra: Partial<AutoLayout> = {}): AutoLayout => ({
  direction, spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false, ...extra,
});
const stretch = { grow: 0, alignSelf: "stretch" as const, absolute: false };
const doc = (): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("ph", "component", "0:1", { name: "Placeholder", size: { x: 552, y: 40 } }),
    node("big", "component", "0:1", { name: "Inhalt groß", position: "b", size: { x: 552, y: 300 }, autoLayout: al("vertical", { primarySizing: "hug" }) }),
    node("big-a", "frame", "big", { name: "Zeile", size: { x: 552, y: 300 }, layoutChild: stretch }),
    node("dlg", "component", "0:1", { name: "Dialog", position: "c", size: { x: 600, y: 120 }, autoLayout: al("vertical", { spacing: 8, padding: { top: 24, right: 24, bottom: 24, left: 24 }, primarySizing: "hug" }),
      componentProps: [{ id: "c#1", name: "Content swap", type: "instance-swap", default: "ph" }] }),
    node("dlg-h", "frame", "dlg", { name: "Header", size: { x: 552, y: 24 }, layoutChild: stretch }),
    node("dlg-c", "instance", "dlg", { name: "Content", position: "b", size: { x: 552, y: 40 }, layoutChild: stretch, component: { componentId: "ph", overrides: [] }, propRefs: { swap: "c#1" } }),
    node("shell", "component", "0:1", { name: "Shell", position: "d", size: { x: 1200, y: 800 } }),
    node("shell-o", "frame", "shell", { name: "Overlay", size: { x: 1200, y: 800 }, autoLayout: al("vertical", { primaryAlign: "center", counterAlign: "center" }) }),
    node("shell-d", "instance", "shell-o", { name: "Dialog", size: { x: 600, y: 120 }, autoLayout: al("vertical", { spacing: 8, padding: { top: 24, right: 24, bottom: 24, left: 24 }, primarySizing: "hug" }), component: { componentId: "dlg", overrides: [] } }),
    node("f", "frame", "0:1", { position: "e", size: { x: 1200, y: 800 } }),
  ].map((n) => [n.id, n])),
});
const find = (r: ResolvedNode, name: string): ResolvedNode | undefined => r.node.name === name ? r : r.children.map((c) => find(c, name)).find(Boolean);

// Wie im Designsystem: App Shell → dialog-overlay (Instanz von „DialogApp“) → Dialog, dessen Inhalt in DialogApp schon auf
// „Box“ (53 px hoch) getauscht ist; der Client tauscht ihn erneut
const deep = (): MoqliDocument => {
  const d = doc();
  const add = (x: Node) => { d.nodes[x.id] = x; };
  add(node("box", "component", "0:1", { name: "Box", position: "g", size: { x: 300, y: 53 }, autoLayout: al("vertical", { primarySizing: "hug" }) }));
  add(node("box-a", "frame", "box", { name: "BoxZeile", size: { x: 300, y: 53 } }));
  add(node("dlgapp", "component", "0:1", { name: "DialogApp", position: "h", size: { x: 1200, y: 800 }, autoLayout: al("vertical") }));
  add(node("dlgapp-d", "instance", "dlgapp", { name: "Dialog", size: { x: 600, y: 181 }, transform: [1, 0, 0, 1, 300, 309.5], layoutChild: { grow: 0, alignSelf: "auto", absolute: true }, constraints: { horizontal: "center", vertical: "center" }, autoLayout: al("vertical", { spacing: 8, padding: { top: 24, right: 24, bottom: 24, left: 24 }, primarySizing: "hug" }),
    component: { componentId: "dlg", props: { "c#1": "box" }, overrides: [{ path: ["dlg-c"], props: { size: { x: 552, y: 53 } } }] } }));
  add(node("app", "component", "0:1", { name: "App", position: "i", size: { x: 1200, y: 800 } }));
  add(node("app-o", "instance", "app", { name: "dialog-overlay", size: { x: 1200, y: 800 }, component: { componentId: "dlgapp", overrides: [] },
    // vorberechnete Größen aus dem Figma-Import
    derived: { instance: [{ path: ["dlgapp-d"], props: { size: { x: 600, y: 181 } } }, { path: ["dlgapp-d", "dlg-c"], props: { size: { x: 552, y: 53 } } }] } }));
  return d;
};

describe("Content swap im umschließenden Dialog", () => {
  it("drei Ebenen (App → DialogApp → Dialog), Inhalt dort schon getauscht", () => {
    let n = 0;
    const d = deep();
    const p1 = planOps(d, [{ op: "instance", ref: "a", component: "App", parent: "f" }], { newId: () => `x${++n}` });
    const d1 = applyPlan(d, p1);
    const a = p1.refs.a!;
    expect(find(resolveTree(d1, a)!, "Content")!.node.size).toEqual({ x: 552, y: 53 });
    const d2 = applyPlan(d1, planOps(d1, [{ op: "update", id: `${a};app-o/dlgapp-d`, props: { properties: { "Content swap": "big" } } }], { newId: () => `y${++n}` }));
    const tree = resolveTree(d2, a)!;
    expect(find(tree, "Content")!.node.component?.componentId).toBe("big");
    expect(find(tree, "Content")!.node.size).toEqual({ x: 552, y: 300 });
    expect(find(tree, "Dialog")!.node.size.y).toBe(380);
  });

  const setup = () => {
    let n = 0;
    const d = doc();
    const p1 = planOps(d, [{ op: "instance", ref: "s", component: "Shell", parent: "f" }], { newId: () => `x${++n}` });
    return { d: applyPlan(d, p1), s: p1.refs.s!, next: () => `y${++n}` };
  };

  it("breiterer Dialog (Breite überschrieben) bleibt mittig im Overlay", () => {
    let n = 0;
    const d = deep();
    const p1 = planOps(d, [{ op: "instance", ref: "a", component: "App", parent: "f" }], { newId: () => `x${++n}` });
    const d1 = applyPlan(d, p1);
    const a = p1.refs.a!;
    const d2 = applyPlan(d1, planOps(d1, [{ op: "update", id: `${a};app-o/dlgapp-d`, props: { width: 1000 } }], { newId: () => `y${++n}` }));
    const dlg = find(resolveTree(d2, a)!, "Dialog")!.node;
    expect(dlg.size.x).toBe(1000);
    // (1200 − 1000) / 2
    expect(dlg.transform[4]).toBe(100);
    // Inhalt streckt mit: 1000 − 2 × 24
    expect(find(resolveTree(d2, a)!, "Content")!.node.size.x).toBe(952);
  });

  it("in der Shell: Inhalt mit Breite des Dialogs und Höhe der neuen Komponente, Dialog wächst", () => {
    const { d, s, next } = setup();
    const d2 = applyPlan(d, planOps(d, [{ op: "update", id: `${s};shell-o/shell-d`, props: { properties: { "Content swap": "big" } } }], { newId: next }));
    const tree = resolveTree(d2, s)!;
    const content = find(tree, "Content")!;
    expect(content.node.component?.componentId).toBe("big");
    expect(content.node.size).toEqual({ x: 552, y: 300 });
    // 24 + 24 (Kopf) + 8 + 300 + 24
    expect(find(tree, "Dialog")!.node.size.y).toBe(380);
  });

  it("in der Shell über die Adresse mit Pfad durch das Overlay (layers)", () => {
    const { d, s, next } = setup();
    const d2 = applyPlan(d, planOps(d, [{ op: "update", id: s, props: { layers: { "shell-o/shell-d": { properties: { "Content swap": "big" } } } } }], { newId: next }));
    const tree = resolveTree(d2, s)!;
    expect(find(tree, "Content")!.node.size).toEqual({ x: 552, y: 300 });
    expect(find(tree, "Dialog")!.node.size.y).toBe(380);
  });

  it("aufgezogener Platzhalter (wie im Designsystem: 250×44 auf 552×120) – umschließender Inhalt bekommt seine Höhe", () => {
    const { d, s, next } = setup();
    d.nodes["ph"] = { ...d.nodes["ph"]!, size: { x: 250, y: 44 } };
    d.nodes["dlg-c"] = { ...d.nodes["dlg-c"]!, size: { x: 552, y: 120 } };
    const d2 = applyPlan(d, planOps(d, [{ op: "update", id: `${s};shell-o/shell-d`, props: { properties: { "Content swap": "big" } } }], { newId: next }));
    const tree = resolveTree(d2, s)!;
    expect(find(tree, "Content")!.node.size).toEqual({ x: 552, y: 300 });
    expect(find(tree, "Dialog")!.node.size.y).toBe(380);
    // direkter Tausch der Ebene ebenso
    const d3 = applyPlan(d, planOps(d, [{ op: "update", id: `${s};shell-o/shell-d/dlg-c`, props: { swap: "big" } }], { newId: next }));
    const t3 = resolveTree(d3, s)!;
    expect(find(t3, "Content")!.node.size).toEqual({ x: 552, y: 300 });
    expect(find(t3, "Dialog")!.node.size.y).toBe(380);
  });

  it("verkleinertes Symbol ohne Auto-Layout behält seine Größe", () => {
    const { d, s, next } = setup();
    d.nodes["ph"] = { ...d.nodes["ph"]!, size: { x: 24, y: 24 } };
    d.nodes["ic"] = { ...d.nodes["ph"]!, id: "ic", name: "Icon", position: "f" };
    d.nodes["dlg-h-i"] = { ...d.nodes["dlg-c"]!, id: "dlg-h-i", name: "HeaderIcon", parentId: "dlg-h", size: { x: 20, y: 20 }, layoutChild: undefined, propRefs: undefined };
    const d2 = applyPlan(d, planOps(d, [{ op: "update", id: `${s};shell-o/shell-d/dlg-h/dlg-h-i`, props: { swap: "ic" } }], { newId: next }));
    expect(find(resolveTree(d2, s)!, "HeaderIcon")!.node.size).toEqual({ x: 20, y: 20 });
  });

  it("Größen-Override der Shell am Platzhalter (Figma-Import) hält den getauschten Inhalt nicht klein", () => {
    const { d, s, next } = setup();
    d.nodes["shell-d"] = { ...d.nodes["shell-d"]!, size: { x: 600, y: 181 }, component: { componentId: "dlg", overrides: [{ path: ["dlg-c"], props: { size: { x: 552, y: 53 } } }] } };
    const d2 = applyPlan(d, planOps(d, [{ op: "update", id: `${s};shell-o/shell-d`, props: { properties: { "Content swap": "big" } } }], { newId: next }));
    const tree = resolveTree(d2, s)!;
    expect(find(tree, "Content")!.node.size).toEqual({ x: 552, y: 300 });
    expect(find(tree, "Dialog")!.node.size.y).toBe(380);
  });

  it("verborgenes Overlay im selben Satz eingeblendet (wie Dialog 10)", () => {
    const { d, s, next } = setup();
    const shellO = d.nodes["shell-o"]!;
    d.nodes["shell-o"] = { ...shellO, visible: false };
    const d0 = applyPlan(d, planOps(d, [{ op: "instance", ref: "s2", component: "Shell", parent: "f" }], { newId: next }));
    const s2 = Object.values(d0.nodes).filter((x) => x.type === "instance" && x.parentId === "f").map((x) => x.id).find((x) => x !== s)!;
    const d2 = applyPlan(d0, planOps(d0, [
      { op: "update", id: `${s2};shell-o`, props: { visible: true } },
      { op: "update", id: `${s2};shell-o/shell-d`, props: { properties: { "Content swap": "big" } } },
    ], { newId: next }));
    const tree = resolveTree(d2, s2)!;
    expect(find(tree, "Content")!.node.size).toEqual({ x: 552, y: 300 });
    expect(find(tree, "Dialog")!.node.size.y).toBe(380);
  });

  it("schmalerer Inhalt wird auf die Breite des Dialogs gestreckt", () => {
    const { d, s, next } = setup();
    d.nodes["big"] = { ...d.nodes["big"]!, size: { x: 300, y: 300 } };
    d.nodes["big-a"] = { ...d.nodes["big-a"]!, size: { x: 300, y: 300 } };
    const d2 = applyPlan(d, planOps(d, [{ op: "update", id: `${s};shell-o/shell-d`, props: { properties: { "Content swap": "big" } } }], { newId: next }));
    const tree = resolveTree(d2, s)!;
    expect(find(tree, "Content")!.node.size).toEqual({ x: 552, y: 300 });
    expect(find(tree, "Zeile")!.node.size.x).toBe(552);
    expect(find(tree, "Dialog")!.node.size.y).toBe(380);
  });

  it("Dialog als eigene Instanz: Eigenschaft tauscht und Dialog wächst", () => {
    let n = 0;
    const d = doc();
    const p1 = planOps(d, [{ op: "instance", ref: "dl", component: "Dialog", parent: "f" }], { newId: () => `x${++n}` });
    const d1 = applyPlan(d, p1);
    const dl = p1.refs.dl!;
    const d2 = applyPlan(d1, planOps(d1, [{ op: "update", id: dl, props: { properties: { "Content swap": "big" } } }], { newId: () => `y${++n}` }));
    const tree = resolveTree(d2, dl)!;
    expect(find(tree, "Content")!.node.size).toEqual({ x: 552, y: 300 });
    expect(d2.nodes[dl]!.size.y).toBe(380);
  });
});
