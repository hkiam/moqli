import { describe, expect, it } from "vitest";
import { buildChildIndex, detachInstance, fillSlot, findSlotFrame, layoutSlot, resolveTree, slotDefs, touchedSlots, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const al = { direction: "vertical", spacing: 8, padding: { top: 4, right: 4, bottom: 4, left: 4 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed" } as NonNullable<Node["autoLayout"]>;

// Karte mit Kopf und Slot „Inhalt“ (Standard: ein Platzhalter), eine Instanz auf dem Bildschirm
const make = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    card: node("card", "component", "p", "a", { size: { x: 200, y: 200 }, componentProps: [{ id: "body", name: "Inhalt", type: "slot", default: "" }] }),
    head: node("head", "text", "card", "a", { size: { x: 200, y: 20 } }),
    slot: node("slot", "frame", "card", "b", { transform: at(0, 30), size: { x: 200, y: 170 }, autoLayout: al, propRefs: { slot: "body" } }),
    ph: node("ph", "rectangle", "slot", "a", { transform: at(4, 4) }),
    screen: node("screen", "frame", "p", "b", { size: { x: 800, y: 600 } }),
    inst: node("inst", "instance", "screen", "a", { transform: at(50, 50), size: { x: 200, y: 200 }, component: { componentId: "card", overrides: [] } }),
  },
} as unknown as MoqliDocument);

const apply = (doc: MoqliDocument, r: { insert: Node[]; remove: string[]; update: Record<string, Partial<Node>> }) => {
  const nodes = { ...doc.nodes };
  for (const id of r.remove) delete nodes[id];
  for (const n of r.insert) nodes[n.id] = n;
  for (const [id, p] of Object.entries(r.update)) nodes[id] = { ...nodes[id]!, ...p };
  return { ...doc, nodes };
};

describe("Slots", () => {
  it("zeigt den Standardinhalt, bis die Instanz eigenen bekommt", () => {
    const doc = make();
    expect(slotDefs(doc, "inst").map((d) => d.name)).toEqual(["Inhalt"]);
    const before = resolveTree(doc, "inst")!;
    expect(before.children[1]!.children.map((c) => c.address)).toEqual(["inst;slot/ph"]);
    expect(findSlotFrame(doc, "inst", "body")!.address).toBe("inst;slot");

    const r = fillSlot(doc, "inst", "body", [node("a", "rectangle", null, "a", { transform: at(300, 300), size: { x: 50, y: 20 } }), node("b", "ellipse", null, "b", { transform: at(300, 340), size: { x: 30, y: 30 } })]);
    if (typeof r === "string") throw new Error(r);
    const d2 = apply(doc, r);
    expect(d2.nodes.a).toMatchObject({ parentId: "inst", slotOf: "body" });
    // Auto Layout des Slots: Innenabstand 4, Abstand 8
    expect(d2.nodes.a!.transform.slice(4)).toEqual([4, 4]);
    expect(d2.nodes.b!.transform.slice(4)).toEqual([4, 32]);
    const tree = resolveTree(d2, "inst")!;
    expect(tree.children[1]!.children.map((c) => c.address)).toEqual(["a", "b"]); // echte Knoten, eigene Adressen
    expect(touchedSlots(d2, ["b", "screen"])).toEqual([{ instanceId: "inst", propId: "body" }]);

    // Größe ändern → neu legen
    const d3 = { ...d2, nodes: { ...d2.nodes, a: { ...d2.nodes.a!, size: { x: 50, y: 40 } } } };
    expect(layoutSlot(d3, "inst", "body")).toEqual({ b: { transform: [1, 0, 0, 1, 4, 52] } });

    // Ersetzen
    const r2 = fillSlot(d2, "inst", "body", [node("c", "rectangle", null, "a")], { replace: true });
    if (typeof r2 === "string") throw new Error(r2);
    expect(r2.remove.sort()).toEqual(["a", "b"]);
  });

  it("Ablösen nimmt den Slot-Inhalt mit", () => {
    const doc = make();
    const r = fillSlot(doc, "inst", "body", [node("a", "rectangle", null, "a")]);
    if (typeof r === "string") throw new Error(r);
    const d2 = apply(doc, r);
    let k = 0;
    const e = detachInstance(d2, "inst", buildChildIndex(d2), () => `n${++k}`);
    if (typeof e === "string") throw new Error(e);
    const slotCopy = e.created.find((n) => n.name === "slot")!;
    expect(e.updated.a).toMatchObject({ parentId: slotCopy.id, slotOf: undefined });
    expect(e.created.some((n) => n.name === "ph")).toBe(false);
  });
});
