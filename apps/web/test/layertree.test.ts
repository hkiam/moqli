import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { instanceChildren, overrideMarks, pathOf, revealAddresses, revealKeys, scrollToShow } from "../src/layertree.ts";

// Ebenenliste: Instanzen aufklappen (Rückmeldung „Komponenten nicht einsehbar“), Overrides markieren,
// Auswahl in Instanzen aufklappen („Markierung im Baum bei Doppelklick in der Vorschau“)
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const doc: MoqliDocument = {
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("btn", "component", "0:1", { name: "Button" }), node("btn-t", "text", "btn", { name: "Label", position: "a" }),
    node("bar", "component", "0:1", { name: "TopBar" }),
    node("bar-l", "frame", "bar", { name: "nav-left", position: "a" }), node("bar-b", "instance", "bar-l", { name: "Knopf", component: { componentId: "btn", overrides: [] } }),
    node("bar-x", "frame", "bar", { name: "versteckt", position: "b", visible: false }),
    node("i", "instance", "0:1", { name: "Top Bar", component: { componentId: "bar", overrides: [
      { path: ["bar-l", "bar-b", "btn-t"], props: { text: { characters: "Beispiel-Client" } as never } },
      { path: ["bar-x"], props: { visible: true, derived: {} as never } },
      { path: ["bar-l"], props: { derived: {} as never } },
    ] } }),
  ].map((n) => [n.id, n])),
};

describe("Ebenenliste: Instanzen", () => {
  it("zeigt den Inhalt einer Instanz mit Adressen, auch verschachtelt und ausgeblendet", () => {
    const kids = instanceChildren(doc, "i", buildChildIndex(doc));
    expect(kids.map((k) => k.address)).toEqual(["i;bar-l", "i;bar-x"]);
    expect(kids[0]!.children[0]!.address).toBe("i;bar-l/bar-b");
    expect(kids[0]!.children[0]!.children[0]!.address).toBe("i;bar-l/bar-b/btn-t");
  });
  it("markiert eigene Overrides mit Feldern und die Ebenen darüber; berechnete Werte zählen nicht", () => {
    const m = overrideMarks(doc.nodes.i);
    expect(m.own.get("bar-l/bar-b/btn-t")).toEqual(["Text"]);
    expect(m.own.get("bar-x")).toEqual(["Sichtbarkeit"]);
    expect(m.own.has("bar-l")).toBe(false);
    expect([...m.below].sort()).toEqual(["", "bar-l", "bar-l/bar-b"]);
    expect(pathOf("i;bar-l/bar-b")).toBe("bar-l/bar-b");
  });
  it("klappt den Weg zu einer gewählten Ebene in einer Instanz auf", () => {
    expect(revealAddresses("i;bar-l/bar-b/btn-t")).toEqual(["i", "i;bar-l", "i;bar-l/bar-b"]);
    expect(revealAddresses("i")).toEqual([]);
  });
  it("klappt Vorfahren und Instanzweg auf, auch für Ebenen auf der Seite und bei fehlenden Vorfahren (Hülle)", () => {
    expect(revealKeys(doc, "i;bar-l/bar-b/btn-t", "0:1")).toEqual(["i", "i;bar-l", "i;bar-l/bar-b"]);
    expect(revealKeys(doc, "bar-b", "0:1")).toEqual(["bar", "bar-l"]);
    expect(revealKeys(doc, "bar", "0:1")).toEqual([]);
    // Vorfahre noch nicht geladen: der Weg endet dort (die Liste versucht es nach dem Nachladen erneut)
    const teil = { ...doc, nodes: { ...doc.nodes } };
    delete teil.nodes.bar;
    expect(revealKeys(teil, "bar-b", "0:1")).toEqual(["bar-l"]);
    expect(revealKeys(doc, "fehlt;a/b", "0:1")).toEqual(["fehlt", "fehlt;a"]);
  });
  it("scrollt nur, wenn die Zeile nicht ganz sichtbar ist", () => {
    expect(scrollToShow(0, 300, 100, 124)).toBeUndefined();
    expect(scrollToShow(0, 300, 400, 424)).toBe(132); // unten mit etwas Luft
    expect(scrollToShow(500, 300, 100, 124)).toBe(92); // oben mit etwas Luft
    expect(scrollToShow(500, 300, 2, 26)).toBe(0);
  });
});

