import { describe, expect, it } from "vitest";
import { applyPlan, findByAddress, planOps, type MoqliDocument, type Node, type Op } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {},
  nodes: { "0:0": base("0:0", "document", null), "0:1": base("0:1", "page", "0:0"), "1:1": base("1:1", "frame", "0:1", "a", { size: { x: 300, y: 200 } }), "1:2": base("1:2", "rectangle", "1:1") },
  variables: { "v:1": { id: "v:1", name: "brand", collectionId: "c:1", type: "color", valuesByMode: { m: { r: 1, g: 0, b: 0, a: 1 } } } },
  variableCollections: { "c:1": { id: "c:1", name: "Farben", modes: [{ id: "m", name: "Standard" }] } },
});
let n = 0;
const newId = () => `n${++n}`;
const fakeText = (node: Node) => ({ size: { x: node.text!.characters.length * 8, y: node.text!.style.fontSize * 1.2 }, derived: { glyphs: [], layoutSize: { x: 0, y: 0 } }, paths: {} });

describe("Befehle (planOps)", () => {
  it("legt eine Karte mit Auto Layout, Text und Variable an", () => {
    const ops: Op[] = [
      { op: "create", ref: "card", type: "frame", parent: "1:1", props: { name: "Karte", x: 10, y: 10, autoLayout: { direction: "vertical", spacing: 8, padding: 16 }, fillVariable: "Farben/brand" } },
      { op: "create", ref: "title", type: "text", parent: "$card", props: { text: "Hallo", fontSize: 20 } },
      { op: "create", type: "rectangle", parent: "$card", props: { width: 50, height: 10, fill: "#00ff0080" } },
    ];
    const plan = planOps(doc(), ops, { newId, layoutText: fakeText });
    expect(plan.created).toHaveLength(3);
    const d = applyPlan(doc(), plan);
    const card = d.nodes[plan.refs["card"]!]!;
    expect(card.size).toEqual({ x: 16 + 50 + 16, y: 16 + 24 + 8 + 10 + 16 });
    expect(card.fills[0]).toMatchObject({ color: { r: 1, g: 0, b: 0 }, variable: { variableId: "v:1" } });
    const rect = Object.values(d.nodes).find((x) => x.parentId === card.id && x.type === "rectangle")!;
    expect(rect.transform.slice(4)).toEqual([16, 16 + 24 + 8]);
    expect(rect.fills[0]).toMatchObject({ opacity: expect.closeTo(0.5, 2) });
    expect(findByAddress(d, plan.refs["title"]!)?.node.text?.characters).toBe("Hallo");
  });

  it("variables: genauer Collection-Name vor ähnlichem, keine leeren Variablen, leere Collection löschen", () => {
    const d = doc();
    d.variableCollections["c:2"] = { id: "c:2", name: " Farben", modes: [{ id: "m2", name: "Standard" }] };
    d.variables["v:2"] = { id: "v:2", name: "alt", collectionId: "c:2", type: "color", valuesByMode: { m2: { r: 0, g: 0, b: 1, a: 1 } } };
    const run = (ops: Op[], x = d) => planOps(x, ops, { newId, layoutText: fakeText });
    // „Farben“ trifft genau „Farben“, nicht „ Farben“; codeSyntax ändert die vorhandene Variable
    const p1 = run([{ op: "variables", collection: "Farben", variables: { brand: { codeSyntax: { WEB: "Farben.Brand" } } } }]);
    expect(Object.values(p1.variables!)).toEqual([expect.objectContaining({ id: "v:1", codeSyntax: { WEB: "Farben.Brand" } })]);
    // nur ähnliche Namen, mehrere Treffer → Fehler statt Zufall
    d.variableCollections["c:3"] = { id: "c:3", name: "farben ", modes: [{ id: "m3", name: "Standard" }] };
    expect(() => run([{ op: "variables", collection: "FARBEN", variables: { brand: { value: "#ff0000" } } }])).toThrow(/mehrdeutig/);
    // ID geht immer
    expect(run([{ op: "variables", collection: "c:2", variables: { alt: { codeSyntax: { WEB: "x" } } } }]).variables!["v:2"]).toMatchObject({ codeSyntax: { WEB: "x" } });
    // fehlende Variable ohne Wert wird nicht still als leere Zeichenkette angelegt
    expect(() => run([{ op: "variables", collection: "Farben", variables: { fehlt: { codeSyntax: { WEB: "y" } } } }])).toThrow(/gibt es in Farben nicht – zum Anlegen/);
    // Collection löschen nur, wenn sie danach leer ist
    expect(() => run([{ op: "variables", collection: "c:2", delete: true }])).toThrow(/enthält noch 1 Variablen/);
    const p2 = run([{ op: "variables", collection: "c:2", delete: true, variables: { alt: { delete: true } } }]);
    expect(p2.removedCollections).toEqual(["c:2"]);
    const after = applyPlan(d, p2);
    expect(after.variableCollections["c:2"]).toBeUndefined();
    expect(after.variables["v:2"]).toBeUndefined();
  });

  it("Textstil mit eigenen Schriftwerten ist ein Fehler statt stiller Verlust", () => {
    const d = doc();
    d.styles = { h: { id: "h", name: "Titel", type: "text", text: { fontFamily: "Inter", fontStyle: "Bold", fontSize: 24, textAlign: "left", lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } } };
    expect(() => planOps(d, [{ op: "create", type: "text", parent: "1:1", props: { text: "X", textStyle: "Titel", fontSize: 20 } }], { newId, layoutText: fakeText })).toThrow(/legt fontSize selbst fest/);
    const ok = planOps(d, [{ op: "create", ref: "t", type: "text", parent: "1:1", props: { text: "X", textStyle: "Titel" } }], { newId, layoutText: fakeText });
    expect(applyPlan(d, ok).nodes[ok.refs["t"]!]!.text!.style.fontSize).toBe(24);
  });

  it("Text kürzen: truncate und maxLines, automatische Breite wird fest", () => {
    const p1 = planOps(doc(), [{ op: "create", ref: "t", type: "text", parent: "1:1", props: { text: "Sehr langer Text", width: 80, truncate: true, maxLines: 2 } }], { newId, layoutText: fakeText });
    const d1 = applyPlan(doc(), p1);
    const t = d1.nodes[p1.refs["t"]!]!.text!;
    expect(t).toMatchObject({ truncate: true, maxLines: 2, autoResize: "height" });
    const p2 = planOps(d1, [{ op: "update", id: p1.refs["t"]!, props: { truncate: false, maxLines: null } }], { newId, layoutText: fakeText });
    const t2 = applyPlan(d1, p2).nodes[p1.refs["t"]!]!.text!;
    expect(t2.truncate).toBeUndefined();
    expect(t2.maxLines).toBeUndefined();
    const p3 = planOps(doc(), [{ op: "create", ref: "u", type: "text", parent: "1:1", props: { text: "Zelle", truncate: true } }], { newId, layoutText: fakeText });
    expect(applyPlan(doc(), p3).nodes[p3.refs["u"]!]!.text!.autoResize).toBe("none");
  });

  it("setzt und entfernt String-Schlüssel, Textänderungen behalten ihn", () => {
    const p1 = planOps(doc(), [{ op: "create", ref: "t", type: "text", parent: "1:1", props: { text: "Hallo", stringKey: "greeting.title" } }], { newId, layoutText: fakeText });
    const d1 = applyPlan(doc(), p1);
    const id = p1.refs["t"]!;
    expect(d1.nodes[id]!.text?.key).toBe("greeting.title");
    const d2 = applyPlan(d1, planOps(d1, [{ op: "update", id, props: { text: "Hallo Welt" } }], { newId, layoutText: fakeText }));
    expect(d2.nodes[id]!.text).toMatchObject({ characters: "Hallo Welt", key: "greeting.title" });
    const d3 = applyPlan(d2, planOps(d2, [{ op: "update", id, props: { stringKey: null } }], { newId, layoutText: fakeText }));
    expect(d3.nodes[id]!.text?.key).toBeUndefined();
  });

  it("ändert, verschiebt und löscht; meldet Fehler mit Befehlsnummer", () => {
    const plan = planOps(doc(), [
      { op: "update", id: "1:2", props: { width: 40, rotation: 90, stroke: { color: "#000000", weight: 2 } } },
      { op: "create", ref: "f", type: "frame", parent: "1:1" },
      { op: "move", id: "1:2", parent: "$f" },
    ], { newId });
    expect(plan.updated["1:2"]).toMatchObject({ parentId: plan.refs["f"], size: { x: 40, y: 100 }, stroke: { weight: 2 } });
    expect(plan.updated["1:2"]!.transform![0]).toBeCloseTo(0);
    const del = planOps(doc(), [{ op: "delete", id: "1:1" }], { newId });
    expect(del.deleted.sort()).toEqual(["1:1", "1:2"]);
    expect(() => planOps(doc(), [{ op: "update", id: "1:2", props: { text: "x" } }], { newId })).toThrow(/Befehl 1: Texteigenschaften/);
    expect(() => planOps(doc(), [{ op: "create", type: "rectangle", parent: "$nix" }], { newId })).toThrow(/Befehl 1: Verweis \$nix/);
    expect(() => planOps(doc(), [{ op: "move", id: "1:1", parent: "1:2" }], { newId })).toThrow(/in sich selbst/);
    expect(() => planOps(doc(), [{ op: "create", type: "text", parent: "1:2" }], { newId })).toThrow(/kann keine Ebenen/);
  });
  it("zieht das Layout nach, wenn gestreckte Texte umbrechen", () => {
    // Umbruch: 8 px je Zeichen, Zeilenhöhe 20, Breite aus der Ebene
    const wrap = (node: Node) => {
      const w = node.text!.autoResize === "width-and-height" ? node.text!.characters.length * 8 : node.size.x;
      return { size: { x: w, y: Math.ceil((node.text!.characters.length * 8) / w) * 20 }, derived: { glyphs: [], layoutSize: { x: 0, y: 0 } }, paths: {} };
    };
    const plan = planOps(doc(), [
      { op: "create", ref: "card", type: "frame", parent: "1:1", props: { width: 216, autoLayout: { direction: "vertical", padding: 8, primarySizing: "hug", counterSizing: "fixed" } } },
      { op: "create", type: "text", parent: "$card", props: { text: "x".repeat(50), autoResize: "height", layoutChild: { alignSelf: "stretch" } } },
    ], { newId, layoutText: wrap });
    const d = applyPlan(doc(), plan);
    // 50 Zeichen × 8 px = 400 px auf 200 px Breite → 2 Zeilen
    expect(d.nodes[plan.refs["card"]!]!.size).toEqual({ x: 216, y: 8 + 40 + 8 });
  });
  it("ohne Variantenangabe die Standardvariante oben links (wie Figma), nicht die erste Ebene", () => {
    const d = doc();
    // erste Ebene liegt unten rechts (Disabled/Large), die Standardvariante oben links
    d.nodes["s:1"] = base("s:1", "component-set", "0:1", "b", { name: "Button" });
    d.nodes["s:2"] = base("s:2", "component", "s:1", "a", { name: "State=Disabled, Size=Large", transform: [1, 0, 0, 1, 200, 100] });
    d.nodes["s:3"] = base("s:3", "component", "s:1", "b", { name: "State=Rest, Size=Medium", transform: [1, 0, 0, 1, 0, 0] });
    d.nodes["s:4"] = base("s:4", "component", "s:1", "c", { name: "State=Rest, Size=Large", transform: [1, 0, 0, 1, 200, 0] });
    d.nodes["s:5"] = base("s:5", "component", "s:1", "d", { name: "State=Disabled, Size=Medium", transform: [1, 0, 0, 1, 0, 100] });
    const comp = (ops: Op[]) => { const p = planOps(d, ops, { newId, layoutText: fakeText }); return applyPlan(d, p).nodes[p.refs["b"]!]!.component!.componentId; };
    expect(comp([{ op: "instance", ref: "b", component: "Button", parent: "1:1" }])).toBe("s:3");
    // nur Size angegeben: die passende Variante, die sonst der Standardvariante am nächsten ist (Rest)
    expect(comp([{ op: "instance", ref: "b", component: "Button", parent: "1:1", props: { variant: { Size: "Large" } } }])).toBe("s:4");
    expect(comp([{ op: "instance", ref: "b", component: "Button", parent: "1:1", props: { variant: { State: "Disabled" } } }])).toBe("s:5");
  });
});
