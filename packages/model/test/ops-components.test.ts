import { describe, expect, it } from "vitest";
import { applyPlan, findByAddress, opFonts, planOps, soleUnboundTexts, variantCounterparts, type MoqliDocument, type Node, type Op } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (characters: string) => ({ characters, autoResize: "width-and-height" as const, style: { fontFamily: "Roboto", fontStyle: "Bold", fontSize: 10, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } } });
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    "0:0": base("0:0", "document", null), "0:1": base("0:1", "page", "0:0"),
    set: base("set", "component-set", "0:1", "a", { name: "Button", componentProps: [{ id: "lbl", name: "✏️ Label", type: "text", default: "OK" }, { id: "ic", name: "Icon", type: "boolean", default: false }] }),
    sm: base("sm", "component", "set", "a", { name: "Size=S, Kind=Primary", size: { x: 80, y: 32 }, cornerRadius: 4, fills: [{ type: "solid", color: { r: 0, g: 0, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] }),
    lg: base("lg", "component", "set", "b", { name: "Size=L, Kind=Primary", size: { x: 120, y: 48 }, cornerRadius: 8, fills: [{ type: "solid", color: { r: 0, g: 1, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] }),
    t: base("t", "text", "lg", "a", { text: text("OK"), propRefs: { characters: "lbl" } }),
    t2: base("t2", "text", "sm", "a", { text: text("OK"), propRefs: { characters: "lbl" } }),
    screen: base("screen", "frame", "0:1", "b", { name: "Screen", size: { x: 400, y: 300 }, autoLayout: { direction: "vertical", spacing: 8, padding: { top: 10, right: 10, bottom: 10, left: 10 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false } }),
  },
});
let n = 0;
const newId = () => `n${++n}`;
const fakeText = (node: Node) => ({ size: { x: node.text!.characters.length * 8, y: 12 }, derived: { glyphs: [], layoutSize: { x: 0, y: 0 } }, paths: {} });

describe("Befehle mit Komponenten", () => {
  it("legt Instanzen mit Variante und Eigenschaften an", () => {
    const ops: Op[] = [
      { op: "instance", ref: "b", component: "button", parent: "screen", props: { variant: { size: "l" }, properties: { Label: "Speichern", Icon: true } } },
      { op: "instance", component: "Button", parent: "screen" },
    ];
    const plan = planOps(doc(), ops, { newId, layoutText: fakeText });
    const d = applyPlan(doc(), plan);
    const b = d.nodes[plan.refs["b"]!]!;
    expect(b.type).toBe("instance");
    expect(b.component).toMatchObject({ componentId: "lg", props: { lbl: "Speichern", ic: true } });
    expect(b.size).toEqual({ x: 120, y: 48 });
    // Wurzel (Füllung, Radius) kommt aus der Variante
    expect(b.cornerRadius).toBe(8);
    expect(b.fills[0]).toMatchObject({ color: { g: 1 } });
    expect(b.transform[5]).toBe(10);
    // gebundener Text ist neu gesetzt
    expect(findByAddress(d, `${b.id};t`)?.node.text?.characters).toBe("Speichern");
    expect(b.derived?.instance?.[0]).toMatchObject({ path: ["t"], props: { size: { x: 72, y: 12 } } });
    const second = plan.created.find((x) => x.id !== b.id)!;
    expect(second.component?.componentId).toBe("sm");
    expect(second.transform[5]).toBe(10 + 48 + 8);
  });

  it("wechselt Variante und meldet Fehler verständlich", () => {
    const first = planOps(doc(), [{ op: "instance", ref: "b", component: "Button", parent: "screen" }], { newId });
    const d = applyPlan(doc(), first);
    const id = first.refs["b"]!;
    const plan = planOps(d, [{ op: "update", id, props: { variant: { Size: "L" } } }], { newId });
    expect(plan.updated[id]).toMatchObject({ component: { componentId: "lg" }, size: { x: 120, y: 48 }, cornerRadius: 8, fills: [{ color: { g: 1 } }] });
    // eigene Füllung bleibt beim Wechsel, der Radius folgt
    const own = applyPlan(d, planOps(d, [{ op: "update", id, props: { fill: "#ff0000" } }], { newId }));
    const sw = planOps(own, [{ op: "update", id, props: { variant: { Size: "L" } } }], { newId });
    expect(sw.updated[id]!.fills).toBeUndefined();
    expect(sw.updated[id]!.cornerRadius).toBe(8);
    expect(() => planOps(d, [{ op: "update", id, props: { variant: { Size: "XL" } } }], { newId })).toThrow(/Size=XL gibt es in Button nicht/);
    expect(() => planOps(d, [{ op: "update", id, props: { properties: { Farbe: "rot" } } }], { newId })).toThrow(/vorhanden: ✏️ Label, Icon/);
    expect(() => planOps(d, [{ op: "instance", component: "Gibtsnicht", parent: "screen" }], { newId })).toThrow(/nicht gefunden/);
    expect(() => planOps(d, [{ op: "update", id: "screen", props: { variant: { Size: "L" } } }], { newId })).toThrow(/nur für Instanzen/);
  });

  it("kopiert eine Variante samt Inhalt und ändert die Kopie", () => {
    const ops: Op[] = [
      { op: "clone", ref: "hover", id: "lg", props: { name: "Size=L, Kind=Hover", x: 200 } },
      { op: "update", id: "$hover/t", props: { fill: "#ff0000" } },
    ];
    const plan = planOps(doc(), ops, { newId });
    const d = applyPlan(doc(), plan);
    const copy = d.nodes[plan.refs["hover"]!]!;
    expect(copy).toMatchObject({ type: "component", parentId: "set", name: "Size=L, Kind=Hover", transform: [1, 0, 0, 1, 200, 0] });
    const t = d.nodes[plan.refs["hover/t"]!]!;
    expect(t.parentId).toBe(copy.id);
    expect(t.fills[0]).toMatchObject({ color: { r: 1, g: 0, b: 0 } });
    expect(d.nodes["t"]!.fills).toEqual([]);
    expect(opFonts(doc(), [{ op: "instance", component: "Button", parent: "screen" }])).toEqual([{ family: "Roboto", style: "Bold" }]);
  });

  it("baut eine eigene Komponente mit Eigenschaften und Varianten und setzt Instanzen", () => {
    const hug = { direction: "horizontal" as const, spacing: 8, padding: 12, primarySizing: "hug" as const, counterSizing: "hug" as const, counterAlign: "center" as const };
    const ops: Op[] = [
      { op: "create", ref: "item", type: "component", parent: "0:1", props: { name: "Status=Offen", x: 600, autoLayout: hug, fill: "#f2f2f7", cornerRadius: 12 } },
      { op: "create", ref: "check", type: "rectangle", parent: "$item", props: { name: "Haken", width: 20, height: 20, fill: null, stroke: { color: "#c7c7cc", weight: 2 } } },
      { op: "create", ref: "title", type: "text", parent: "$item", props: { name: "Titel", text: "Aufgabe" } },
      { op: "create", ref: "due", type: "text", parent: "$item", props: { name: "Fällig", text: "heute" } },
      { op: "clone", ref: "done", id: "$item", props: { name: "Status=Erledigt", y: 80 } },
      { op: "update", id: "$done/$check", props: { fill: "#34c759" } },
      { op: "variants", ref: "set", ids: ["$item", "$done"], name: "Aufgabe" },
      { op: "property", component: "$set", name: "Titel", type: "text", bind: "$title" },
      { op: "property", component: "$item", name: "Fällig zeigen", type: "boolean", default: true, bind: "$due" },
      { op: "instance", ref: "a", component: "$set", parent: "screen", props: { properties: { Titel: "Milch kaufen und noch viel mehr" } } },
      { op: "instance", ref: "b", component: "Aufgabe", parent: "screen", props: { variant: { Status: "Erledigt" }, properties: { "Fällig zeigen": false } } },
    ];
    // Kinder der Kopie über „$kopie/$ref“
    const plan = planOps(doc(), ops, { newId, layoutText: fakeText });
    const d = applyPlan(doc(), plan);
    const set = d.nodes[plan.refs["set"]!]!;
    expect(set).toMatchObject({ type: "component-set", name: "Aufgabe" });
    // Varianten bleiben untereinander (clone mit y), nicht übereinander
    expect(d.nodes[plan.refs["done"]!]!.transform[5] - d.nodes[plan.refs["item"]!]!.transform[5]).toBe(80);
    // das Set umschließt beide Varianten mit Rand
    const doneNode = d.nodes[plan.refs["done"]!]!;
    expect(set.size.y).toBeGreaterThanOrEqual(doneNode.transform[5] + doneNode.size.y + 20);
    expect(set.componentProps?.map((p) => [p.name, p.type, p.default])).toEqual([["Titel", "text", "Aufgabe"], ["Fällig zeigen", "boolean", true]]);
    expect(d.nodes[plan.refs["title"]!]!.propRefs?.characters).toBe(set.componentProps![0]!.id);
    const a = d.nodes[plan.refs["a"]!]!, b = d.nodes[plan.refs["b"]!]!;
    expect(a.component?.componentId).toBe(plan.refs["item"]);
    expect(b.component?.componentId).toBe(plan.refs["done"]);
    // Instanz wächst mit dem längeren Titel (Auto Layout „Inhalt“): 12 + 20 + 8 + 31·8 + 8 + 5·8 + 12
    expect(a.size.x).toBe(12 + 20 + 8 + 31 * 8 + 8 + 5 * 8 + 12);
    // „Fällig zeigen“ aus: die Kopie von „Fällig“ ist in der erledigten Instanz verborgen, in der offenen sichtbar
    expect(findByAddress(d, `${b.id};${plan.refs[`done/${plan.refs["due"]}`]}`)?.node.visible).toBe(false);
    expect(findByAddress(d, `${a.id};${plan.refs["due"]}`)?.node.visible).toBe(true);
    expect(d.nodes[plan.refs[`done/${plan.refs["check"]}`]!]!.fills[0]).toMatchObject({ color: { g: expect.closeTo(0.78, 2) } });
  });

  it("Komponenten-Befehle melden Fehler verständlich", () => {
    const run = (ops: Op[]) => () => planOps(doc(), ops, { newId, layoutText: fakeText });
    expect(run([{ op: "component", id: "t" }])).toThrow(/Nur Rahmen/);
    expect(run([{ op: "create", type: "component", parent: "lg" }])).toThrow(/nicht in Komponenten/);
    expect(run([{ op: "property", component: "screen", name: "X", type: "text" }])).toThrow(/keine Komponente/);
    expect(run([{ op: "property", component: "lg", name: "✏️ Label", type: "text" }])).toThrow(/schon/);
    expect(run([{ op: "property", component: "lg", name: "Neu", type: "text", bind: "screen" }])).toThrow(/liegt nicht in/);
    expect(run([{ op: "variants", ids: ["screen"] }])).toThrow(/Nur Komponenten/);
    const ok = planOps(doc(), [{ op: "component", id: "screen" }], { newId, layoutText: fakeText });
    expect(ok.updated["screen"]?.type).toBe("component");
  });

  it("Set wächst mit verschobenen Varianten, bestehende kleinere Ränder bleiben", () => {
    const d0 = doc();
    // Set 200x100 mit Variante bei (10,10) – Rand 10 bleibt, solange nichts hinausragt
    d0.nodes.set = { ...d0.nodes.set!, size: { x: 200, y: 100 } };
    d0.nodes.sm = { ...d0.nodes.sm!, transform: [1, 0, 0, 1, 10, 10] };
    d0.nodes.lg = { ...d0.nodes.lg!, transform: [1, 0, 0, 1, 10, 50] };
    expect(planOps(d0, [{ op: "update", id: "sm", props: { name: "Size=S, Kind=Primary" } }], { newId, layoutText: fakeText }).updated["set"]).toBeUndefined();
    const p = planOps(d0, [{ op: "update", id: "lg", props: { y: 200 } }, { op: "update", id: "sm", props: { x: -30 } }], { newId, layoutText: fakeText });
    // unten: 200 + 48 + 20; links: Set rückt um 50 nach links, Varianten gegenläufig
    expect(p.updated["set"]).toMatchObject({ size: { x: 250, y: 268 } });
    expect(p.updated["set"]!.transform![4]).toBe(-50);
    expect(applyPlan(d0, p).nodes.sm!.transform[4]).toBe(20);
  });

  it("Bindungen im Set: entsprechende Ebenen der anderen Varianten, einziger freier Text je Variante", () => {
    const d = doc();
    expect(variantCounterparts(d, "t")).toEqual([]); // anderer Name
    d.nodes["t2"] = { ...d.nodes["t2"]!, name: "t" };
    expect(variantCounterparts(d, "t").map((x) => x.id)).toEqual(["t2"]);
    expect(variantCounterparts(d, "lg")).toEqual([]);
    // beide Texte noch frei: jede Variante hat genau einen → beide
    for (const id of ["t", "t2"]) d.nodes[id] = { ...d.nodes[id]!, name: "Label", propRefs: undefined };
    expect(soleUnboundTexts(d, d.nodes["set"]!).map((x) => x.id).sort()).toEqual(["t", "t2"]);
    // eine Variante ohne freien Text → keine automatische Bindung
    d.nodes["t2"] = { ...d.nodes["t2"]!, propRefs: { characters: "lbl" } };
    expect(soleUnboundTexts(d, d.nodes["set"]!)).toEqual([]);
    expect(soleUnboundTexts(d, d.nodes["lg"]!).map((x) => x.id)).toEqual(["t"]);
  });

  it("Text, der die Breite füllt, bekommt feste Breite mit automatischer Höhe (wie Figma)", () => {
    const plan = planOps(doc(), [{ op: "create", ref: "t", type: "text", parent: "screen", props: { text: "Titel", layoutChild: { alignSelf: "stretch" } } }], { newId, layoutText: fakeText });
    const t = applyPlan(doc(), plan).nodes[plan.refs["t"]!]!;
    expect(t.text?.autoResize).toBe("height");
  });

  it("Instanzen folgen Änderungen an der Komponente (Größe), auch ohne Editor", () => {
    const first = planOps(doc(), [{ op: "instance", ref: "b", component: "Button", parent: "0:1", props: { variant: { size: "l" } } }], { newId, layoutText: fakeText });
    const d1 = applyPlan(doc(), first);
    const id = first.refs["b"]!;
    expect(d1.nodes[id]!.size).toEqual({ x: 120, y: 48 });
    const second = planOps(d1, [{ op: "update", id: "lg", props: { width: 160 } }], { newId, layoutText: fakeText });
    expect(applyPlan(d1, second).nodes[id]!.size.x).toBe(160);
  });

  it("setzt die Beschreibung von Komponente und Set (docs.description) und entfernt sie wieder", () => {
    const d0 = doc();
    const plan = planOps(d0, [{ op: "update", id: "set", props: { description: "  Primäre Aktion  " } }, { op: "update", id: "lg", props: { description: "Groß" } }], { newId });
    expect(plan.updated["set"]!.docs).toEqual({ description: "Primäre Aktion" });
    const d1 = applyPlan(d0, plan);
    expect(d1.nodes["lg"]!.docs).toEqual({ description: "Groß" });
    // Doku-Links bleiben, null bzw. "" entfernt nur die Beschreibung
    const withLinks = applyPlan(d1, { created: [], updated: { set: { docs: { description: "Primäre Aktion", links: ["https://x"] } } }, deleted: [], paths: {} });
    expect(applyPlan(withLinks, planOps(withLinks, [{ op: "update", id: "set", props: { description: null } }], { newId })).nodes["set"]!.docs).toEqual({ links: ["https://x"] });
    expect(applyPlan(d1, planOps(d1, [{ op: "update", id: "lg", props: { description: "" } }], { newId })).nodes["lg"]!.docs).toBeUndefined();
    // aus Figma übernommene Beschreibung (ext.figma) wird überdeckt statt wieder hervorzukommen
    const fig = applyPlan(d0, { created: [], updated: { sm: { ext: { figma: { description: "aus Figma" } } } }, deleted: [], paths: {} });
    expect(planOps(fig, [{ op: "update", id: "sm", props: { description: null } }], { newId }).updated["sm"]!.docs).toEqual({ description: "" });
    expect(() => planOps(d0, [{ op: "update", id: "screen", props: { description: "x" } }], { newId })).toThrow(/description nur an Komponenten/);
  });

  it("setzt den Variablen-Mode je Ebene (modes) über Namen oder IDs", () => {
    const d0: MoqliDocument = { ...doc(), variableCollections: { c1: { id: "c1", name: "Thema", modes: [{ id: "m1", name: "Hell" }, { id: "m2", name: "Dunkel" }], defaultModeId: "m1" } } };
    const p1 = planOps(d0, [{ op: "update", id: "screen", props: { modes: { thema: "dunkel" } } }], { newId });
    expect(p1.updated["screen"]!.variableModes).toEqual({ c1: "m2" });
    const d1 = applyPlan(d0, p1);
    expect(applyPlan(d1, planOps(d1, [{ op: "update", id: "screen", props: { modes: { c1: null } } }], { newId })).nodes["screen"]!.variableModes).toBeUndefined();
    expect(() => planOps(d0, [{ op: "update", id: "screen", props: { modes: { Thema: "Grau" } } }], { newId })).toThrow(/Mode Grau gibt es in Thema nicht/);
    expect(() => planOps(d0, [{ op: "update", id: "screen", props: { modes: { Marke: "A" } } }], { newId })).toThrow(/Collection Marke gibt es nicht/);
  });
});
