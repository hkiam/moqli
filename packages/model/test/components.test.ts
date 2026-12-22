import { describe, expect, it } from "vitest";
import {
  boundTextAddresses, buildChildIndex, combineAsVariants, newPropDef, propHolder, removePropDef, setInstanceProp, createComponent, createInstance, detachInstance, findVariant, parseVariantName, resolveTree, swapInstance, variantInfo,
  pushOverridesToMain, renameVariantProp, addVariantProp, nextVariantName, rootOverrideFields, rootOverrideGroups, resetRootOverrideGroups, followChangedComponents,
  type ComponentEdit, type MoqliDocument, type Node,
} from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];

// Knopf-Set mit zwei Varianten (Icon als verschachtelte Instanz), Bildschirm mit einer Instanz und losen Formen
const make = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    icon: node("icon", "component", "p", "a", { size: { x: 16, y: 16 }, transform: at(0, 500) }),
    iconDot: node("iconDot", "ellipse", "icon", "a", { size: { x: 16, y: 16 } }),
    star: node("star", "component", "p", "b", { size: { x: 16, y: 16 }, transform: at(40, 500) }),
    set: node("set", "component-set", "p", "c", { name: "Knopf", size: { x: 200, y: 100 }, transform: at(1000, 0) }),
    v1: node("v1", "component", "set", "a", { name: "Größe=S, Zustand=Normal", size: { x: 80, y: 30 } }),
    v1Label: node("v1Label", "text", "v1", "a", { name: "Label", text: { characters: "Los", autoResize: "none", style: {} as never } }),
    v1Icon: node("v1Icon", "instance", "v1", "b", { name: "Icon", component: { componentId: "icon", overrides: [] }, size: { x: 16, y: 16 }, transform: at(60, 7) }),
    v2: node("v2", "component", "set", "b", { name: "Größe=L, Zustand=Normal", size: { x: 120, y: 40 }, transform: at(0, 50) }),
    v3: node("v3", "component", "set", "c", { name: "Größe=L, Zustand=Hover", size: { x: 120, y: 40 }, transform: at(0, 100) }),
    screen: node("screen", "frame", "p", "d", { size: { x: 400, y: 300 } }),
    btn: node("btn", "instance", "screen", "a", {
      name: "Knopf", size: { x: 80, y: 30 }, transform: at(20, 20),
      component: { componentId: "v1", overrides: [{ path: ["v1Label"], props: { text: { characters: "Senden", autoResize: "none", style: {} as never } } }, { path: ["v1Icon", "iconDot"], props: { opacity: 0.5 } }] },
    }),
    r1: node("r1", "rectangle", "screen", "b", { transform: at(100, 100), size: { x: 20, y: 10 } }),
    r2: node("r2", "rectangle", "screen", "c", { transform: at(130, 120), size: { x: 10, y: 10 } }),
  },
});

let k = 0;
const ids = () => `n${++k}`;
const apply = (doc: MoqliDocument, e: ComponentEdit): MoqliDocument => {
  const nodes = { ...doc.nodes };
  for (const n of e.created) nodes[n.id] = n;
  for (const [id, p] of Object.entries(e.updated)) {
    const n: Record<string, unknown> = { ...nodes[id]! };
    for (const [f, v] of Object.entries(p)) { if (v === undefined) delete n[f]; else n[f] = v; }
    nodes[id] = n as unknown as Node;
  }
  return { ...doc, nodes };
};

describe("Komponenten im Editor", () => {
  it("Frame wird selbst zur Komponente, lose Ebenen kommen in eine neue", () => {
    const doc = make();
    const a = createComponent(doc, ["screen"], buildChildIndex(doc), ids) as ComponentEdit;
    expect(a.updated.screen).toEqual({ type: "component" });

    const b = createComponent(doc, ["r1", "r2"], buildChildIndex(doc), ids) as ComponentEdit;
    const comp = b.created[0]!;
    expect(comp).toMatchObject({ type: "component", parentId: "screen", position: "c", size: { x: 40, y: 30 } });
    expect(comp.transform).toEqual(at(100, 100));
    const next = apply(doc, b);
    expect(next.nodes.r2!.transform).toEqual(at(30, 20));
    expect(next.nodes.r1!.parentId).toBe(comp.id);
    expect(next.nodes.r1!.position < next.nodes.r2!.position).toBe(true);

    expect(createComponent(doc, ["v1Label"], buildChildIndex(doc), ids)).toMatch(/nicht in Komponenten/);
    expect(createComponent(doc, ["r1", "v1"], buildChildIndex(doc), ids)).toMatch(/schon eine Komponente/);
  });

  it("liest Varianten-Eigenschaften und findet die passende Variante", () => {
    expect(parseVariantName("Größe=L, Zustand=Hover")).toEqual({ Größe: "L", Zustand: "Hover" });
    expect(parseVariantName("Knopf")).toEqual({});
    const info = variantInfo(make(), "v1")!;
    expect(info.props).toEqual([{ name: "Größe", values: ["S", "L"] }, { name: "Zustand", values: ["Normal", "Hover"] }]);
    expect(findVariant(info, { Größe: "S", Zustand: "Normal" }, "Größe", "L")).toBe("v2");
    // S/Hover gibt es nicht: nächstliegende Variante mit Hover
    expect(findVariant(info, { Größe: "S", Zustand: "Normal" }, "Zustand", "Hover")).toBe("v3");
  });

  it("kombiniert Komponenten als Varianten", () => {
    const doc = make();
    const e = combineAsVariants(doc, ["icon", "star"], buildChildIndex(doc), ids) as ComponentEdit;
    const set = e.created[0]!;
    expect(set).toMatchObject({ type: "component-set", parentId: "p", size: { x: 96, y: 56 } });
    expect(e.updated.icon).toMatchObject({ parentId: set.id, name: "Eigenschaft 1=icon", transform: at(20, 20) });
    expect(e.updated.star).toMatchObject({ name: "Eigenschaft 1=star", transform: at(60, 20) });
    expect(combineAsVariants(doc, ["v1", "v2"], buildChildIndex(doc), ids)).toMatch(/schon Varianten/);
    expect(combineAsVariants(doc, ["r1"], buildChildIndex(doc), ids)).toMatch(/Nur Komponenten/);
  });

  it("erzeugt eine Instanz neben der Komponente", () => {
    const doc = make();
    const e = createInstance(doc, "set", buildChildIndex(doc), ids) as ComponentEdit;
    expect(e.created[0]).toMatchObject({ type: "instance", parentId: "p", name: "Knopf", component: { componentId: "v1", overrides: [] }, size: { x: 80, y: 30 } });
    expect(e.created[0]!.transform).toEqual(at(1240, 0));
    // Komponente in einem Rahmen: Instanz auf der Seite neben dem Rahmen, auf Höhe der Komponente
    doc.nodes.inner = node("inner", "component", "screen", "z", { transform: at(50, 60), size: { x: 30, y: 20 } });
    const f = createInstance(doc, "inner", buildChildIndex(doc), ids) as ComponentEdit;
    expect(f.created[0]!.parentId).toBe("p");
    expect(f.created[0]!.transform).toEqual(at(440, 60));
  });

  it("legt eine weitere Instanz nicht auf eine frühere, sondern daneben", () => {
    const doc = make();
    const first = (createInstance(doc, "set", buildChildIndex(doc), ids) as ComponentEdit).created[0]!;
    doc.nodes[first.id] = first;
    const second = (createInstance(doc, "set", buildChildIndex(doc), ids) as ComponentEdit).created[0]!;
    expect(second.transform).toEqual(at(1240 + 80 + 40, 0));
  });

  it("löst eine Instanz ab: Overrides eingerechnet, verschachtelte Instanzen bleiben", () => {
    const doc = make();
    const e = detachInstance(doc, "btn", buildChildIndex(doc), ids) as ComponentEdit;
    expect(e.updated.btn).toEqual({ type: "frame", component: undefined, derived: undefined });
    const label = e.created.find((n) => n.name === "Label")!;
    expect(label.text!.characters).toBe("Senden");
    expect(label.parentId).toBe("btn");
    const icon = e.created.find((n) => n.name === "Icon")!;
    expect(icon.type).toBe("instance");
    expect(icon.component!.overrides).toEqual([{ path: ["iconDot"], props: { opacity: 0.5 } }]);
    // Kinder der verschachtelten Instanz werden nicht kopiert
    expect(e.created).toHaveLength(2);
    // Ergebnis zeigt dasselbe
    const next = apply(doc, e);
    const tree = resolveTree(next, "btn")!;
    expect(tree.children.map((c) => c.node.name)).toEqual(["Label", "Icon"]);
    expect(tree.children[1]!.children[0]!.node.opacity).toBe(0.5);
  });

  it("tauscht Instanzen, auch verschachtelt", () => {
    const doc = make();
    const a = swapInstance(doc, "btn", "v2") as { id: string; patch: Partial<Node> };
    expect(a.id).toBe("btn");
    expect(a.patch.component!.componentId).toBe("v2");
    expect(a.patch.size).toEqual({ x: 120, y: 40 });
    // von Hand vergrößert: Größe bleibt
    doc.nodes.btn = { ...doc.nodes.btn!, size: { x: 200, y: 30 } };
    expect((swapInstance(doc, "btn", "v2") as { patch: Partial<Node> }).patch.size).toEqual({ x: 200, y: 30 });

    const b = swapInstance(doc, "btn;v1Icon", "star") as { id: string; patch: Partial<Node> };
    expect(b.id).toBe("btn");
    expect(b.patch.component!.overrides).toContainEqual({ path: ["v1Icon"], props: { swapComponentId: "star", size: { x: 16, y: 16 } } });
    const next = { ...doc, nodes: { ...doc.nodes, btn: { ...doc.nodes.btn!, ...b.patch } } };
    expect(resolveTree(next, "btn")!.children[1]!.node.component!.componentId).toBe("star");
    expect(swapInstance(doc, "btn", "set")).toMatch(/keine Komponente/);
  });

  it("Komponenten-Eigenschaften: Standard, Werte an Instanzen, verschachtelt, entfernen", () => {
    const doc = make();
    // Set „Knopf“: Text-Eigenschaft für das Label, Boolean für das Icon, Instance Swap für das Icon
    doc.nodes.set!.componentProps = [
      { id: "p:label", name: "Beschriftung", type: "text", default: "Los" },
      { id: "p:icon", name: "Icon zeigen", type: "boolean", default: true },
      { id: "p:which", name: "Icon", type: "instance-swap", default: "icon" },
    ];
    doc.nodes.v1Label!.propRefs = { characters: "p:label" };
    doc.nodes.v1Icon!.propRefs = { visible: "p:icon", swap: "p:which" };
    expect(propHolder(doc, "v1Label")!.holder.id).toBe("set");

    // Instanz ohne Werte: Standard (der Text-Override „Senden“ gewinnt weiterhin)
    const plain = { ...doc, nodes: { ...doc.nodes, btn: { ...doc.nodes.btn!, component: { componentId: "v1", overrides: [] } } } };
    let t = resolveTree(plain, "btn")!;
    expect(t.children.map((c) => c.node.text?.characters ?? c.node.component?.componentId)).toEqual(["Los", "icon"]);

    // Werte setzen
    let r = setInstanceProp(plain, "btn", "p:label", "Weiter")!;
    let d2: MoqliDocument = { ...plain, nodes: { ...plain.nodes, btn: { ...plain.nodes.btn!, ...r.patch } } };
    r = setInstanceProp(d2, "btn", "p:which", "star")!;
    d2 = { ...d2, nodes: { ...d2.nodes, btn: { ...d2.nodes.btn!, ...r.patch } } };
    r = setInstanceProp(d2, "btn", "p:icon", false)!;
    d2 = { ...d2, nodes: { ...d2.nodes, btn: { ...d2.nodes.btn!, ...r.patch } } };
    expect(d2.nodes.btn!.component!.props).toEqual({ "p:label": "Weiter", "p:which": "star", "p:icon": false });
    t = resolveTree(d2, "btn", { includeHidden: true })!;
    expect(t.children[0]!.node.text!.characters).toBe("Weiter");
    expect(t.children[1]!.node).toMatchObject({ visible: false, component: { componentId: "star" } });
    expect(boundTextAddresses(d2, "btn", "p:label")).toEqual(["btn;v1Label"]);
    // zurück auf Standard
    expect(setInstanceProp(d2, "btn", "p:label", undefined)!.patch.component!.props).toEqual({ "p:which": "star", "p:icon": false });

    // verschachtelt: Bildschirm-Komponente mit Knopf-Instanz; Instanz des Bildschirms setzt den Knopftext
    doc.nodes.scr = node("scr", "component", "p", "e", { size: { x: 300, y: 100 } });
    doc.nodes.scrBtn = node("scrBtn", "instance", "scr", "a", { component: { componentId: "v1", overrides: [], props: { "p:label": "Innen" } }, size: { x: 80, y: 30 } });
    doc.nodes.use = node("use", "instance", "p", "f", { component: { componentId: "scr", overrides: [] }, size: { x: 300, y: 100 } });
    expect(resolveTree(doc, "use")!.children[0]!.children[0]!.node.text!.characters).toBe("Innen");
    const n = setInstanceProp(doc, "use;scrBtn", "p:label", "Außen")!;
    const d3 = { ...doc, nodes: { ...doc.nodes, use: { ...doc.nodes.use!, ...n.patch } } };
    expect(resolveTree(d3, "use")!.children[0]!.children[0]!.node.text!.characters).toBe("Außen");
    expect(boundTextAddresses(d3, "use;scrBtn", "p:label")).toEqual(["use;scrBtn/v1Label"]);

    // Ablösen übernimmt die Werte verschachtelter Instanzen
    const det = detachInstance(d3, "use", buildChildIndex(d3), ids) as ComponentEdit;
    expect(det.created[0]!.component!.props).toEqual({ "p:label": "Außen" });

    // Entfernen löscht Definition und Bindungen in allen Varianten
    const rm = removePropDef(doc, "set", "p:icon", buildChildIndex(doc));
    expect(rm.set!.componentProps!.map((d) => d.id)).toEqual(["p:label", "p:which"]);
    expect(rm.v1Icon).toEqual({ propRefs: { swap: "p:which" } });

    // neue Eigenschaft übernimmt den Wert der Ebene
    expect(newPropDef(doc.nodes.set!, "text", "x", doc.nodes.v1Label)).toMatchObject({ name: "Label", type: "text", default: "Los" });
    expect(newPropDef(doc.nodes.set!, "boolean", "y").name).toBe("Anzeigen");
  });

  it("überträgt Overrides in die Hauptkomponente, verschachtelte bleiben", () => {
    const doc = make();
    doc.nodes.btn!.opacity = 0.8;
    const r = pushOverridesToMain(doc, "btn", buildChildIndex(doc));
    if (typeof r === "string") throw new Error(r);
    expect(r.updated.v1Label).toMatchObject({ text: { characters: "Senden" } });
    expect(r.updated.v1).toMatchObject({ opacity: 0.8 });
    expect(r.kept).toBe(1);
    expect(r.updated.btn!.component!.overrides).toEqual([{ path: ["v1Icon", "iconDot"], props: { opacity: 0.5 } }]);
    expect(r.updated.iconDot).toBeUndefined();
    // ohne Änderungen bzw. bei Bibliothekskomponenten nicht
    const plain = make(); plain.nodes.btn!.component!.overrides = [];
    expect(pushOverridesToMain(plain, "btn", buildChildIndex(plain))).toMatch(/keine Änderungen/);
    const lib = make(); lib.nodes.v1!.library = { key: "x" } as never;
    expect(pushOverridesToMain(lib, "btn", buildChildIndex(lib))).toMatch(/Bibliothek/);
  });

  it("Overrides an der Instanz-Wurzel: erkennen, gruppieren, einzeln zurücksetzen und übertragen (MOQLI-T296)", () => {
    const doc = make();
    doc.nodes.btn!.component!.overrides = [];
    expect(rootOverrideFields(doc, doc.nodes.btn!)).toEqual([]);
    const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 } }] as Node["fills"];
    doc.nodes.btn!.fills = red;
    doc.nodes.btn!.cornerRadius = 6;
    expect(rootOverrideFields(doc, doc.nodes.btn!)).toEqual(["fills", "cornerRadius"]);
    expect(rootOverrideGroups(doc, doc.nodes.btn!).map((g) => g.id)).toEqual(["cornerRadius", "fills"]);
    // nur den Radius zurücksetzen: die Füllung bleibt überschrieben
    expect(resetRootOverrideGroups(doc, doc.nodes.btn!, ["cornerRadius"])).toEqual({ cornerRadius: undefined });
    expect(resetRootOverrideGroups(doc, doc.nodes.btn!, ["fills"])).toEqual({ fills: [] });
    // nur die Wurzel geändert: Übertragen schreibt sie in die Komponente
    const r = pushOverridesToMain(doc, "btn", buildChildIndex(doc));
    if (typeof r === "string") throw new Error(r);
    expect(r.pushed).toBe(2);
    expect(r.updated.v1).toMatchObject({ fills: red, cornerRadius: 6 });
  });

  it("Instanzen folgen ersetzten Komponenten, eigene Wurzelfelder bleiben", () => {
    const before = make();
    const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 } }] as Node["fills"];
    before.nodes.btn!.opacity = 0.5;
    const after: MoqliDocument = { ...before, nodes: { ...before.nodes, v1: { ...before.nodes.v1!, fills: red, opacity: 0.9 } } };
    const p = followChangedComponents(before, after, ["v1"]);
    expect(p.btn).toMatchObject({ fills: red });
    expect(p.btn!.opacity).toBeUndefined();
    expect(followChangedComponents(before, after, [])).toEqual({});
  });

  it("benennt Varianteneigenschaften und Werte um, fügt Eigenschaften und Varianten hinzu", () => {
    const doc = make();
    const kids = buildChildIndex(doc);
    expect(renameVariantProp(doc, "set", "Größe", { name: "Size" }, kids)).toEqual({
      v1: { name: "Size=S, Zustand=Normal" }, v2: { name: "Size=L, Zustand=Normal" }, v3: { name: "Size=L, Zustand=Hover" },
    });
    expect(renameVariantProp(doc, "set", "Zustand", { value: { from: "Hover", to: "Aktiv" } }, kids)).toEqual({ v3: { name: "Größe=L, Zustand=Aktiv" } });
    expect(renameVariantProp(doc, "set", "Größe", { name: "Zustand" }, kids)).toMatch(/gibt es schon/);
    // Entfernen von Größe ließe v2 und v3 verschieden, v1 und v2 gleich („Zustand=Normal“)
    expect(renameVariantProp(doc, "set", "Größe", { name: "" }, kids)).toMatch(/zwei gleiche/);
    expect(addVariantProp(doc, "set", "Icon", "Ja", kids)).toMatchObject({ v1: { name: "Größe=S, Zustand=Normal, Icon=Ja" } });
    expect(addVariantProp(doc, "set", "Größe", "M", kids)).toMatch(/gibt es schon/);
    // S/Hover ist frei
    expect(nextVariantName(doc, "v1", kids)).toBe("Größe=S, Zustand=Hover");
  });
});

describe("Verschachtelte Instanzen nach außen zeigen", () => {
  it("markierte Instanz der Hauptkomponente bleibt in der Instanz erkennbar und nimmt Eigenschaften an", () => {
    const d = make();
    d.nodes.icon!.componentProps = [{ id: "filled", name: "Gefüllt", type: "boolean", default: false }];
    d.nodes.v1Icon = { ...d.nodes.v1Icon!, exposed: true };
    const tree = resolveTree(d, "btn")!;
    const nested = tree.children.find((c) => c.node.type === "instance");
    expect(nested?.node.exposed).toBe(true);
    const r = setInstanceProp(d, nested!.address, "filled", true);
    expect(r?.id).toBe("btn");
    d.nodes.btn = { ...d.nodes.btn!, ...r!.patch } as Node;
    const again = resolveTree(d, "btn")!.children.find((c) => c.node.type === "instance")!;
    expect(again.node.component?.props?.filled).toBe(true);
  });
});
