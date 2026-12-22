import { describe, expect, it } from "vitest";
import { applyPlan, childrenOf, multiply, type Matrix, type MoqliDocument, type Node } from "@moqli/model";
import { flipNodes, moveInTree, reorder, toggleLocked, toggleVisible, ungroup, wrapSelection, resizeToFit, scaleNodes } from "../src/layerops.ts";
import { bindingFromEvent, formatBinding, matchBinding, setShortcutOverrides, shortcutLabel } from "../src/shortcuts.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc: MoqliDocument = {
  modelVersion: 0, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    d: node("d", null, "!", { type: "document" }), p: node("p", "d", "a", { type: "page" }),
    f: node("f", "p", "a", { type: "frame", transform: [1, 0, 0, 1, 100, 100], size: { x: 300, y: 300 } }),
    a: node("a", "f", "a", { transform: [1, 0, 0, 1, 10, 20] }), b: node("b", "f", "b", { transform: [1, 0, 0, 1, 50, 60] }), c: node("c", "f", "c", { transform: [1, 0, 0, 1, 200, 200] }),
  },
};
const world = (d: MoqliDocument) => (id: string): Matrix | undefined => {
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  for (let n = d.nodes[id]; n && n.type !== "page"; n = n.parentId ? d.nodes[n.parentId] : undefined) m = multiply(n.transform, m);
  return m;
};
const bounds = (d: MoqliDocument) => (id: string) => { const w = world(d)(id)!; const n = d.nodes[id]!; return { x: w[4], y: w[5], w: n.size.x, h: n.size.y }; };
const apply = (d: MoqliDocument, e: { created: Node[]; updated: Record<string, Partial<Node>>; deleted: string[] }) => applyPlan(d, { ...e, paths: {} });

describe("Ebenen-Befehle", () => {
  it("packt Ebenen in eine Gruppe, Lage bleibt; Auflösen stellt sie wieder her", () => {
    const e = wrapSelection(doc, ["a", "b"], undefined, "group", world(doc), bounds(doc));
    if (typeof e === "string") throw new Error(e);
    const g = e.created[0]!;
    expect(g.transform.slice(4)).toEqual([10, 20]);
    expect(g.size).toEqual({ x: 50, y: 50 });
    expect(g.fills).toEqual([]);
    const d2 = apply(doc, e);
    expect(world(d2)("b")!.slice(4)).toEqual([150, 160]);
    // Gruppe liegt unter c (wo b war)
    expect(childrenOf(d2, "f").map((n) => n.id)).toEqual([g.id, "c"]);
    const u = ungroup(d2, [g.id], undefined, world(d2));
    if (typeof u === "string") throw new Error(u);
    const d3 = apply(d2, u);
    expect(childrenOf(d3, "f").map((n) => n.id)).toEqual(["a", "b", "c"]);
    expect(world(d3)("a")!.slice(4)).toEqual([110, 120]);
  });

  it("verweigert Ebenen verschiedener Eltern", () => {
    expect(typeof wrapSelection(doc, ["a", "f"], undefined, "frame", world(doc), bounds(doc))).toBe("string");
  });

  it("ändert die Reihenfolge", () => {
    const order = (u: Record<string, Partial<Node>>) => childrenOf(applyPlan(doc, { created: [], updated: u, deleted: [], paths: {} }), "f").map((n) => n.id);
    expect(order(reorder(doc, ["a"], undefined, "front"))).toEqual(["b", "c", "a"]);
    expect(order(reorder(doc, ["c"], undefined, "back"))).toEqual(["c", "a", "b"]);
    expect(order(reorder(doc, ["a"], undefined, "forward"))).toEqual(["b", "a", "c"]);
    expect(order(reorder(doc, ["b", "c"], undefined, "backward"))).toEqual(["b", "c", "a"]);
    expect(reorder(doc, ["c"], undefined, "forward")).toEqual({});
  });

  it("blendet aus und sperrt", () => {
    expect(toggleVisible(doc, ["a", "b"])).toEqual({ a: { visible: false }, b: { visible: false } });
    const d2 = applyPlan(doc, { created: [], updated: { a: { visible: false } }, deleted: [], paths: {} });
    expect(toggleVisible(d2, ["a", "b"])).toEqual({ a: { visible: true }, b: { visible: true } });
    expect(toggleLocked(doc, ["a"])).toEqual({ a: { locked: true } });
  });
});

const key = (init: Partial<KeyboardEvent> & { key: string; code: string }) => ({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init }) as KeyboardEvent;

describe("Tastaturkürzel", () => {
  it("erkennt Belegungen (Mac und andere)", () => {
    const mac = /Mac/.test(navigator.platform);
    const mod = mac ? { metaKey: true } : { ctrlKey: true };
    expect(matchBinding(key({ key: "z", code: "KeyY", ...mod }), "Mod+z")).toBe(true); // deutsche Tastatur: Z liegt auf KeyY
    expect(matchBinding(key({ key: "Z", code: "KeyY", shiftKey: true, ...mod }), "Mod+Shift+z")).toBe(true);
    expect(matchBinding(key({ key: "z", code: "KeyY", ...mod }), "Mod+Shift+z")).toBe(false);
    expect(matchBinding(key({ key: "å", code: "KeyA", altKey: true }), "Alt+a")).toBe(true); // ⌥A liefert auf dem Mac „å“
    expect(matchBinding(key({ key: "!", code: "Digit1", shiftKey: true }), "Shift+1")).toBe(true);
    expect(matchBinding(key({ key: "+", code: "BracketRight" }), "+")).toBe(true);
    expect(matchBinding(key({ key: "+", code: "Equal", shiftKey: true }), "+")).toBe(true);
    expect(matchBinding(key({ key: "Delete", code: "Delete" }), "Delete")).toBe(true);
    expect(bindingFromEvent(key({ key: "K", code: "KeyK", shiftKey: true, ...mod }))).toBe("Shift+Mod+k");
    expect(bindingFromEvent(key({ key: "Shift", code: "ShiftLeft", shiftKey: true }))).toBeUndefined();
    expect(formatBinding("Alt+Mod+k")).toBe(mac ? "⌥⌘K" : "Strg+Alt+K");
  });

  it("eigene Belegungen ersetzen die Standards", () => {
    expect(shortcutLabel("insert.pattern")).toBeUndefined();
    setShortcutOverrides({ "insert.pattern": ["Shift+m"], "edit.undo": [] });
    expect(shortcutLabel("insert.pattern")).toBe(formatBinding("Shift+m"));
    expect(shortcutLabel("edit.undo")).toBeUndefined();
    setShortcutOverrides({});
    expect(shortcutLabel("edit.undo")).toBeTruthy();
  });
});

describe("Ebenenliste: Ziehen", () => {
  it("über/unter eine Ebene und in einen Rahmen, Lage auf der Fläche bleibt", () => {
    // Liste zeigt c, b, a – a über c ziehen = zuoberst
    let d2 = applyPlan(doc, { created: [], deleted: [], paths: {}, updated: moveInTree(doc, ["a"], "c", "above", undefined, world(doc)) });
    expect(childrenOf(d2, "f").map((n) => n.id)).toEqual(["b", "c", "a"]);
    d2 = applyPlan(doc, { created: [], deleted: [], paths: {}, updated: moveInTree(doc, ["c"], "a", "below", undefined, world(doc)) });
    expect(childrenOf(d2, "f").map((n) => n.id)).toEqual(["c", "a", "b"]);
    // b auf die Seite neben den Rahmen: Weltlage bleibt (100+50, 100+60)
    const d3 = applyPlan(doc, { created: [], deleted: [], paths: {}, updated: moveInTree(doc, ["b"], "f", "above", undefined, world(doc)) });
    expect(d3.nodes.b!.parentId).toBe("p");
    expect(d3.nodes.b!.transform.slice(4)).toEqual([150, 160]);
    // wieder hinein, zuoberst
    const d4 = applyPlan(d3, { created: [], deleted: [], paths: {}, updated: moveInTree(d3, ["b"], "f", "inside", undefined, world(d3)) });
    expect(childrenOf(d4, "f").map((n) => n.id)).toEqual(["a", "c", "b"]);
    expect(d4.nodes.b!.transform.slice(4)).toEqual([50, 60]);
    // nicht in sich selbst bzw. in ein Rechteck
    expect(moveInTree(doc, ["f"], "a", "inside", undefined, world(doc))).toEqual({});
    expect(moveInTree(doc, ["f"], "a", "above", undefined, world(doc))).toEqual({});
  });
});

describe("Spiegeln", () => {
  it("einzeln um die eigene Mitte, mehrere um die Mitte der Auswahl", () => {
    expect(flipNodes(doc, ["a"], "horizontal", world(doc)).a!.transform).toEqual([-1, 0, 0, 1, 20, 20]);
    expect(flipNodes(doc, ["a"], "vertical", world(doc)).a!.transform).toEqual([1, 0, 0, -1, 10, 30]);
    const both = flipNodes(doc, ["a", "b"], "horizontal", world(doc));
    expect(both.a!.transform).toEqual([-1, 0, 0, 1, 60, 20]);
    expect(both.b!.transform).toEqual([-1, 0, 0, 1, 20, 60]);
    expect(flipNodes({ ...doc, nodes: { ...doc.nodes, a: { ...doc.nodes.a!, locked: true } } }, ["a"], "horizontal", world(doc))).toEqual({});
  });

  it("Section um die Auswahl mit Rand, Größe an Inhalt anpassen und proportional skalieren", () => {
    const e = wrapSelection(doc, ["a", "b"], undefined, "section", world(doc), bounds(doc));
    if (typeof e === "string") throw new Error(e);
    expect(e.created[0]).toMatchObject({ type: "section", name: "Section 1", size: { x: 130, y: 130 } });
    expect(e.created[0]!.transform).toEqual([1, 0, 0, 1, -30, -20]);
    const after = apply(doc, e);
    expect(world(after)("a")![4]).toBe(110); // Lage auf der Seite bleibt

    const r = resizeToFit(doc, ["f"]);
    if (typeof r === "string") throw new Error(r);
    expect(r.f).toEqual({ transform: [1, 0, 0, 1, 110, 120], size: { x: 200, y: 190 } });
    expect(r.a!.transform).toEqual([1, 0, 0, 1, 0, 0]);
    expect(world(apply(doc, { created: [], updated: r, deleted: [] }))("c")![4]).toBe(300);
    expect(resizeToFit(doc, ["a"])).toMatch(/Frames/);

    const t = { ...doc, nodes: { ...doc.nodes, a: { ...doc.nodes.a!, cornerRadius: 4, stroke: { paints: [], weight: 2, align: "inside" as const, join: "miter" as const, cap: "none" as const } },
      txt: node("txt", "f", "d", { type: "text", text: { characters: "Hi", autoResize: "none", style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 12, lineHeight: { value: 16, unit: "px" }, letterSpacing: { value: 0, unit: "percent" } } } }) } } as MoqliDocument;
    const sc = scaleNodes(t, ["f"], 2);
    expect(sc.updated.f).toMatchObject({ size: { x: 600, y: 600 } });
    expect(sc.updated.f!.transform).toBeUndefined(); // Wurzel bleibt verankert
    expect(sc.updated.a).toMatchObject({ transform: [1, 0, 0, 1, 20, 40], cornerRadius: 8, stroke: { weight: 4 } });
    expect(sc.texts).toEqual([{ id: "txt", size: { x: 20, y: 20 }, style: { fontSize: 24, lineHeight: { value: 32, unit: "px" } } }]);
  });
});
