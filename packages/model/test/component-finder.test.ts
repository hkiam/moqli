import { describe, expect, it } from "vitest";
import { componentFinder, findComponent, type MoqliDocument, type Node } from "../src/index.ts";

// componentFinder (Review-Korrektur, scopedplan.ts `componentsNamed`): dieselbe Wahl wie findComponent, aber mit
// Verzeichnissen statt eines Laufs über alle Knoten je Schlüssel
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 20, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const lib = (key: string) => ({ library: { id: "bcccab3e-937e", key, version: 8 } }) as Partial<Node>;

function sample(n = 0): MoqliDocument {
  const list: Node[] = [
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("Lbcccab3e~21:7949", "component-set", "0:1", { name: "Calendar", ...lib("9f2c1e0a77d1") }),
    node("Lbcccab3e~21:7950", "component", "Lbcccab3e~21:7949", { name: "Size=20, Theme=Regular", ...lib("4b7a0c9e11aa") }),
    node("Lbcccab3e~aWwipTDta1g", "component-set", "0:1", { name: "Send", ...lib("bcccab3e-937e:aWwipTDta1g") }),
    node("Lbcccab3e~aWwipTDta18", "component", "Lbcccab3e~aWwipTDta1g", { name: "Size=20, Theme=Regular" }),
    // Gleichstände: gleiche Namen, lokal vor Bibliothek, versteckt zuletzt, sonst kleinste ID
    node("k2", "component", "0:1", { name: "Knopf" }),
    node("k1", "component", "0:1", { name: "Knopf" }),
    node("k0", "component", "0:1", { name: "Knopf", ...lib("x:k0") }),
    node("k3", "component", "0:1", { name: "Formular/Knopf" }),
    node("h1", "component-set", "0:1", { name: ".Search" }),
    node("h2", "component", "0:1", { name: "_Icon / Pfeil" }),
    node("h3", "component", "0:1", { name: "Search" }),
    node("v1", "component-set", "0:1", { name: "Eingabe/Feld" }),
    node("v2", "component", "v1", { name: "Zustand=Fehler" }),
    node("r1", "rectangle", "0:1", { name: "Knopf" }),
  ];
  for (let i = 0; i < n; i++) list.push(node(`c${i}`, "component", "0:1", { name: `Gruppe ${i % 50}/Teil ${i}` }));
  return { modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {}, nodes: Object.fromEntries(list.map((x) => [x.id, x])) };
}

describe("componentFinder", () => {
  it("wählt wie findComponent (IDs mit/ohne Präfix, Schlüssel, Namen, Namensteile, versteckte, Gleichstand)", () => {
    const doc = sample(30);
    const keys = ["21:7950", "Lbcccab3e~21:7950", "aWwipTDta18", "Lbcccab3e~aWwipTDta18", "aWwipTDta1g", "7950", "k0", "Knopf", "knopf", " KNOPF ",
      "Formular/Knopf", "Search", ".Search", "_Icon", "Icon / Pfeil", "Pfeil", "Feld", "Eingabe/Feld", "Zustand=Fehler", "v2", "r1", "Teil 7", "Gruppe 3/Teil 3",
      "99:1", "", "nichts", "Size=20, Theme=Regular"];
    const find = componentFinder(doc);
    for (const k of keys) expect(find(k)?.id, k).toBe(findComponent(doc, k)?.id);
    // Reihenfolge der Knoten egal
    const reversed = { ...doc, nodes: Object.fromEntries(Object.entries(doc.nodes).reverse()) };
    const f2 = componentFinder(reversed);
    for (const k of keys) expect(f2(k)?.id, k).toBe(findComponent(doc, k)?.id);
  });

  it("viele Schlüssel gegen einen großen Katalog: deutlich schneller als je Schlüssel findComponent", () => {
    const doc = sample(5000);
    const keys = Array.from({ length: 2000 }, (_, i) => (i % 3 ? `Teil ${i}` : `unbekannt ${i}`));
    let t = performance.now();
    const a = keys.map((k) => findComponent(doc, k)?.id);
    const slow = performance.now() - t;
    t = performance.now();
    const find = componentFinder(doc);
    const b = keys.map((k) => find(k)?.id);
    const fast = performance.now() - t;
    expect(b).toEqual(a);
    expect(fast, `${fast.toFixed(0)} ms gegen ${slow.toFixed(0)} ms`).toBeLessThan(slow / 5);
  });
});
