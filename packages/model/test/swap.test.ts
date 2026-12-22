import { describe, expect, it } from "vitest";
import {
  applyPlan, buildLibrary, importFromLibrary, libraryPrefix, MissingComponentError, planOps, resolveTree, withLibraryImport,
  type MoqliDocument, type Node,
} from "../src/index.ts";

// Instanztausch (B10): Instance-Swap-Eigenschaften und Tausch verschachtelter Instanzen über Befehle und Bibliotheken

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 24, y: 24 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[]): MoqliDocument =>
  ({ modelVersion: 1, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {} });

/**
 * Wie im Designsystem: Symbole als Sets (Größe, Stil) auf einer versteckten Seite; „Kachel“ hat eine Instance-Swap-Eigenschaft
 * „Symbol“ (Standard: Platzhalter), an die das Symbol gebunden ist; „Leiste“ enthält zwei Kacheln, eine mit Lupe.
 */
const kit = () => docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"), node("0:2", "page", "0:0", { name: "Icons" }),
  node("ph", "component-set", "0:2", { name: ".Platzhalter" }),
  node("ph-r", "component", "ph", { name: "Size=24, Theme=Regular" }), node("ph-f", "component", "ph", { name: "Size=24, Theme=Filled", position: "b" }),
  node("lupe", "component-set", "0:2", { name: ".Search" }),
  node("lupe-r", "component", "lupe", { name: "Size=24, Theme=Regular" }), node("lupe-f", "component", "lupe", { name: "Size=24, Theme=Filled", position: "b" }),
  node("haus", "component-set", "0:2", { name: ".Home" }),
  node("haus-r", "component", "haus", { name: "Size=24, Theme=Regular" }), node("haus-f", "component", "haus", { name: "Size=24, Theme=Filled", position: "b" }),
  node("kachel", "component", "0:1", { name: "Kachel", size: { x: 68, y: 56 }, componentProps: [{ id: "sym#1", name: "Symbol", type: "instance-swap", default: "ph-r" }] }),
  node("k-icon", "instance", "kachel", { name: "Icon", component: { componentId: "ph-r", overrides: [] }, propRefs: { swap: "sym#1" } }),
  node("k-sel", "instance", "kachel", { name: "Icon (Selected)", position: "b", component: { componentId: "ph-f", overrides: [] } }),
  node("leiste", "component", "0:1", { name: "Leiste", position: "b", size: { x: 68, y: 112 } }),
  node("l-1", "instance", "leiste", { name: "Start", component: { componentId: "kachel", overrides: [{ path: ["k-sel"], props: { swapComponentId: "haus-f" } }] } }),
  node("l-2", "instance", "leiste", { name: "Suche", position: "b", component: { componentId: "kachel", overrides: [], props: { "sym#1": "lupe-r" } } }),
]);

const LIB = "11111111-2222-3333-4444-555555555555";
const pre = libraryPrefix(LIB);
const empty = () => docOf([node("0:0", "document", null), node("0:1", "page", "0:0"), node("f", "frame", "0:1", { size: { x: 400, y: 400 } })]);
let n = 0;
const newId = () => `x${++n}`;

describe("Bibliothek: Tausch-Ziele sind Abhängigkeiten", () => {
  it("veröffentlicht und übernimmt Symbole, die eine Instance-Swap-Eigenschaft an einer Instanz wählt", () => {
    const snap = buildLibrary(kit(), LIB, "Kit", 1);
    const ids = snap.components.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["leiste", "kachel", "lupe", "haus", "ph"]));
    const r = importFromLibrary(empty(), snap, { components: [`${LIB}:leiste`] });
    const d = withLibraryImport(empty(), r);
    // die gewählte Lupe (Regular) ist da und der Wert zeigt auf die Kopie
    expect(d.nodes[`${pre}lupe-r`]).toBeDefined();
    expect(d.nodes[`${pre}l-2`]!.component!.props).toEqual({ "sym#1": `${pre}lupe-r` });
    // Tausch per Override (Haus, Filled) ebenfalls
    expect(d.nodes[`${pre}haus-f`]).toBeDefined();
    const tree = resolveTree(d, `${pre}leiste`)!;
    const suche = tree.children.find((c) => c.node.name === "Suche")!;
    expect(suche.children.find((c) => c.node.name === "Icon")!.node.component!.componentId).toBe(`${pre}lupe-r`);
    const start = tree.children.find((c) => c.node.name === "Start")!;
    expect(start.children.find((c) => c.node.name === "Icon (Selected)")!.node.component!.componentId).toBe(`${pre}haus-f`);
  });

  it("ein fehlendes Tausch-Ziel fällt auf die Komponente zurück statt auf eine leere Instanz", () => {
    const d = kit();
    d.nodes["l-2"] = { ...d.nodes["l-2"]!, component: { ...d.nodes["l-2"]!.component!, props: { "sym#1": "gibt-es-nicht" } } };
    const icon = resolveTree(d, "leiste")!.children.find((c) => c.node.name === "Suche")!.children.find((c) => c.node.name === "Icon")!;
    expect(icon.node.component!.componentId).toBe("ph-r");
  });
});

describe("Befehle: Instanztausch", () => {
  const withScreen = () => {
    const d = kit();
    d.nodes["f"] = node("f", "frame", "0:1", { position: "c", size: { x: 400, y: 400 } });
    return d;
  };

  it("properties setzt eine Instance-Swap-Eigenschaft über Namen und behält Größe und Stil", () => {
    const d = withScreen();
    const plan = planOps(d, [{ op: "instance", ref: "k", component: "Kachel", parent: "f", props: { properties: { Symbol: "Home" } } }], { newId });
    const out = applyPlan(d, plan);
    const k = out.nodes[plan.refs["k"]!]!;
    expect(k.component!.props).toEqual({ "sym#1": "haus-r" });
    expect(resolveTree(out, k.id)!.children[0]!.node.component!.componentId).toBe("haus-r");
    // Variante ausdrücklich
    const p2 = planOps(d, [{ op: "instance", ref: "k", component: "Kachel", parent: "f", props: { properties: { Symbol: { component: "Search", variant: { Theme: "Filled" } } } } }], { newId });
    expect(applyPlan(d, p2).nodes[p2.refs["k"]!]!.component!.props).toEqual({ "sym#1": "lupe-f" });
  });

  it("layers.swap tauscht eine verschachtelte Instanz und übernimmt passende Variantenwerte", () => {
    const d = withScreen();
    const plan = planOps(d, [{ op: "instance", ref: "l", component: "Leiste", parent: "f", props: { layers: { "Suche/Icon (Selected)": { swap: "Search" } } } }], { newId });
    const out = applyPlan(d, plan);
    const l = out.nodes[plan.refs["l"]!]!;
    const sel = resolveTree(out, l.id)!.children.find((c) => c.node.name === "Suche")!.children.find((c) => c.node.name === "Icon (Selected)")!;
    // Theme=Filled des Platzhalters bleibt erhalten
    expect(sel.node.component!.componentId).toBe("lupe-f");
  });

  it("layers.variant und layers.properties an verschachtelten Instanzen", () => {
    const d = withScreen();
    const plan = planOps(d, [{ op: "instance", ref: "l", component: "Leiste", parent: "f", props: { layers: {
      "Start/Icon (Selected)": { variant: { Theme: "Regular" } },
      Start: { properties: { Symbol: "Search" } },
    } } }], { newId });
    const out = applyPlan(d, plan);
    const start = resolveTree(out, plan.refs["l"]!)!.children.find((c) => c.node.name === "Start")!;
    expect(start.children.find((c) => c.node.name === "Icon (Selected)")!.node.component!.componentId).toBe("haus-r");
    expect(start.children.find((c) => c.node.name === "Icon")!.node.component!.componentId).toBe("lupe-r");
  });

  it("update mit „Instanz;Pfad“ tauscht ebenso; Fehler sind verständlich", () => {
    const d = withScreen();
    const p1 = planOps(d, [{ op: "instance", ref: "l", component: "Leiste", parent: "f" }], { newId });
    const d1 = applyPlan(d, p1);
    const id = p1.refs["l"]!;
    const p2 = planOps(d1, [{ op: "update", id: `${id};Start/Icon`, props: { swap: "Search" } }], { newId });
    const out = applyPlan(d1, p2);
    expect(resolveTree(out, id)!.children.find((c) => c.node.name === "Start")!.children.find((c) => c.node.name === "Icon")!.node.component!.componentId).toBe("lupe-r");

    // unbekanntes Ziel: eigener Fehler mit dem Namen (der Server holt es dann aus Bibliotheken)
    let err: unknown;
    try { planOps(d1, [{ op: "update", id: `${id};Start/Icon`, props: { swap: "Calendar" } }], { newId }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(MissingComponentError);
    expect((err as MissingComponentError).components).toEqual([{ key: "Calendar" }]);
    // Tausch an einer Ebene, die keine Instanz ist
    expect(() => planOps(d, [{ op: "instance", component: "Kachel", parent: "f", props: { properties: { Symbol: true } } }], { newId })).toThrow(/Symbol erwartet eine Komponente/);
    expect(() => planOps(d, [{ op: "instance", component: "Kachel", parent: "f", props: { properties: { Symbol: { component: "Search", variant: { Theme: "Bold" } } } } }], { newId })).toThrow(/Theme=Bold gibt es in \.Search nicht/);
  });
});
