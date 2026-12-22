import { describe, expect, it } from "vitest";
import { clearOverrides, findByAddress, pushOverridesToMain, toggleInstanceFlag, type MoqliDocument, type Node } from "../src/index.ts";

// Welle 7.8: Auge und Schloss an Ebenen in Instanzen (Ebenenliste) als Override der äußersten Instanz
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (overrides: NonNullable<Node["component"]>["overrides"] = []): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("btn", "component", "0:1", { name: "Button" }), node("btn-t", "text", "btn", { name: "Label" }),
    node("btn-i", "rectangle", "btn", { name: "Icon", position: "b", visible: false }),
    node("bar", "component", "0:1", { name: "TopBar", position: "b" }),
    node("bar-b", "instance", "bar", { name: "Knopf", component: { componentId: "btn", overrides: [] } }),
    node("i", "instance", "0:1", { name: "Top Bar", position: "c", component: { componentId: "bar", overrides } }),
  ].map((n) => [n.id, n])),
});
const apply = (d: MoqliDocument, r: ReturnType<typeof toggleInstanceFlag>): MoqliDocument => {
  const inst = d.nodes[r!.instanceId]!;
  return { ...d, nodes: { ...d.nodes, [inst.id]: { ...inst, component: { ...inst.component!, overrides: r!.overrides } } } };
};

describe("Auge und Schloss in Instanzen", () => {
  it("blendet eine verschachtelte Ebene per Override aus; nochmal Klicken entfernt den Override wieder", () => {
    const d0 = docOf();
    const r1 = toggleInstanceFlag(d0, "i;bar-b/btn-t", "visible");
    expect(r1).toEqual({ instanceId: "i", overrides: [{ path: ["bar-b", "btn-t"], props: { visible: false } }] });
    const d1 = apply(d0, r1);
    expect(findByAddress(d1, "i;bar-b/btn-t")!.node.visible).toBe(false);
    const r2 = toggleInstanceFlag(d1, "i;bar-b/btn-t", "visible");
    expect(r2!.overrides).toEqual([]);
  });
  it("in der Komponente ausgeblendete Ebene: einblenden setzt visible: true", () => {
    const r = toggleInstanceFlag(docOf(), "i;bar-b/btn-i", "visible");
    expect(r!.overrides).toEqual([{ path: ["bar-b", "btn-i"], props: { visible: true } }]);
  });
  it("behält andere Overrides derselben Ebene", () => {
    const d = docOf([{ path: ["bar-b", "btn-t"], props: { opacity: 0.5, visible: false } }]);
    expect(toggleInstanceFlag(d, "i;bar-b/btn-t", "visible")!.overrides).toEqual([{ path: ["bar-b", "btn-t"], props: { opacity: 0.5 } }]);
  });
  it("Override, der dem Wert der Komponente entspricht, wird beim Umschalten zum Gegenteil", () => {
    const d = docOf([{ path: ["bar-b", "btn-t"], props: { visible: true } }]);
    expect(toggleInstanceFlag(d, "i;bar-b/btn-t", "visible")!.overrides).toEqual([{ path: ["bar-b", "btn-t"], props: { visible: false } }]);
  });
  it("sperrt per Override; die aufgelöste Ebene ist gesperrt, Zurücksetzen hebt es auf", () => {
    const d0 = docOf();
    const d1 = apply(d0, toggleInstanceFlag(d0, "i;bar-b", "locked"));
    expect(d1.nodes.i!.component!.overrides).toEqual([{ path: ["bar-b"], props: { locked: true } }]);
    expect(findByAddress(d1, "i;bar-b")!.node.locked).toBe(true);
    expect(findByAddress(d1, "i;bar-b/btn-t")!.node.locked).toBe(false);
    expect(clearOverrides(d1.nodes.i!.component!.overrides, ["bar-b"])).toEqual([]);
    expect(toggleInstanceFlag(d1, "i;bar-b", "locked")!.overrides).toEqual([]);
  });
  it("nur für Ebenen in Instanzen", () => {
    expect(toggleInstanceFlag(docOf(), "i", "visible")).toBeUndefined();
    expect(toggleInstanceFlag(docOf(), "i;fehlt", "visible")).toBeUndefined();
  });
  it("Übertragen auf die Hauptkomponente lässt die Sperre in der Instanz", () => {
    const d = docOf([{ path: ["bar-b"], props: { locked: true, name: "Knopf 2" } }]);
    const r = pushOverridesToMain(d, "i");
    if (typeof r === "string") throw new Error(r);
    expect(r.updated["bar-b"]).toEqual({ name: "Knopf 2" });
    expect(r.updated.i!.component!.overrides).toEqual([{ path: ["bar-b"], props: { locked: true } }]);
    expect(pushOverridesToMain(docOf([{ path: ["bar-b"], props: { locked: true } }]), "i")).toBeTypeOf("string");
  });
});
