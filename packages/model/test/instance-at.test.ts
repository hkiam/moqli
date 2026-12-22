import { describe, expect, it } from "vitest";
import { buildChildIndex, childrenOf, followComponent, instanceAt, layoutInstance, reflow, setOverride, type AutoLayout, type ComponentEdit, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const al = (direction: AutoLayout["direction"], wrap = false): AutoLayout => ({
  direction, spacing: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap,
});

const make = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    set: node("set", "component-set", "p", "a", { name: "Knopf", size: { x: 200, y: 100 }, transform: at(1000, 0) }),
    v1: node("v1", "component", "set", "a", { name: "Größe=S", size: { x: 40, y: 20 }, fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 } }] as never }),
    card: node("card", "component", "p", "b", { size: { x: 100, y: 60 }, transform: at(1000, 300) }),
    screen: node("screen", "frame", "p", "c", { size: { x: 400, y: 300 }, transform: at(100, 50) }),
    // Zeile: a | b | c (je 40 breit, Abstand 10), dazwischen ein absolutes Kind
    row: node("row", "frame", "screen", "a", { size: { x: 200, y: 40 }, transform: at(20, 20), autoLayout: al("horizontal") }),
    a: node("a", "rectangle", "row", "a", { size: { x: 40, y: 40 }, transform: at(0, 0) }),
    abs: node("abs", "rectangle", "row", "b", { size: { x: 5, y: 5 }, transform: at(150, 30), layoutChild: { grow: 0, alignSelf: "auto", absolute: true } }),
    b: node("b", "rectangle", "row", "c", { size: { x: 40, y: 40 }, transform: at(50, 0) }),
    c: node("c", "rectangle", "row", "d", { size: { x: 40, y: 40 }, transform: at(100, 0) }),
    col: node("col", "frame", "screen", "b", { size: { x: 60, y: 200 }, transform: at(300, 20), autoLayout: al("vertical") }),
    t1: node("t1", "rectangle", "col", "a", { size: { x: 60, y: 30 }, transform: at(0, 0) }),
    t2: node("t2", "rectangle", "col", "b", { size: { x: 60, y: 30 }, transform: at(0, 40) }),
  },
});

let k = 0;
const ids = () => `n${++k}`;
const apply = (doc: MoqliDocument, e: ComponentEdit): MoqliDocument => {
  const nodes = { ...doc.nodes };
  for (const n of e.created) nodes[n.id] = n;
  return { ...doc, nodes };
};
const order = (doc: MoqliDocument, parent: string) => childrenOf(doc, parent, buildChildIndex(doc)).map((n) => n.id);

describe("Instanz an einer Stelle einfügen (Assets-Panel)", () => {
  it("auf der Seite und in einem Rahmen: zentriert am Punkt, mit Feldern der ersten Variante", () => {
    const doc = make();
    const e = instanceAt(doc, "set", buildChildIndex(doc), ids, { parentId: "p", x: 500, y: 400 }) as ComponentEdit;
    const inst = e.created[0]!;
    expect(inst).toMatchObject({ type: "instance", name: "Knopf", parentId: "p", size: { x: 40, y: 20 }, component: { componentId: "v1", overrides: [] } });
    expect(inst.transform).toEqual(at(480, 390));
    expect(inst.fills).toEqual(doc.nodes.v1!.fills);
    expect(e.select).toEqual([inst.id]);
    expect(order(apply(doc, e), "p").at(-1)).toBe(inst.id);

    // Rahmen bei (100,50): Weltpunkt (300,150) → lokal (200,100)
    const f = instanceAt(doc, "card", buildChildIndex(doc), ids, { parentId: "screen", x: 300, y: 150 }) as ComponentEdit;
    expect(f.created[0]!.transform).toEqual(at(150, 70));
    expect(f.created[0]!.name).toBe("card");
  });

  it("horizontales Auto Layout: Stelle im Fluss nach der x-Position, absolute Kinder zählen nicht", () => {
    const doc = make();
    // row liegt in Welt bei (120,70); Punkt x=120+65 → zwischen a (Mitte 20) und b (Mitte 70)
    const e = instanceAt(doc, "card", buildChildIndex(doc), ids, { parentId: "row", x: 185, y: 90 }) as ComponentEdit;
    const next = apply(doc, e);
    const id = e.created[0]!.id;
    expect(order(next, "row")).toEqual(["a", "abs", id, "b", "c"]);
    // nach dem Neuberechnen sitzt sie zwischen a und b
    const r = reflow(next, ["row"]);
    expect(r[id]?.transform?.[4] ?? next.nodes[id]!.transform[4]).toBe(50);
    expect(r.b?.transform?.[4]).toBe(160);

    const first = instanceAt(doc, "card", buildChildIndex(doc), ids, { parentId: "row", x: 121, y: 90 }) as ComponentEdit;
    expect(order(apply(doc, first), "row")[0]).toBe(first.created[0]!.id);
    const last = instanceAt(doc, "card", buildChildIndex(doc), ids, { parentId: "row", x: 400, y: 90 }) as ComponentEdit;
    expect(order(apply(doc, last), "row").at(-1)).toBe(last.created[0]!.id);
  });

  it("vertikales Auto Layout: Stelle nach der y-Position", () => {
    const doc = make();
    // col in Welt bei (400,70): y=70+50 liegt nach t1 (Mitte 15), vor t2 (Mitte 55)
    const e = instanceAt(doc, "card", buildChildIndex(doc), ids, { parentId: "col", x: 420, y: 120 }) as ComponentEdit;
    expect(order(apply(doc, e), "col")).toEqual(["t1", e.created[0]!.id, "t2"]);
  });

  it("Umbruch: zeilenweise", () => {
    const doc = make();
    doc.nodes.row = { ...doc.nodes.row!, autoLayout: al("horizontal", true) };
    doc.nodes.c = { ...doc.nodes.c!, transform: at(0, 50) }; // zweite Zeile
    // Punkt links in der zweiten Zeile → vor c, obwohl x klein ist
    const e = instanceAt(doc, "card", buildChildIndex(doc), ids, { parentId: "row", x: 121, y: 70 + 70 }) as ComponentEdit;
    expect(order(apply(doc, e), "row")).toEqual(["a", "abs", "b", e.created[0]!.id, "c"]);
  });

  it("lehnt Selbstbezug, Instanzen und unbekannte Ziele ab", () => {
    const doc = make();
    expect(instanceAt(doc, "set", buildChildIndex(doc), ids, { parentId: "v1", x: 0, y: 0 })).toMatch(/selbst enthalten/);
    expect(instanceAt(doc, "v1", buildChildIndex(doc), ids, { parentId: "set", x: 0, y: 0 })).toMatch(/selbst enthalten/);
    doc.nodes.i = node("i", "instance", "screen", "z", { component: { componentId: "card", overrides: [] } });
    expect(instanceAt(doc, "set", buildChildIndex(doc), ids, { parentId: "i", x: 0, y: 0 })).toMatch(/Instanzen/);
    expect(instanceAt(doc, "screen", buildChildIndex(doc), ids, { parentId: "p", x: 0, y: 0 })).toMatch(/Komponente auswählen/);
    expect(instanceAt(doc, "card", buildChildIndex(doc), ids, { parentId: "fehlt", x: 0, y: 0 })).toMatch(/nicht gefunden/);
  });

  it("in Auto Layout: Füllen der Komponente bleibt, absolut nicht", () => {
    const doc = make();
    doc.nodes.card = { ...doc.nodes.card!, layoutChild: { grow: 1, alignSelf: "stretch", absolute: false } };
    const e = instanceAt(doc, "card", buildChildIndex(doc), ids, { parentId: "col", x: 420, y: 120 }) as ComponentEdit;
    expect(e.created[0]!.layoutChild).toEqual({ grow: 1, alignSelf: "stretch", absolute: false });
    doc.nodes.card = { ...doc.nodes.card!, layoutChild: { grow: 0, alignSelf: "auto", absolute: true } };
    const f = instanceAt(doc, "card", buildChildIndex(doc), ids, { parentId: "col", x: 420, y: 120 }) as ComponentEdit;
    expect(f.created[0]!.layoutChild?.absolute).not.toBe(true);
  });
});

describe("Auto Layout in Instanzen", () => {
  const hug = (): AutoLayout => ({ ...al("horizontal"), padding: { top: 10, right: 10, bottom: 10, left: 10 }, primarySizing: "hug", counterSizing: "hug" });
  const withButton = (): MoqliDocument => {
    const doc = make();
    doc.nodes.btn = node("btn", "component", "p", "z", { size: { x: 60, y: 40 }, autoLayout: hug() });
    doc.nodes.icon = node("icon", "rectangle", "btn", "a", { size: { x: 20, y: 20 }, transform: at(10, 10) });
    doc.nodes.label = node("label", "text", "btn", "b", { size: { x: 20, y: 20 }, transform: at(30, 10) });
    doc.nodes.i = node("i", "instance", "screen", "z", { size: { x: 60, y: 40 }, autoLayout: hug(), component: { componentId: "btn", overrides: [] } });
    return doc;
  };

  it("unveränderte Instanz: keine Änderungen", () => {
    const doc = withButton();
    // Abstand 10 zwischen Symbol und Text → Komponente ist in sich stimmig, sobald sie selbst gelegt ist
    const own = reflow(doc, ["btn"]);
    for (const [id, c] of Object.entries(own)) doc.nodes[id] = { ...doc.nodes[id]!, ...c };
    doc.nodes.i = { ...doc.nodes.i!, size: doc.nodes.btn!.size };
    expect(layoutInstance(doc, "i")).toEqual({});
  });

  it("längerer Text: Instanz wächst, Ebenen bekommen abgeleitete Lagen", () => {
    const doc = withButton();
    doc.nodes.i = { ...doc.nodes.i!, derived: { instance: setOverride(undefined, ["label"], { size: { x: 100, y: 20 } }) } };
    const out = layoutInstance(doc, "i");
    expect(out.i?.size).toEqual({ x: 150, y: 40 });
    const next = { ...doc, nodes: { ...doc.nodes, i: { ...doc.nodes.i!, ...out.i } } };
    // zweiter Lauf ändert nichts mehr
    expect(layoutInstance(next, "i")).toEqual({});
  });

  it("Mindesthöhe der Komponente gilt für die Instanz", () => {
    const doc = withButton();
    doc.nodes.btn = { ...doc.nodes.btn!, sizeLimits: { minHeight: 48 } };
    doc.nodes.i = { ...doc.nodes.i!, derived: { instance: setOverride(undefined, ["label"], { size: { x: 100, y: 20 } }) } };
    expect(layoutInstance(doc, "i").i?.size).toEqual({ x: 150, y: 48 });
  });

  it("vom Elternknoten gestreckt: Breite bleibt fest", () => {
    const doc = withButton();
    doc.nodes.i = { ...doc.nodes.i!, parentId: "col", layoutChild: { grow: 0, alignSelf: "stretch", absolute: false }, size: { x: 60, y: 40 },
      derived: { instance: setOverride(undefined, ["label"], { size: { x: 100, y: 20 } }) } };
    const out = layoutInstance(doc, "i");
    expect(out.i?.size?.x ?? 60).toBe(60);
  });

  it("Hauptkomponente geändert: Instanz folgt bei unveränderten Feldern, eigene bleiben", () => {
    const doc = withButton();
    const old = doc.nodes.btn!;
    const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as never;
    const comp = { ...old, fills: red, cornerRadius: 8, autoLayout: { ...old.autoLayout!, padding: { top: 20, right: 10, bottom: 20, left: 10 } }, size: { x: 60, y: 60 } };
    // Instanz mit eigenem Größenverhalten (feste Breite) und eigener Ecke
    const inst = { ...doc.nodes.i!, cornerRadius: 4, autoLayout: { ...old.autoLayout!, primarySizing: "fixed" as const } };
    const p = followComponent(inst, old, comp);
    expect(p.fills).toEqual(red);
    expect(p.cornerRadius).toBeUndefined();
    expect(p.autoLayout).toMatchObject({ primarySizing: "fixed", padding: { top: 20, right: 10, bottom: 20, left: 10 } });
    expect(p.size).toEqual({ x: 60, y: 60 });
    // Instanz mit eigener Größe behält sie
    expect(followComponent({ ...inst, size: { x: 99, y: 40 } }, old, comp).size).toBeUndefined();
  });
});
