/**
 * Prototyp in Instanzen (Welle 18): Override je Instanz-Ebene, Vererbung vom Master, Entfernen, Befehle (ops) mit
 * Adressen, mehreren Aktionen und allen Aktionsarten, Verdrahtungsstand (prototypeGraph).
 */
import { describe, expect, it } from "vitest";
import {
  applyPlan, effectiveInteractions, findByAddress, flowMap, instancePatch, OVERRIDE_GROUPS, planOps, prototypeGraph, prototypeLayers, resetOverrideGroup,
  resolveTree, setInstanceInteractions, type MoqliDocument, type Node, type PrototypeInteraction,
} from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const nav = (target: string): PrototypeInteraction[] => [{ trigger: "click", actions: [{ type: "navigate", target }] }];
const inst = (id: string, parent: string, extra: Partial<Node> = {}) => base(id, "instance", parent, "b", { name: "Sidenav", component: { componentId: "nav", overrides: [] }, ...extra });

/** Seite „Sandbox“ mit vier Bildschirmen, Sidenav-Komponente (Kachel navigiert zu B) auf einer anderen Seite */
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {},
  nodes: {
    "0:0": base("0:0", "document", null),
    "p1": base("p1", "page", "0:0", "a", { name: "Sandbox" }),
    "p2": base("p2", "page", "0:0", "b", { name: "Komponenten" }),
    "A": base("A", "frame", "p1", "a", { name: "Test 1 - Rahmen", prototype: { start: { name: "Start" } } }),
    "B": base("B", "frame", "p1", "b", { name: "Ziel B", prototype: { interactions: [{ trigger: "click", actions: [{ type: "back" }] }] } }),
    "C": base("C", "frame", "p1", "c", { name: "Kopie" }),
    "D": base("D", "frame", "p1", "d", { name: "Ziel D", prototype: { overlay: { position: "top-center", background: null } } }),
    "E": base("E", "frame", "p1", "e", { name: "Insel" }),
    "nav": base("nav", "component", "p2", "a", { name: "Sidenav" }),
    "hubs": base("hubs", "frame", "nav", "a", { name: "Hubs" }),
    "tile": base("tile", "rectangle", "hubs", "a", { name: "App Nav tile", prototype: { interactions: nav("B") } }),
    "iA": inst("iA", "A"),
    "iC": inst("iC", "C"),
    "iD": inst("iD", "D"),
  },
  variables: { "v1": { id: "v1", name: "Zähler", collectionId: "c1", type: "number", valuesByMode: { m: 0 } } },
  variableCollections: { "c1": { id: "c1", name: "Zustand", modes: [{ id: "m", name: "Standard" }, { id: "m2", name: "Andere" }] } },
});
let n = 0;
const newId = () => `n${++n}`;

describe("Prototyp-Override in Instanzen (Modell)", () => {
  it("Ebene in der Instanz erbt die Interaktion des Masters; Override ersetzt sie nur dort; null erbt wieder", () => {
    const d = doc();
    expect(findByAddress(d, "iA;hubs/tile")!.node.prototype?.interactions).toEqual(nav("B"));
    const r = setInstanceInteractions(d, "iC;hubs/tile", nav("D"));
    if (typeof r === "string") throw new Error(r);
    d.nodes["iC"] = { ...d.nodes["iC"]!, component: { ...d.nodes["iC"]!.component!, overrides: r.overrides } };
    expect(r.overrides).toEqual([{ path: ["hubs", "tile"], props: { prototype: { interactions: nav("D") } } }]);
    expect(findByAddress(d, "iC;hubs/tile")!.node.prototype?.interactions).toEqual(nav("D"));
    expect(findByAddress(d, "iA;hubs/tile")!.node.prototype?.interactions).toEqual(nav("B"));
    expect(effectiveInteractions(d, findByAddress(d, "iC;hubs/tile")!).map((e) => e.origin)).toEqual(["override"]);
    expect(effectiveInteractions(d, findByAddress(d, "iA;hubs/tile")!).map((e) => e.origin)).toEqual(["inherited"]);
    // leer = in dieser Instanz keine Interaktion
    const empty = setInstanceInteractions(d, "iD;hubs/tile", []);
    if (typeof empty === "string") throw new Error(empty);
    d.nodes["iD"] = { ...d.nodes["iD"]!, component: { ...d.nodes["iD"]!.component!, overrides: empty.overrides } };
    expect(findByAddress(d, "iD;hubs/tile")!.node.prototype).toBeUndefined();
    // null: Override weg, erbt wieder
    const back = setInstanceInteractions(d, "iC;hubs/tile", null);
    if (typeof back === "string") throw new Error(back);
    expect(back.overrides).toEqual([]);
    expect(setInstanceInteractions(d, "A", [])).toMatch(/keine Ebene in einer Instanz/);
  });

  it("Override-Gruppe „Interaktionen“ lässt sich zurücksetzen; instancePatch schreibt nur Änderungen", () => {
    expect(OVERRIDE_GROUPS.some((g) => g.id === "prototype")).toBe(true);
    const list = [{ path: ["hubs", "tile"], props: { prototype: { interactions: nav("D") }, opacity: 0.5 } }];
    expect(resetOverrideGroup(list, ["hubs", "tile"], "prototype")).toEqual([{ path: ["hubs", "tile"], props: { opacity: 0.5 } }]);
    const d = doc();
    const resolved = findByAddress(d, "iA;hubs/tile")!.node;
    expect(instancePatch(resolved, { prototype: { interactions: nav("B") } })).toEqual({});
    expect(instancePatch(resolved, { prototype: { interactions: nav("D") } })).toEqual({ prototype: { interactions: nav("D") } });
    expect(instancePatch(resolved, { prototype: undefined })).toEqual({ prototype: { interactions: [] } });
  });

  it("Bestehende Dateien ohne Override bleiben unverändert aufgelöst", () => {
    const d = doc();
    const before = JSON.stringify(resolveTree(d, "A"));
    expect(JSON.stringify(resolveTree(structuredClone(d), "A"))).toBe(before);
    expect(findByAddress(d, "iA;hubs")!.node.prototype).toBeUndefined();
  });

  it("prototypeLayers nennt Namenspfad und Herkunft", () => {
    const layers = prototypeLayers(doc(), "A");
    expect(layers).toHaveLength(1);
    expect(layers[0]).toMatchObject({ address: "iA;hubs/tile", names: ["Test 1 - Rahmen", "Sidenav", "Hubs", "App Nav tile"], interactions: [{ origin: "inherited" }] });
  });
});

describe("Befehle (ops) mit Interaktionen an Ebenen in Instanzen", () => {
  it("update mit Adresse setzt den Override, Ziel per $ref später im Satz; null erbt wieder", () => {
    const d0 = doc();
    const p = planOps(d0, [
      { op: "update", id: "iC;Hubs/App Nav tile", props: { interactions: [{ trigger: "click", navigate: "$neu", transition: "push", direction: "left", easing: "ios-default" }] } },
      { op: "create", ref: "neu", type: "frame", parent: "p1", props: { name: "Neu" } },
    ], { newId });
    const d1 = applyPlan(d0, p);
    const id = p.refs["neu"]!;
    expect(d1.nodes["iC"]!.component!.overrides).toEqual([{ path: ["hubs", "tile"], props: { prototype: { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: id, transition: { type: "push", duration: 0.3, direction: "left", easing: [0.25, 0.1, 0.25, 1] } }] }] } } }]);
    // der Master bleibt unberührt
    expect(d1.nodes["tile"]!.prototype?.interactions).toEqual(nav("B"));
    const p2 = planOps(d1, [{ op: "update", id: "iC", props: { layers: { "Hubs/App Nav tile": { interactions: null } } } }], { newId });
    const d2 = applyPlan(d1, p2);
    expect(d2.nodes["iC"]!.component!.overrides).toEqual([]);
    expect(findByAddress(d2, "iC;hubs/tile")!.node.prototype?.interactions).toEqual(nav("B"));
  });

  it("mehrere Aktionen und alle Aktionsarten", () => {
    const d0 = doc();
    const p = planOps(d0, [
      { op: "update", id: "A", props: { interactions: [
        { trigger: "key", key: "Mod+Enter", actions: [
          { setVariable: { variable: "Zähler", value: "{Zähler} + 1" } },
          { conditional: [{ if: "{Zähler} > 2", actions: [{ overlay: "D", sheet: { detents: [0.5], on: ["compact"] }, overlayBySize: { wide: "E" }, overlaySettings: { position: "manual", background: null } }] }, { actions: [{ swapOverlay: "D" }] }] },
          { scrollTo: "B", offset: { x: 0, y: 12 } },
          { keyboard: "hide" },
          { setMode: { collection: "Zustand", mode: "Andere" } },
          { navigate: "B", preserveScroll: true, transition: "smart-animate", spring: "bouncy" },
        ] },
        { trigger: "swipe-left", back: true },
        { trigger: "after-delay", delay: 2, close: true },
      ] } },
    ], { newId });
    const list = applyPlan(d0, p).nodes["A"]!.prototype!.interactions!;
    expect(list[0]).toMatchObject({ trigger: "key", key: "Mod+Enter" });
    const [setVar, cond, scroll, kb, mode, go] = list[0]!.actions;
    expect(setVar).toMatchObject({ type: "set-variable", variableId: "v1", value: { op: "+" } });
    expect(cond!.branches![0]!.actions[0]).toMatchObject({ type: "overlay", target: "D", sheet: { detents: [0.5] }, sheetOn: ["compact"], adaptive: { wide: "E" }, overlay: { position: "manual", background: null } });
    expect(cond!.branches![0]!.condition).toBeDefined();
    expect(cond!.branches![1]).toEqual({ actions: [{ type: "swap-overlay", target: "D" }] });
    expect(scroll).toEqual({ type: "scroll-to", target: "B", offset: { x: 0, y: 12 } });
    expect(kb).toEqual({ type: "keyboard", keyboard: "hide" });
    expect(mode).toEqual({ type: "set-mode", collectionId: "c1", modeId: "m2" });
    expect(go).toMatchObject({ type: "navigate", target: "B", preserveScroll: true, transition: { type: "smart-animate", spring: { mass: 1, stiffness: 600, damping: 15 } } });
    expect(list[1]).toEqual({ trigger: "swipe-left", actions: [{ type: "back" }] });
    expect(list[2]).toEqual({ trigger: "after-delay", delay: 2, actions: [{ type: "close" }] });
  });

  it("Fehler: zwei Aktionen in einem Eintrag, unbekannte Variable", () => {
    expect(() => planOps(doc(), [{ op: "update", id: "A", props: { interactions: [{ navigate: "B", back: true }] } }], { newId })).toThrow(/Eine Aktion je Eintrag/);
    expect(() => planOps(doc(), [{ op: "update", id: "A", props: { interactions: [{ setVariable: { variable: "Fehlt", value: "1" } }] } }], { newId })).toThrow(/Fehlt/);
    // andere Felder in Instanzen bleiben gesperrt
    expect(() => planOps(doc(), [{ op: "update", id: "iA;Hubs", props: { flowStart: "X" } }], { newId })).toThrow(/In Instanzen lassen sich flowStart nicht setzen/);
  });
});

describe("Verdrahtungsstand (prototypeGraph)", () => {
  it("findet Ziele über Instanzen, Sackgassen, Unerreichbares, Widersprüche und den Hebel am Master", () => {
    const d = doc();
    const ov = setInstanceInteractions(d, "iC;hubs/tile", nav("D"));
    if (typeof ov === "string") throw new Error(ov);
    d.nodes["iC"] = { ...d.nodes["iC"]!, component: { ...d.nodes["iC"]!.component!, overrides: ov.overrides } };
    const g = prototypeGraph(d, ["p1"]);
    const s = (id: string) => g.screens.find((x) => x.id === id)!;
    expect(s("A").out).toEqual([{ from: "A", to: "B", kind: "navigate", trigger: "click", via: "iA;hubs/tile", viaPath: "Sidenav > Hubs > App Nav tile", origin: "inherited", conditional: false }]);
    expect(s("C").out[0]).toMatchObject({ to: "D", origin: "override" });
    expect(s("D").out[0]).toMatchObject({ to: "B", origin: "inherited" });
    expect(s("B")).toMatchObject({ back: true, in: ["A", "D"] });
    // E: gar keine Verbindung → isoliert, keine Sackgasse (Doku, Komponente oder unverdrahteter Screen)
    expect(g.deadEnds).toEqual([]);
    expect(g.isolated).toEqual(["E"]);
    // erreichbar ab „Start“ (A): B; C und D nicht (D über C – C selbst unerreichbar); E ist isoliert, nicht „unerreichbar“
    expect(g.unreachable).toEqual(["C", "D"]);
    expect(g.conflicts).toEqual([{ viaPath: "Sidenav > Hubs > App Nav tile", layer: "hubs/tile", trigger: "click", targets: [{ to: "B", screens: ["A", "D"] }, { to: "D", screens: ["C"] }] }]);
    expect(g.leverage).toMatchObject({ masterLayers: 1, inheritedEdges: 2, overrideEdges: 1, ownEdges: 0 });
    expect(g.leverage.byMasterLayer).toEqual([{ masterLayer: "tile", name: "App Nav tile", overrides: 1, targets: 1, movable: false }]);
  });

  it("Ablaufkarte (flowMap) zeigt Overrides nur in ihrer Instanz und geerbte Navigation als gemeinsam", () => {
    const d = doc();
    const ov = setInstanceInteractions(d, "iC;hubs/tile", nav("D"));
    if (typeof ov === "string") throw new Error(ov);
    d.nodes["iC"] = { ...d.nodes["iC"]!, component: { ...d.nodes["iC"]!.component!, overrides: ov.overrides } };
    const m = flowMap(d, "p1");
    expect(m.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: "A", to: "B", via: "iA;hubs/tile", shared: true }),
      expect.objectContaining({ from: "C", to: "D", via: "iC;hubs/tile" }),
    ]));
    expect(m.edges.find((e) => e.from === "C" && e.to === "D")?.shared).toBeUndefined();
    expect(m.edges.some((e) => e.from === "C" && e.to === "B")).toBe(false);
  });

  it("Kopie-Verdacht: Bildschirme mit gleichen eigenen Verbindungen", () => {
    const d = doc();
    for (const id of ["iC", "iD"]) {
      const r = setInstanceInteractions(d, `${id};hubs/tile`, nav("E"));
      if (typeof r === "string") throw new Error(r);
      d.nodes[id] = { ...d.nodes[id]!, component: { ...d.nodes[id]!.component!, overrides: r.overrides } };
    }
    const g = prototypeGraph(d, ["p1"]);
    expect(g.duplicates).toEqual([{ screens: ["C", "D"], edges: 1 }]);
    expect(g.leverage.byMasterLayer[0]).toMatchObject({ overrides: 2, targets: 1, movable: true });
  });
});
