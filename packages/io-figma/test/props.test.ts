import { describe, expect, it } from "vitest";
import { findByAddress, resolveTree, type MoqliDocument, type Node } from "@moqli/model";
import { applyComponentProps } from "../src/props.ts";

const base = (id: string, type: Node["type"], parentId: string | null, figma: Record<string, unknown> = {}, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, ext: { figma: { overrideKey: id, ...figma } }, ...extra,
}) as Node;
const text = (characters: string) => ({ characters, autoResize: "none" as const, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 12, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } } });
const g = (s: number, l: number) => ({ sessionID: s, localID: l });

describe("Komponenten-Properties", () => {
  it("übernimmt Definitionen, Bindungen und Werte (auch verschachtelt)", () => {
    const nodes: Record<string, Node> = {
      "0:0": base("0:0", "document", null),
      "0:1": base("0:1", "page", "0:0"),
      // Komponente „Button“ mit Label (Text-Property 1:1) und Icon (Sichtbarkeit 1:2, Definition am Set 9:2)
      "c:1": base("c:1", "component", "0:1", { componentPropDefs: [{ id: g(1, 1), type: "TEXT", name: "Beschriftung", initialValue: { textValue: { characters: "Label" } } }, { id: g(1, 2), parentPropDefId: g(9, 2) }] }),
      "c:2": base("c:2", "text", "c:1", { componentPropRefs: [{ defID: g(1, 1), componentPropNodeField: "TEXT_DATA" }] }, { text: text("Label") }),
      "c:3": base("c:3", "vector", "c:1", { componentPropRefs: [{ defID: g(1, 2), componentPropNodeField: "VISIBLE" }] }),
      // Karte mit verschachteltem Button
      "k:1": base("k:1", "component", "0:1"),
      "k:2": base("k:2", "instance", "k:1", {}, { component: { componentId: "c:1", overrides: [] } }),
      // Instanzen auf der Seite
      "i:1": base("i:1", "instance", "0:1", { componentPropAssignments: [{ defID: g(1, 1), value: { textValue: { characters: "Speichern" } } }, { defID: g(9, 2), varValue: { value: { boolValue: false } } }] }, { component: { componentId: "c:1", overrides: [] } }),
      "i:2": base("i:2", "instance", "0:1", {}, { component: { componentId: "k:1", overrides: [] } }),
    };
    const n = applyComponentProps(nodes, [{ instanceId: "i:2", path: ["k:2"], assignments: [{ defID: g(1, 1), varValue: { value: { textDataValue: { characters: "Weiter" } } } }] }]);
    expect(n).toBe(3);
    const doc = { modelVersion: 1, name: "", rootId: "0:0", nodes, paths: {}, variables: {}, variableCollections: {}, assets: {} } as MoqliDocument;
    expect(findByAddress(doc, "i:1;c:2")?.node.text?.characters).toBe("Speichern");
    expect(findByAddress(doc, "i:1;c:3")?.node.visible).toBe(false);
    expect(findByAddress(doc, "i:2;k:2/c:2")?.node.text?.characters).toBe("Weiter");
    // Komponente selbst bleibt unverändert; Eigenschaften stehen im Modell
    expect(nodes["c:2"]!.text!.characters).toBe("Label");
    expect(nodes["c:1"]!.componentProps).toEqual([{ id: "1:1", name: "Beschriftung", type: "text", default: "Label" }]);
    expect(nodes["c:2"]!.propRefs).toEqual({ characters: "1:1" });
    expect(nodes["c:3"]!.propRefs).toEqual({ visible: "9:2" });
    expect(nodes["i:1"]!.component!.props).toEqual({ "1:1": "Speichern", "9:2": false });
    expect(nodes["i:2"]!.component!.overrides).toEqual([{ path: ["k:2"], props: { componentProps: { "1:1": "Weiter" } } }]);
    // Rohdaten werden nicht mehr mitgeschleppt
    expect(nodes["c:1"]!.ext!.figma!["componentPropDefs"]).toBeUndefined();
  });

  it("verbindet Slots über den Namen und übernimmt den Inhalt aus dem Halterahmen", () => {
    const slotVal = (s: number, l: number) => ({ dataType: "SLOT_CONTENT_ID", value: { slotContentIdValue: { guid: g(s, l) } } });
    const nodes: Record<string, Node> = {
      "0:0": base("0:0", "document", null),
      "0:1": base("0:1", "page", "0:0"),
      // Karte mit Slot „Inhalt“ (Standard: Platzhalter)
      "5:1": base("5:1", "component", "0:1", { componentPropDefs: [{ id: g(5, 9), type: "SLOT", name: "Inhalt" }] }),
      "5:2": base("5:2", "frame", "5:1", {}, { name: "Inhalt" }),
      "5:3": base("5:3", "rectangle", "5:2"),
      // Rahmen mit verschachtelter Karte
      "6:1": base("6:1", "component", "0:1"),
      "6:2": base("6:2", "instance", "6:1", {}, { component: { componentId: "5:1", overrides: [] } }),
      // Halterahmen (in Figma auf der internen Seite)
      "7:1": base("7:1", "frame", "0:1"),
      "7:2": base("7:2", "text", "7:1", {}, { text: text("Hallo") }),
      "8:1": base("8:1", "frame", "0:1"),
      "8:2": base("8:2", "text", "8:1", {}, { text: text("Innen") }),
      "i:1": base("i:1", "instance", "0:1", { componentPropAssignments: [{ defID: g(5, 9), varValue: slotVal(7, 1) }] }, { component: { componentId: "5:1", overrides: [] } }),
      "i:2": base("i:2", "instance", "0:1", {}, { component: { componentId: "6:1", overrides: [] } }),
    };
    applyComponentProps(nodes, [{ instanceId: "i:2", path: ["6:2"], assignments: [{ defID: g(5, 9), varValue: slotVal(8, 1) }] }]);
    const doc = { modelVersion: 1, name: "", rootId: "0:0", nodes, paths: {}, variables: {}, variableCollections: {}, assets: {} } as MoqliDocument;
    expect(nodes["5:1"]!.componentProps).toEqual([{ id: "5:9", name: "Inhalt", type: "slot", default: "" }]);
    expect(nodes["5:2"]!.propRefs).toEqual({ slot: "5:9" });
    // oberste Ebene: Kinder wandern in die Instanz, der Halter entfällt
    expect(nodes["7:1"]).toBeUndefined();
    expect(nodes["7:2"]).toMatchObject({ parentId: "i:1", slotOf: "5:9" });
    // verschachtelt: der Halter bleibt und ist der Wert der Eigenschaft
    expect(nodes["8:1"]).toBeDefined();
    expect(nodes["i:2"]!.component!.overrides).toEqual([{ path: ["6:2"], props: { componentProps: { "5:9": "8:1" } } }]);
    const tree = resolveTree(doc, "i:2")!;
    const slot = tree.children[0]!.children[0]!;
    expect(slot.children.map((c) => c.node.text?.characters)).toEqual(["Innen"]);
  });

  it("ordnet verwaiste Bindungen der passenden Eigenschaft der eigenen Komponente zu", () => {
    const nodes: Record<string, Node> = {
      "0:0": base("0:0", "document", null),
      "0:1": base("0:1", "page", "0:0"),
      "3:1": base("3:1", "component", "0:1", { componentPropDefs: [
        { id: g(2, 1), type: "BOOL", name: "Zurück anzeigen", initialValue: { boolValue: true } },
        { id: g(2, 2), type: "BOOL", name: "Aktionen", initialValue: { boolValue: true } },
        { id: g(2, 3), type: "TEXT", name: "Titel", initialValue: { textValue: { characters: "Überschrift" } } },
      ] }),
      // Bindungen zeigen auf IDs aus der Bibliothek (gibt es hier nicht)
      "3:2": base("3:2", "frame", "3:1", { componentPropRefs: [{ defID: g(99, 1), componentPropNodeField: "VISIBLE" }] }, { name: "Actions" }),
      "3:3": base("3:3", "frame", "3:1", { componentPropRefs: [{ defID: g(99, 2), componentPropNodeField: "VISIBLE" }] }, { name: "Back" }),
      "3:4": base("3:4", "text", "3:1", { componentPropRefs: [{ defID: g(99, 3), componentPropNodeField: "TEXT_DATA" }] }, { text: text("Überschrift") }),
    };
    applyComponentProps(nodes, []);
    expect(nodes["3:2"]!.propRefs).toEqual({ visible: "2:2" }); // „Actions“ ~ „Aktionen“
    expect(nodes["3:3"]!.propRefs).toEqual({ visible: "2:1" }); // per Ausschluss
    expect(nodes["3:4"]!.propRefs).toEqual({ characters: "2:3" }); // gleicher Standardtext
  });
});
