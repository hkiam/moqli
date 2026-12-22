import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { AUTO_EDIT_MAX_NODES, autoEditAllowed, colorToHex, dirtyTops, editFields, fileNodeCount, liveChildIndex, fixedAfterResize, hexToColor, RESIZABLE, mixedKeys, movedTransform, multiEditPatch, patchChildIndex } from "../src/editing.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc: MoqliDocument = {
  modelVersion: 0, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    d: node("d", null, "!", { type: "document" }), p: node("p", "d", "a", { type: "page" }),
    a: node("a", "p", "a"), a1: node("a1", "a", "a"), b: node("b", "p", "b"), c: node("c", "p", "c", { type: "component" }),
  },
};

describe("Editor-Hilfen", () => {
  it("findet betroffene oberste Frames; eine Komponente ohne Instanzen betrifft nur sich", () => {
    const next = { ...doc, nodes: { ...doc.nodes, a1: { ...doc.nodes.a1!, parentId: "b" } } };
    expect(dirtyTops(doc, next, ["a1"], "p")).toEqual(new Set(["a", "b"]));
    expect(dirtyTops(doc, doc, ["c"], "p")).toEqual(new Set(["c"]));
  });

  it("Änderung an der Quelle einer Musterfüllung betrifft alles", () => {
    const pat = { type: "pattern" as const, sourceId: "b", tile: "rect" as const, scale: 1, spacing: { x: 0, y: 0 }, align: "start" as const, opacity: 1, visible: true, blendMode: "normal" as const };
    const withPattern = { ...doc, nodes: { ...doc.nodes, a: { ...doc.nodes.a!, fills: [pat] } } };
    expect(dirtyTops(withPattern, withPattern, ["b"], "p")).toBe("all");
    expect(dirtyTops(withPattern, withPattern, ["a1"], "p")).toEqual(new Set(["a"]));
  });

  it("Mode-Änderung der Seite betrifft alle Ebenen, andere Änderungen an der Seite nicht", () => {
    const moded = { ...doc, nodes: { ...doc.nodes, p: { ...doc.nodes.p!, variableModes: { col: "dark" } } } };
    expect(dirtyTops(doc, moded, ["p"], "p")).toBe("all");
    const renamed = { ...doc, nodes: { ...doc.nodes, p: { ...doc.nodes.p!, name: "X" } } };
    expect(dirtyTops(doc, renamed, ["p"], "p")).toEqual(new Set());
  });

  it("führt den Kinderindex nach", () => {
    const next = { ...doc, nodes: { ...doc.nodes, a1: { ...doc.nodes.a1!, parentId: "b" }, n: node("n", "p", "aa") } };
    const idx = patchChildIndex(buildChildIndex(doc), doc, next, new Set(["a1", "n"]));
    expect(new Map(idx)).toEqual(buildChildIndex(next));
  });

  it("schreibt den Kinderindex ohne Gesamtkopie fort (Verschieben, Löschen, Einfügen); alte Stände bleiben", () => {
    let cur = doc;
    let idx = liveChildIndex(cur);
    const history: { idx: Map<string, Node[]>; expect: Map<string, Node[]> }[] = [];
    const step = (nodes: Record<string, Node | undefined>) => {
      const next: MoqliDocument = { ...cur, nodes: { ...cur.nodes } };
      for (const [id, n] of Object.entries(nodes)) { if (n) next.nodes[id] = n; else delete next.nodes[id]; }
      const out = patchChildIndex(idx, cur, next, new Set(Object.keys(nodes)));
      expect(out).not.toBe(idx); // neue Identität für Abhängigkeiten
      history.push({ idx, expect: buildChildIndex(cur) });
      idx = out; cur = next;
    };
    step({ a1: { ...doc.nodes.a1!, parentId: "b" } });            // verschieben
    step({ n: node("n", "a", "b"), m: node("m", "p", "aa") });    // einfügen
    step({ b: undefined, a1: undefined });                          // löschen (Elternliste von b verschwindet)
    step({ m: { ...cur.nodes.m!, position: "0" } });                // umsortieren
    expect(new Map(idx)).toEqual(buildChildIndex(cur));
    for (const h of history) expect(new Map(h.idx)).toEqual(h.expect);
    // ein nicht fortschreibbarer Index (einfache Map) wird einmal kopiert und bleibt unverändert
    const plain = buildChildIndex(doc);
    const copy = new Map(plain);
    patchChildIndex(plain, doc, { ...doc, nodes: { ...doc.nodes, z: node("z", "p", "z") } }, new Set(["z"]));
    expect(plain).toEqual(copy);
  });

  it("startet das Bearbeiten nur unter der Knotengrenze von selbst", () => {
    expect(fileNodeCount({ stats: { nodes: 100 }, pages: [{ nodeCount: 60 }, { nodeCount: 70 }] })).toBe(130);
    expect(autoEditAllowed({ stats: { nodes: AUTO_EDIT_MAX_NODES - 1 }, pages: [] })).toBe(true);
    expect(autoEditAllowed({ stats: { nodes: AUTO_EDIT_MAX_NODES }, pages: [] })).toBe(false);
    expect(autoEditAllowed({ stats: { nodes: 10 }, pages: [{ nodeCount: 25_000 }] })).toBe(false);
  });

  it("rechnet Verschiebung in Elternkoordinaten (skaliert und gedreht)", () => {
    // Eltern um 2 skaliert: 20 px auf der Seite = 10 lokal
    expect(movedTransform([1, 0, 0, 1, 5, 5], [2, 0, 0, 2, 10, 10], 20, 0)).toEqual([1, 0, 0, 1, 15, 5]);
    // Eltern um 90° gedreht: nach rechts auf der Seite = lokal nach oben (−y)
    expect(movedTransform([1, 0, 0, 1, 0, 0], [0, 1, -1, 0, 0, 0], 10, 0)).toEqual([1, 0, 0, 1, 0, -10]);
  });

  it("verwirft veraltete Figma-Geometrie bei Form- und Konturänderungen", () => {
    const geo = [{ pathId: "g", windingRule: "nonzero" as const }];
    const n = { ...doc.nodes.a!, derived: { fillGeometry: geo, strokeGeometry: geo }, stroke: { paints: [], weight: 1, align: "inside" as const, join: "miter" as const, cap: "none" as const },
      ext: { figma: { borderStrokeWeightsIndependent: true } } };
    expect(editFields(n, { name: "x" })).toEqual({ name: "x" });
    expect(editFields(n, { size: { x: 20, y: 10 } }).derived).toBeUndefined();
    const s = editFields(n, { stroke: { ...n.stroke, weight: 2 } });
    expect(s.derived).toEqual({ fillGeometry: geo });
    expect(s.ext?.figma?.["borderStrokeWeightsIndependent"]).toBe(false);
  });

  it("wandelt Hex und Farbe", () => {
    expect(colorToHex(hexToColor("#3366ff")!)).toBe("#3366ff");
    expect(hexToColor("nope")).toBeUndefined();
  });
});

describe("Formen, Griffe, Duplizieren", () => {
  it("legt Formen in Elternkoordinaten an", async () => {
    const { newShape, dragRect } = await import("../src/editing.ts");
    const n = newShape("rectangle", "a", "z", [1, 0, 0, 1, 100, 50], { x: 110, y: 70, w: 30.4, h: 0 }, 3);
    expect(n.transform).toEqual([1, 0, 0, 1, 10, 20]);
    expect(n.size).toEqual({ x: 30, y: 1 });
    expect(n.name).toBe("Rechteck 3");
    expect(newShape("frame", "p", "z", [1, 0, 0, 1, 0, 0], { x: 0, y: 0, w: 10, h: 10 }, 1).clipsContent).toBe(true);
    expect(dragRect(10, 10, 0, 30, false, false)).toEqual({ x: 0, y: 10, w: 10, h: 20 });
    expect(dragRect(10, 10, 20, 15, true, false)).toEqual({ x: 10, y: 10, w: 10, h: 10 });
    expect(dragRect(10, 10, 20, 15, false, true)).toEqual({ x: 0, y: 5, w: 20, h: 10 });
  });

  it("skaliert über Griffe, auch gedreht, mit Seitenverhältnis und vom Mittelpunkt", async () => {
    const { resized } = await import("../src/editing.ts");
    const t: [number, number, number, number, number, number] = [1, 0, 0, 1, 10, 10];
    expect(resized(t, { x: 100, y: 50 }, t, "se", 20, 10, false, false)).toEqual({ transform: t, size: { x: 120, y: 60 } });
    expect(resized(t, { x: 100, y: 50 }, t, "nw", 20, 10, false, false)).toEqual({ transform: [1, 0, 0, 1, 30, 20], size: { x: 80, y: 40 } });
    // über den Rand: gespiegelt in der Lage
    expect(resized(t, { x: 100, y: 50 }, t, "e", -150, 0, false, false)).toEqual({ transform: [1, 0, 0, 1, -40, 10], size: { x: 50, y: 50 } });
    // Seitenverhältnis 2:1
    expect(resized(t, { x: 100, y: 50 }, t, "se", 100, 0, true, false).size).toEqual({ x: 200, y: 100 });
    expect(resized(t, { x: 100, y: 50 }, t, "nw", -100, 0, true, false)).toEqual({ transform: [1, 0, 0, 1, -90, -40], size: { x: 200, y: 100 } });
    // vom Mittelpunkt
    expect(resized(t, { x: 100, y: 50 }, t, "e", 10, 0, false, true)).toEqual({ transform: [1, 0, 0, 1, 0, 10], size: { x: 120, y: 50 } });
    // um 90° gedreht: Seiten-x entspricht Knoten-−y
    const r: [number, number, number, number, number, number] = [0, 1, -1, 0, 100, 0];
    expect(resized(r, { x: 100, y: 50 }, r, "s", -20, 0, false, false).size).toEqual({ x: 100, y: 70 });
  });

  it("dupliziert Teilbäume mit neuen IDs direkt über dem Original", async () => {
    const { duplicate } = await import("../src/editing.ts");
    const idx = buildChildIndex(doc);
    const { nodes, roots } = duplicate(doc, ["a", "a1"], idx);
    expect(roots).toHaveLength(1);
    expect(nodes).toHaveLength(2);
    const copy = nodes.find((n) => n.id === roots[0])!;
    expect(copy.parentId).toBe("p");
    expect(copy.position > "a" && copy.position < "b").toBe(true);
    expect(nodes.find((n) => n.parentId === copy.id)?.name).toBe("a1");
  });
});

describe("Mehrfachauswahl im Inspektor", () => {
  const base = (id: string, x: number, extra: Partial<Node> = {}): Node => ({
    id, type: "rectangle", name: id, parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [1, 0, 0, 1, x, 10], size: { x: 20, y: 30 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
  });
  it("überträgt nur die geänderte Achse und ganze Listen", () => {
    const a = base("a", 0), b = base("b", 100, { size: { x: 50, y: 60 } });
    expect(multiEditPatch(a, { transform: [1, 0, 0, 1, 0, 40] }, b)).toEqual({ transform: [1, 0, 0, 1, 100, 40] });
    expect(multiEditPatch(a, { size: { x: 80, y: 30 } }, b)).toEqual({ size: { x: 80, y: 60 } });
    const fills = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }] as Node["fills"];
    expect(multiEditPatch(a, { fills, name: "x" }, b)).toEqual({ fills });
  });
  it("Objekte: nur geänderte Unterfelder, kein Einschalten fehlender Funktionen", () => {
    const stroke = { paints: [], weight: 1, align: "inside" } as unknown as Node["stroke"];
    const a = base("a", 0, { stroke }), b = base("b", 0, { stroke: { ...stroke!, align: "outside" } as Node["stroke"] }), c = base("c", 0);
    expect(multiEditPatch(a, { stroke: { ...stroke!, weight: 3 } as Node["stroke"] }, b)).toEqual({ stroke: { paints: [], weight: 3, align: "outside" } });
    expect(multiEditPatch(a, { stroke: { ...stroke!, weight: 3 } as Node["stroke"] }, c)).toBeUndefined();
    expect(multiEditPatch(a, { opacity: 1 }, b)).toBeUndefined();
  });
});

describe("Gemischte Werte", () => {
  const base = (x: number, extra: Partial<Node> = {}): Node => ({
    id: String(x), type: "rectangle", name: "r", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [1, 0, 0, 1, x, 10], size: { x: 20, y: 30 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
  });
  it("meldet nur, was sich unterscheidet", () => {
    expect([...mixedKeys([base(0), base(5, { opacity: 0.5 })])].sort()).toEqual(["opacity", "x"]);
    expect(mixedKeys([base(0)]).size).toBe(0);
    expect([...mixedKeys([base(0), base(0, { stroke: { paints: [], weight: 1, align: "inside" } as unknown as Node["stroke"] })])]).toEqual(["stroke"]);
  });
});

describe("Größe von Hand ändern (Welle 6.1)", () => {
  const al = { direction: "horizontal" as const, spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "hug" as const, counterSizing: "hug" as const, wrap: false };
  it("Instanzen, Gruppen und boolesche Formen haben Griffe", () => {
    for (const t of ["instance", "group", "boolean"] as const) expect(RESIZABLE.has(t)).toBe(true);
  });
  it("Hug wird auf der geänderten Achse fest, Fill im Elternknoten ebenso", () => {
    const n = node("n", "p", "a", { size: { x: 100, y: 40 }, autoLayout: al, layoutChild: { grow: 1, alignSelf: "stretch", absolute: false } });
    const parent = node("q", "p", "b", { autoLayout: { ...al, direction: "vertical" } });
    // nur Breite: eigene Hauptachse fest; im vertikalen Elternknoten ist Breite die Querachse → Strecken aus
    expect(fixedAfterResize(n, { x: 120, y: 40 }, parent)).toEqual({
      autoLayout: { ...al, primarySizing: "fixed" },
      layoutChild: { grow: 1, alignSelf: "auto", absolute: false },
    });
    expect(fixedAfterResize(n, { x: 100, y: 60 }, parent)).toEqual({
      autoLayout: { ...al, counterSizing: "fixed" },
      layoutChild: { grow: 0, alignSelf: "stretch", absolute: false },
    });
    expect(fixedAfterResize(n, { x: 100, y: 40 }, parent)).toEqual({});
    expect(fixedAfterResize(node("r", "p", "c"), { x: 50, y: 50 })).toEqual({});
  });
});
