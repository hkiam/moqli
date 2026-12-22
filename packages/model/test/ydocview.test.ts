/**
 * Lesen aus dem Live-Dokument ohne Vollumwandlung (docs/19, Phase 4): Gerüst, Ansicht beim Zugriff, Kinderindex,
 * Nachführen nach gezielten Schreibvorgängen und Bibliotheksnutzung direkt aus dem Y.Doc – jeweils mit demselben
 * Ergebnis wie über fromYDoc.
 */
import { describe, expect, it } from "vitest";
import {
  buildChildIndex, buildLibrary, childIndexOfYDoc, deleteNodes, eachNodeOfYDoc, fromYDoc, fromYDocCalls, importFromLibrary, insertNodes,
  instanceIndex, instanceIndexOfYDoc, lazyDocumentOfYDoc, libraryDocStats, libraryInstanceCounts, libraryInstancesOfYDoc, libraryPrefix,
  libraryStatsOfYDoc, libraryUsage, nodeOfYDoc, refreshFromYDoc, setTableEntries, skeletonOfYDoc, toYDoc, updateNodes, withLibraryImport,
  type MoqliDocument, type Node, type Paint,
} from "../src/index.ts";

const solid = (variableId?: string): Paint => ({ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[], extra: Partial<MoqliDocument> = {}): MoqliDocument =>
  ({ modelVersion: 1, name: "D", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {}, ...extra });

const LIB = "11111111-2222-3333-4444-555555555555";
const pre = libraryPrefix(LIB);
const lib = docOf([
  node("0:0", "document", null, "!"), node("0:1", "page", "0:0", "a"),
  node("btn", "component", "0:1", "a", { name: "Button", fills: [solid("brand")], styleRefs: { fill: "s" } }),
  node("btn-t", "text", "btn", "a"),
  node("card", "component", "0:1", "b", { name: "Karte" }),
], {
  variables: { brand: { id: "brand", name: "Marke", collectionId: "c", type: "color", valuesByMode: { m: { r: 1, g: 0, b: 0, a: 1 } } }, gap: { id: "gap", name: "Abstand", collectionId: "c", type: "number", valuesByMode: { m: 8 } } },
  variableCollections: { c: { id: "c", name: "Tokens", modes: [{ id: "m", name: "Standard" }] } },
  styles: { s: { id: "s", name: "Fläche", type: "paint", paints: [solid()] }, t: { id: "t", name: "Rand", type: "paint", paints: [solid()] } },
});
const snap = buildLibrary(lib, LIB, "Kit", 3);

/** Nutzende Datei: Kopien aus der Bibliothek, Instanzen auf der Seite und in einem Rahmen, Stil- und Variablenverweise, Abkopplung */
function file(): MoqliDocument {
  const base = docOf([node("0:0", "document", null, "!"), node("0:1", "page", "0:0", "a"), node("0:2", "page", "0:0", "b")]);
  const d = withLibraryImport(base, importFromLibrary(base, snap, { components: [`${LIB}:btn`, `${LIB}:card`], styles: ["s", "t"], variables: ["brand", "gap"] }));
  d.nodes["f"] = node("f", "frame", "0:2", "a");
  d.nodes["i1"] = node("i1", "instance", "0:1", "x", { component: { componentId: `${pre}btn`, overrides: [] } });
  d.nodes["i2"] = node("i2", "instance", "f", "a", { component: { componentId: `${pre}btn`, overrides: [] } });
  d.nodes["i3"] = node("i3", "instance", "f", "b", { component: { componentId: `${pre}card`, overrides: [] } });
  d.nodes["box"] = node("box", "frame", "0:1", "y", { fills: [solid(`${pre}brand`)], styleRefs: { fill: `${pre}s` }, bindings: { itemSpacing: `${pre}gap` } as Node["bindings"] });
  d.nodes["old"] = node("old", "frame", "0:2", "b", { detachedFrom: { componentId: `${pre}btn`, name: "Button", at: "2026-11-01T00:00:00Z", library: { id: LIB, key: `${LIB}:btn` } } } as Partial<Node>);
  return d;
}

describe("Y.Doc lesen ohne Vollumwandlung", () => {
  it("Gerüst, Einzelknoten, Ansicht und Kinderindex entsprechen fromYDoc", () => {
    const yd = toYDoc(file());
    const full = fromYDoc(yd);
    const seen: Node[] = [];
    eachNodeOfYDoc(yd, (n) => seen.push(n));
    expect(Object.fromEntries(seen.map((n) => [n.id, n]))).toEqual(full.nodes);
    expect(nodeOfYDoc(yd, "i1")).toEqual(full.nodes["i1"]);
    expect(nodeOfYDoc(yd, "fehlt")).toBeUndefined();

    const sk = skeletonOfYDoc(yd, ["type", "parentId"], ["styles"]);
    expect(sk.nodes["i2"]).toEqual({ id: "i2", type: "instance", parentId: "f" });
    expect(sk.styles).toEqual(full.styles);
    expect(sk.variables).toEqual({});

    const before = fromYDocCalls.count;
    const lazy = lazyDocumentOfYDoc(yd);
    expect(lazy.nodes["i3"]).toEqual(full.nodes["i3"]);
    expect(lazy.nodes["i3"]).toBe(lazy.nodes["i3"]); // gemerkt
    expect("i3" in lazy.nodes).toBe(true);
    expect(lazy.nodes["fehlt"]).toBeUndefined();
    expect(Object.keys(lazy.nodes).sort()).toEqual(Object.keys(full.nodes).sort());
    expect({ ...lazy, nodes: { ...lazy.nodes } }).toEqual(full);
    expect(() => { (lazy.nodes as Record<string, Node>)["x"] = full.nodes["i1"]!; }).toThrow();

    const kids = childIndexOfYDoc(yd, lazy);
    const ref = buildChildIndex(full);
    expect(kids.get("f")).toEqual(ref.get("f"));
    expect(kids.get("0:0")!.map((n) => n.id)).toEqual(ref.get("0:0")!.map((n) => n.id));
    expect(kids.get("i1")).toBeUndefined();
    expect(kids.size).toBe(ref.size);
    expect(new Map([...kids].map(([k, v]) => [k, v.map((n) => n.id)]))).toEqual(new Map([...ref].map(([k, v]) => [k, v.map((n) => n.id)])));

    expect(instanceIndexOfYDoc(yd)).toEqual(instanceIndex(full));
    expect(fromYDocCalls.count).toBe(before);
  });

  it("refreshFromYDoc führt ein Dokument nach gezielten Änderungen nach – wie fromYDoc", () => {
    const yd = toYDoc(file());
    const doc = fromYDoc(yd);
    insertNodes(yd, [node("neu", "rectangle", "0:1", "z")]);
    updateNodes(yd, { i1: { opacity: 0.5, name: "Eins" } });
    const removed = deleteNodes(yd, doc, ["f"]);
    setTableEntries(yd, "styles", { [`${pre}s`]: undefined, [`${pre}t`]: undefined });
    setTableEntries(yd, "variables", { [`${pre}gap`]: undefined });
    const before = fromYDocCalls.count;
    const next = refreshFromYDoc(yd, doc, ["neu", "i1", ...removed], ["styles", "variables"]);
    expect(fromYDocCalls.count).toBe(before);
    expect(next).toEqual(fromYDoc(yd));
    expect("styles" in next).toBe(false); // leere optionale Tabelle fehlt wie in fromYDoc
    expect(doc.nodes["f"]).toBeDefined(); // Ausgangsdokument unverändert
    expect(refreshFromYDoc(yd, next, [])).toEqual(next);
  });

  it("Bibliotheksnutzung und Instanzzahlen direkt aus dem Y.Doc – gleich wie über das Volldokument", () => {
    const d = file();
    const yd = toYDoc(d);
    const full = fromYDoc(yd);
    const before = fromYDocCalls.count;
    const s = libraryStatsOfYDoc(yd, LIB);
    const i = libraryInstancesOfYDoc(yd, LIB);
    expect(fromYDocCalls.count).toBe(before);
    expect(s.stats).toEqual(libraryDocStats(full, LIB));
    expect(s.version).toBe(3);
    expect(s.version).toBe(libraryUsage(full).get(LIB)!.version);
    expect(i.version).toBe(3);
    expect(i.counts).toEqual(libraryInstanceCounts(full, LIB));
    // Inhalt geprüft, nicht nur Gleichheit
    expect(s.stats.components).toEqual([{ key: `${LIB}:btn`, name: "Button", uses: 2 }, { key: `${LIB}:card`, name: "Karte", uses: 1 }]);
    expect(s.stats.detached).toMatchObject([{ nodeId: "old", key: `${LIB}:btn` }]);
    expect(s.stats.variables).toEqual([{ key: "gap", name: "Abstand", uses: 1 }, { key: "brand", name: "Marke", uses: 1 }]);
    // fremde Bibliothek
    expect(libraryStatsOfYDoc(yd, "andere")).toEqual({ version: null, stats: libraryDocStats(full, "andere") });
  });
});
