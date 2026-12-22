import { describe, expect, it } from "vitest";
import {
  addVariantFromMenu, booleanVariantValues, buildChildIndex, createMultipleComponents, instancePatch, overriddenGroups, resetOverrideGroup,
  resolveTree, variantInfo, setOverride,
  type ComponentEdit, type MoqliDocument, type Node,
} from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const black = { type: "solid" as const, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const };

const make = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    card: node("card", "component", "p", "a", { name: "Karte", size: { x: 100, y: 60 }, transform: at(0, 0), componentProps: [{ id: "pb", name: "Icon", type: "boolean", default: true }], docs: { description: "Eine Karte" } }),
    cardBox: node("cardBox", "rectangle", "card", "a", { size: { x: 100, y: 60 } }),
    set: node("set", "component-set", "p", "b", { name: "Knopf", size: { x: 200, y: 100 }, transform: at(300, 0) }),
    v1: node("v1", "component", "set", "a", { name: "Größe=S" }),
    v2: node("v2", "component", "set", "b", { name: "Größe=L", transform: at(0, 40) }),
    r1: node("r1", "rectangle", "p", "c", { transform: at(0, 200) }),
    r2: node("r2", "frame", "p", "d", { transform: at(50, 200) }),
    inst: node("inst", "instance", "p", "e", { size: { x: 100, y: 60 }, transform: at(0, 400), component: { componentId: "card", overrides: [] } }),
  },
});

let k = 0;
const ids = () => `n${++k}`;
const apply = (doc: MoqliDocument, e: { created: Node[]; updated: Record<string, Partial<Node>> }): MoqliDocument => {
  const nodes = { ...doc.nodes };
  for (const n of e.created) nodes[n.id] = n;
  for (const [id, p] of Object.entries(e.updated)) {
    const n: Record<string, unknown> = { ...nodes[id]! };
    for (const [f, v] of Object.entries(p)) { if (v === undefined) delete n[f]; else n[f] = v; }
    nodes[id] = n as unknown as Node;
  }
  return { ...doc, nodes };
};

describe("„Variante“ im Eigenschaftsmenü (B5)", () => {
  it("macht aus einer einzelnen Komponente ein Set mit „Eigenschaft 1=Standard“, Eigenschaften wandern ans Set", () => {
    const doc = make();
    const r = addVariantFromMenu(doc, "card", buildChildIndex(doc), ids) as ComponentEdit;
    const set = r.created[0]!;
    expect(set).toMatchObject({ type: "component-set", name: "Karte", parentId: "p", componentProps: [{ id: "pb" }], docs: { description: "Eine Karte" } });
    const next = apply(doc, r);
    expect(next.nodes.card).toMatchObject({ parentId: set.id, name: "Eigenschaft 1=Standard" });
    expect(next.nodes.card!.componentProps).toBeUndefined();
    expect(next.nodes.card!.docs).toBeUndefined();
    expect(variantInfo(next, set.id)!.props).toEqual([{ name: "Eigenschaft 1", values: ["Standard"] }]);
    // bestehende Instanz behält ihre Eigenschaft (jetzt vom Set)
    expect(resolveTree(next, "inst")!.children.length).toBe(1);
    expect(r.select).toEqual([set.id]);
  });

  it("fügt im Set (bzw. an einer Variante) eine neue Varianteneigenschaft hinzu", () => {
    const doc = make();
    const r = addVariantFromMenu(doc, "v1", buildChildIndex(doc), ids) as ComponentEdit;
    expect(r.created).toEqual([]);
    expect(r.updated).toEqual({ v1: { name: "Größe=S, Eigenschaft 1=Standard" }, v2: { name: "Größe=L, Eigenschaft 1=Standard" } });
    const next = apply(doc, r);
    const again = addVariantFromMenu(next, "set", buildChildIndex(next), ids) as ComponentEdit;
    expect(again.updated.v1!.name).toBe("Größe=S, Eigenschaft 1=Standard, Eigenschaft 2=Standard");
  });

  it("lehnt Nicht-Komponenten ab", () => {
    const doc = make();
    expect(typeof addVariantFromMenu(doc, "r1", buildChildIndex(doc), ids)).toBe("string");
  });
});

describe("Mehrere Komponenten erstellen", () => {
  it("macht jede Ebene einzeln zur Komponente und überspringt, was nicht geht", () => {
    const doc = make();
    const r = createMultipleComponents(doc, ["r1", "r2", "card"], buildChildIndex(doc), ids);
    if (typeof r === "string") throw new Error(r);
    expect(r.skipped).toBe(1);
    expect(r.updated.r2).toEqual({ type: "component" });
    expect(r.created).toHaveLength(1);
    expect(r.created[0]).toMatchObject({ type: "component", name: "r1" });
    expect(r.updated.r1).toMatchObject({ parentId: r.created[0]!.id });
    expect(r.select).toEqual([r.created[0]!.id, "r2"]);
  });
  it("meldet, wenn keine Ebene Komponente werden kann", () => {
    const doc = make();
    expect(createMultipleComponents(doc, ["card"], buildChildIndex(doc), ids)).toBe("Die Auswahl enthält schon eine Komponente.");
  });
});

describe("Overrides in Instanzen: Mischmodus, Effekte, neue Kontur", () => {
  const withOv = (props: Record<string, unknown>) => {
    const doc = make();
    doc.nodes.inst = { ...doc.nodes.inst!, component: { componentId: "card", overrides: [{ path: ["cardBox"], props: props as never }] } };
    return doc;
  };
  const box = (doc: MoqliDocument) => resolveTree(doc, "inst")!.children[0]!.node;

  it("Mischmodus und Effekte überschreiben die Ebene", () => {
    const fx = [{ type: "layer-blur" as const, radius: 4, visible: true }];
    const n = box(withOv({ blendMode: "multiply", effects: fx }));
    expect(n.blendMode).toBe("multiply");
    expect(n.effects).toEqual(fx);
  });

  it("neue Kontur an einer Ebene ohne Kontur: ganzer Override, Stärke danach als strokeProps", () => {
    const doc = make();
    const resolved = box(doc);
    expect(resolved.stroke).toBeUndefined();
    const stroke = { paints: [black], weight: 1, align: "inside" as const, join: "miter" as const, cap: "none" as const };
    const ov = instancePatch(resolved, { stroke });
    expect(ov).toEqual({ stroke });
    const doc2 = withOv(ov);
    expect(box(doc2).stroke).toEqual(stroke);
    const ov2 = instancePatch(box(doc2), { stroke: { ...stroke, weight: 3 } }, ov);
    expect(ov2).toEqual({ strokeProps: { weight: 3 } });
    expect(box(withOv({ ...ov, ...ov2 })).stroke!.weight).toBe(3);
    expect(instancePatch(resolved, { blendMode: "screen" })).toEqual({ blendMode: "screen" });
  });

  it("Zurücksetzen je Eigenschaft: Gruppen nennen und einzeln entfernen", () => {
    let list = setOverride([], ["cardBox"], { fills: [black], strokeProps: { weight: 2 }, stroke: { paints: [black], weight: 1, align: "inside", join: "miter", cap: "none" }, blendMode: "multiply", locked: true });
    expect(overriddenGroups(list, ["cardBox"]).map((g) => g.id)).toEqual(["blendMode", "fills", "stroke"]);
    list = resetOverrideGroup(list, ["cardBox"], "stroke");
    expect(list[0]!.props).toEqual({ fills: [black], blendMode: "multiply", locked: true });
    list = resetOverrideGroup(resetOverrideGroup(list, ["cardBox"], "fills"), ["cardBox"], "blendMode");
    expect(list).toEqual([{ path: ["cardBox"], props: { locked: true } }]);
  });
});

describe("Boolean-Varianten als Schalter", () => {
  it("erkennt true/false, Ja/Nein, An/Aus in beliebiger Reihenfolge und Schreibweise", () => {
    expect(booleanVariantValues(["false", "true"])).toEqual({ on: "true", off: "false" });
    expect(booleanVariantValues(["Ja", "Nein"])).toEqual({ on: "Ja", off: "Nein" });
    expect(booleanVariantValues(["Aus", "An"])).toEqual({ on: "An", off: "Aus" });
    expect(booleanVariantValues(["True", "False"])).toEqual({ on: "True", off: "False" });
    expect(booleanVariantValues(["S", "L"])).toBeUndefined();
    expect(booleanVariantValues(["true", "false", "mixed"])).toBeUndefined();
    expect(booleanVariantValues(["true"])).toBeUndefined();
  });
});
