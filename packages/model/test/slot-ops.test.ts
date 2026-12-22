import { describe, expect, it } from "vitest";
import { applyPlan, componentCatalog, planOps, resolveTree, type MoqliDocument, type Node } from "../src/index.ts";

// Slots über Befehle (B11): Slot-Eigenschaft anlegen, Inhalt je Instanz mit create/instance/clone/move einsetzen

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[]): MoqliDocument =>
  ({ modelVersion: 5, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {} });

/** Dialog-Hülle mit Titel und Inhaltsbereich (Auto Layout, vertikal, Abstand 8); ein Knopf zum Einsetzen */
const kit = () => docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("dlg", "component", "0:1", { name: "Dialog", size: { x: 400, y: 300 } }),
  node("titel", "rectangle", "dlg", { name: "Titel", size: { x: 400, y: 40 } }),
  node("body", "frame", "dlg", { name: "Inhalt", position: "b", transform: [1, 0, 0, 1, 16, 56], size: { x: 368, y: 200 },
    autoLayout: { direction: "vertical", spacing: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false } }),
  node("platz", "rectangle", "body", { name: "Platzhalter", size: { x: 368, y: 60 }, layoutChild: { grow: 0, alignSelf: "auto", absolute: false } }),
  node("knopf", "component", "0:1", { name: "Knopf", position: "b", size: { x: 80, y: 32 } }),
  node("f", "frame", "0:1", { name: "Screen", position: "c", size: { x: 800, y: 600 } }),
]);
let n = 0;
const newId = () => `x${++n}`;

describe("Slots über Befehle", () => {
  it("property type slot macht den Rahmen zum Slot; Inhalt per create und instance ersetzt den Standardinhalt", () => {
    const d = kit();
    const plan = planOps(d, [
      { op: "property", component: "dlg", name: "Inhalt", type: "slot", bind: "body" },
      { op: "instance", ref: "i", component: "Dialog", parent: "f" },
      { op: "create", ref: "t", type: "rectangle", parent: "$i", slot: "Inhalt", props: { name: "Feld", width: 200, height: 30 } },
      { op: "instance", ref: "k", component: "Knopf", parent: "$i", slot: "Inhalt" },
    ], { newId });
    const out = applyPlan(d, plan);
    const def = out.nodes["dlg"]!.componentProps!.find((x) => x.name === "Inhalt")!;
    expect(def.type).toBe("slot");
    expect(out.nodes["body"]!.propRefs?.slot).toBe(def.id);
    const t = out.nodes[plan.refs["t"]!]!, k = out.nodes[plan.refs["k"]!]!;
    expect([t.parentId, t.slotOf, k.slotOf]).toEqual([plan.refs["i"], def.id, def.id]);
    // Auto Layout des Slots: untereinander mit Abstand 8
    expect(k.transform[5]).toBe(t.transform[5] + 30 + 8);
    // aufgelöst: der Slot-Rahmen zeigt den eigenen Inhalt statt des Platzhalters
    const body = resolveTree(out, plan.refs["i"]!)!.children.find((c) => c.node.name === "Inhalt")!;
    expect(body.children.map((c) => c.node.name)).toEqual(["Feld", "Knopf"]);
    // Katalog nennt den Slot
    expect(componentCatalog(out).find((c) => c.name === "Dialog")!.props).toMatchObject({ Inhalt: expect.stringMatching(/^slot/) });
  });

  it("move in einen Slot und wieder heraus; clone ohne parent bleibt im Slot", () => {
    const d = kit();
    const p1 = planOps(d, [
      { op: "property", component: "dlg", name: "Inhalt", type: "slot", bind: "body" },
      { op: "instance", ref: "i", component: "Dialog", parent: "f" },
      { op: "create", ref: "r", type: "rectangle", parent: "f", props: { width: 50, height: 20 } },
      { op: "move", id: "$r", parent: "$i", slot: "Inhalt" },
      { op: "clone", ref: "c", id: "$r" },
    ], { newId });
    const out = applyPlan(d, p1);
    const pid = out.nodes["dlg"]!.componentProps![0]!.id;
    expect(out.nodes[p1.refs["r"]!]!.slotOf).toBe(pid);
    expect(out.nodes[p1.refs["c"]!]!.slotOf).toBe(pid);
    const p2 = planOps(out, [{ op: "move", id: p1.refs["r"]!, parent: "f" }], { newId });
    expect(applyPlan(out, p2).nodes[p1.refs["r"]!]!.slotOf).toBeUndefined();
  });

  it("Fehler: Instanz ohne slot, unbekannter Slot, Slot an Nicht-Rahmen", () => {
    const d = kit();
    const base = [{ op: "property" as const, component: "dlg", name: "Inhalt", type: "slot" as const, bind: "body" }, { op: "instance" as const, ref: "i", component: "Dialog", parent: "f" }];
    expect(() => planOps(d, [...base, { op: "create", type: "rectangle", parent: "$i" }], { newId })).toThrow(/Slot \(slot: „Inhalt“\)/);
    expect(() => planOps(d, [...base, { op: "create", type: "rectangle", parent: "$i", slot: "Fuß" }], { newId })).toThrow(/Slot Fuß gibt es an Dialog nicht \(vorhanden: Inhalt\)/);
    expect(() => planOps(d, [{ op: "property", component: "dlg", name: "X", type: "slot", bind: "titel" }], { newId })).toThrow(/Slots binden an Rahmen/);
  });
});
