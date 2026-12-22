import { describe, expect, it } from "vitest";
import { buildChildIndex, dependencyClosure, mergePackage, pagePackage, resolveTree, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const img = (hash: string) => [{ type: "image", imageHash: hash, scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" }] as unknown as Node["fills"];

// Seite „lib“ mit Icon, Knopf-Set (Varianten, Icon verschachtelt), Swap-Ziel und unbenutzter Komponente;
// Seite „screen“ mit Instanz; Seite „other“ unabhängig
const make = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", variables: {}, variableCollections: {},
  paths: { p1: "M0 0L1 1", p2: "M0 0L2 2", p3: "M0 0" },
  assets: { h1: { hash: "h1", mime: "image/png", bytes: 1 }, h2: { hash: "h2", mime: "image/png", bytes: 1 } },
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { internal: true }),
    screen: node("screen", "page", "d", "b"),
    other: node("other", "page", "d", "c"),
    icon: node("icon", "component", "lib", "a"),
    iconVec: node("iconVec", "vector", "icon", "a", { derived: { fillGeometry: [{ pathId: "p1", windingRule: "nonzero" }] } }),
    star: node("star", "component", "lib", "b", { fills: img("h1") }),
    unused: node("unused", "component", "lib", "c"),
    unusedVec: node("unusedVec", "vector", "unused", "a", { derived: { fillGeometry: [{ pathId: "p2", windingRule: "nonzero" }] } }),
    set: node("set", "component-set", "lib", "d"),
    v1: node("v1", "component", "set", "a", { name: "Größe=S" }),
    v1Icon: node("v1Icon", "instance", "v1", "a", { component: { componentId: "icon", overrides: [] } }),
    v2: node("v2", "component", "set", "b", { name: "Größe=L" }),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    btn: node("btn", "instance", "f", "a", { component: { componentId: "v1", overrides: [{ path: ["v1Icon"], props: { swapComponentId: "star" } }] } as Node["component"] }),
    o: node("o", "frame", "other", "a", { fills: img("h2") }),
  },
});

describe("Seitenpakete (ADR 0006)", () => {
  it("Hülle enthält verschachtelte Komponenten, benutzte Varianten und Swap-Ziele, aber nichts Unbenutztes", () => {
    const doc = make(); const ch = buildChildIndex(doc);
    const need = dependencyClosure(doc, ch, ["screen"]);
    expect([...need].sort()).toEqual(["icon", "iconVec", "star", "v1", "v1Icon"].sort());
  });

  it("Paket stellt die Seite wie das Volldokument dar und filtert Pfade und Bilder", () => {
    const doc = make(); const ch = buildChildIndex(doc);
    const pkg = pagePackage(doc, ch, ["screen"]);
    expect(pkg.partial?.pages).toEqual(["screen"]);
    expect(Object.keys(pkg.nodes)).toEqual(expect.arrayContaining(["d", "lib", "screen", "other", "f", "btn"]));
    expect(pkg.nodes["o"]).toBeUndefined();
    expect(pkg.nodes["unused"]).toBeUndefined();
    expect(pkg.nodes["set"]).toBeDefined();
    expect(pkg.nodes["v2"]).toBeUndefined();
    expect(Object.keys(pkg.paths)).toEqual(["p1"]);
    expect(Object.keys(pkg.assets)).toEqual(["h1"]);
    expect(pkg.partial?.nodeCounts).toEqual({ lib: 9, screen: 2, other: 1 });
    const full = resolveTree(doc, "f", { children: ch, includeHidden: true });
    const part = resolveTree(pkg, "f", { children: buildChildIndex(pkg), includeHidden: true });
    expect(JSON.stringify(part)).toEqual(JSON.stringify(full));
  });

  it("Pakete lassen sich zusammenführen", () => {
    const doc = make(); const ch = buildChildIndex(doc);
    const a = pagePackage(doc, ch, ["screen"]);
    const b = pagePackage(doc, ch, ["other"]);
    const m = mergePackage(a, b);
    expect(m.partial?.pages).toEqual(["screen", "other"]);
    expect(m.nodes["o"]).toBeDefined();
    expect(Object.keys(m.assets).sort()).toEqual(["h1", "h2"]);
  });
});
