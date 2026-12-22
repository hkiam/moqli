import { describe, expect, it } from "vitest";
import { applyPlan, findByAddress, planOps, type AutoLayout, type MoqliDocument, type Node } from "../src/index.ts";

// Tausch einer inneren Instanz (Instance-Swap-Eigenschaft): das Auto Layout folgt der neuen Komponente wie in Figma.
// Designsystem-Schaltfläche: Platzhalter-Symbol mit 2 px Innenabstand und „hug“; ein Fluent-Symbol ohne Auto Layout (20 × 20)
// wurde mit dem Innenabstand des Platzhalters 24 × 24 groß, die Schaltfläche 36 statt 32 px hoch.

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 20, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const hug = (pad: number): AutoLayout => ({
  direction: "horizontal", spacing: 6, padding: { top: pad, right: pad, bottom: pad, left: pad },
  primaryAlign: "center", counterAlign: "center", primarySizing: "hug", counterSizing: "hug", wrap: false,
});
const doc = (ownPadding?: number, stale = false): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    // Platzhalter: Auto Layout mit 2 px Innenabstand um eine 16-px-Form
    node("ph", "component", "0:1", { name: "Placeholder", autoLayout: hug(2) }),
    node("ph-s", "vector", "ph", { name: "Shape", size: { x: 16, y: 16 }, transform: [1, 0, 0, 1, 2, 2] }),
    // Fluent-Symbol: fester Rahmen 20 × 20, Form füllt ihn
    node("print", "component", "0:1", { name: "Print", position: "b" }),
    node("print-s", "vector", "print", { name: "Shape" }),
    node("big", "component", "0:1", { name: "Big", position: "e", size: { x: 24, y: 24 } }),
    node("big-s", "vector", "big", { name: "Shape", size: { x: 24, y: 24 } }),
    node("btn", "component", "0:1", { name: "Button", position: "c", size: { x: 60, y: 32 }, autoLayout: hug(6),
      componentProps: [{ id: "icon#1", name: "Icon", type: "instance-swap", default: "ph" }] }),
    node("btn-i", "instance", "btn", { name: "Placeholder", autoLayout: ownPadding === undefined ? hug(2) : hug(ownPadding),
      component: { componentId: "ph", overrides: [] }, propRefs: { swap: "icon#1" }, transform: [1, 0, 0, 1, 6, 6] }),
    node("f", "frame", "0:1", { position: "d", size: { x: 400, y: 100 } }),
    // stale: berechnete Größe aus einem früheren Tausch mit dem Innenabstand des Platzhalters (24 × 24)
    node("i", "instance", "f", { size: { x: 60, y: 32 }, autoLayout: hug(6), component: { componentId: "btn", overrides: [] },
      ...(stale ? { derived: { instance: [{ path: ["btn-i"], props: { size: { x: 24, y: 24 } } }] } as never } : {}) }),
    // Leiste mit der Schaltfläche darin (Tausch über einen inneren Pfad wie im Menüband)
    node("bar", "component", "0:1", { name: "Bar", position: "g", size: { x: 100, y: 44 }, autoLayout: hug(6) }),
    node("bar-b", "instance", "bar", { name: "Button", size: { x: 60, y: 32 }, autoLayout: hug(6), component: { componentId: "btn", overrides: [] } }),
    node("j", "instance", "f", { position: "e", size: { x: 100, y: 44 }, autoLayout: hug(6), component: { componentId: "bar", overrides: [] },
      ...(stale ? { derived: { instance: [{ path: ["bar-b", "btn-i"], props: { size: { x: 24, y: 24 } } }] } as never } : {}) }),
  ].map((n) => [n.id, n])),
});
let n = 0;
const newId = () => `x${++n}`;
const swap = (d: MoqliDocument, comp = "print", id = "i") => applyPlan(d, planOps(d, [{ op: "update", id, props: { properties: { Icon: { component: comp } } } }], { newId }));

describe("Tausch übernimmt das Auto Layout der neuen Komponente", () => {
  it("Symbol ohne Auto Layout bleibt 20 × 20, die Schaltfläche 32 hoch", () => {
    const out = swap(doc());
    const icon = findByAddress(out, "i;btn-i")!.node;
    expect(icon.component?.componentId).toBe("print");
    expect(icon.autoLayout).toBeUndefined();
    expect(icon.size).toEqual({ x: 20, y: 20 });
    expect(findByAddress(out, "i")!.node.size.y).toBe(32);
  });
  it("berechnete Größe aus einem früheren Tausch wird verworfen – oberste Instanz und innerer Pfad", () => {
    const top = swap(doc(undefined, true));
    expect(findByAddress(top, "i;btn-i")!.node.size).toEqual({ x: 20, y: 20 });
    expect(findByAddress(top, "i")!.node.size.y).toBe(32);
    const inner = swap(doc(undefined, true), "print", "j;bar-b");
    expect(findByAddress(inner, "j;bar-b/btn-i")!.node.size).toEqual({ x: 20, y: 20 });
    expect(findByAddress(inner, "j;bar-b")!.node.size.y).toBe(32);
  });
  it("neue Komponente mit anderer Größe: die Instanz übernimmt sie", () => {
    expect(findByAddress(swap(doc(), "big"), "i;btn-i")!.node.size).toEqual({ x: 24, y: 24 });
  });
  it("eigenes Auto Layout der inneren Instanz (abweichend von der Komponente) bleibt", () => {
    const icon = findByAddress(swap(doc(4)), "i;btn-i")!.node;
    expect(icon.autoLayout?.padding.top).toBe(4);
  });
});
