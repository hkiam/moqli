import { describe, expect, it } from "vitest";
import { applyPlan, buildChildIndex, canvasOverlaps, childrenOf, freeSpotRight, planOps, readingOrder, sortPositions, type MoqliDocument, type Node } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number, w: number, h: number): Partial<Node> => ({ transform: [1, 0, 0, 1, x, y], size: { x: w, y: h } });
const doc = (extra: Node[] = []): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {},
  nodes: Object.fromEntries([base("0:0", "document", null), base("0:1", "page", "0:0"), ...extra].map((n) => [n.id, n])),
  variables: {}, variableCollections: {},
});
let k = 0;
const newId = () => `n${++k}`;
const fakeText = (node: Node) => ({ size: { x: node.text!.characters.length * 8, y: node.text!.style.fontSize * 1.2 }, derived: { glyphs: [], layoutSize: { x: 0, y: 0 } }, paths: {} });
const screens = () => [
  base("s1", "frame", "0:1", "a", { name: "Screen 01", ...at(0, 0, 390, 800) }),
  base("s2", "frame", "0:1", "b", { name: "Screen 02", ...at(490, 0, 390, 800) }),
];

describe("Flächenordnung (canvasorder)", () => {
  it("findet echte Überlappungen, nicht Berühren, nicht Specs, nicht Inhalt einer Section", () => {
    const list = [
      base("a", "frame", "0:1", "a", at(0, 0, 100, 100)),
      base("b", "frame", "0:1", "b", at(100, 0, 100, 100)), // berührt nur
      base("c", "instance", "0:1", "c", at(150, 50, 100, 100)), // schneidet b
      base("s", "spec", "0:1", "d", at(0, 0, 300, 300)),
      base("sec", "section", "0:1", "e", at(1000, 0, 500, 500)),
      base("in", "frame", "0:1", "f", at(1100, 100, 100, 100)), // ganz in der Section
      base("h", "frame", "0:1", "g", { ...at(0, 0, 100, 100), visible: false }),
    ];
    const o = canvasOverlaps(list);
    expect(o.map((x) => [x.below.id, x.above.id, x.w, x.h])).toEqual([["b", "c", 50, 50]]);
  });

  it("Überlappungen per Sweep: gleich dem Vergleich aller Paare, auch Reihenfolge; Tausende Ebenen schnell", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const types: Node["type"][] = ["frame", "component", "section", "instance", "group", "rectangle"];
    const list = Array.from({ length: 400 }, (_, i) => base(`r${i}`, types[i % types.length]!, "0:1", String(i).padStart(4, "0"),
      { ...at(Math.round(rnd() * 3000), Math.round(rnd() * 3000), Math.round(20 + rnd() * 400), Math.round(20 + rnd() * 400)), visible: rnd() > 0.05 }));
    // Vergleich aller Paare (frühere Umsetzung)
    const items = list.filter((n) => n.visible && ["frame", "component", "component-set", "section", "instance", "group"].includes(n.type));
    const box = (n: Node) => ({ x: n.transform[4], y: n.transform[5], w: n.size.x, h: n.size.y });
    const inside = (o: ReturnType<typeof box>, i: ReturnType<typeof box>) => i.x >= o.x - 0.5 && i.y >= o.y - 0.5 && i.x + i.w <= o.x + o.w + 0.5 && i.y + i.h <= o.y + o.h + 0.5;
    const brute: string[] = [];
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const a = box(items[i]!), b = box(items[j]!);
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (!(w > 0.5 && h > 0.5)) continue;
      if ((items[i]!.type === "section" && inside(a, b)) || (items[j]!.type === "section" && inside(b, a))) continue;
      brute.push(`${items[i]!.id}>${items[j]!.id}:${Math.round(w)}x${Math.round(h)}`);
    }
    expect(brute.length).toBeGreaterThan(100);
    expect(canvasOverlaps(list).map((o) => `${o.below.id}>${o.above.id}:${o.w}x${o.h}`)).toEqual(brute);
    // 10.000 nebeneinander liegende Rahmen (Bibliotheksseite): ohne Paarvergleich
    const many = Array.from({ length: 10_000 }, (_, i) => base(`m${i}`, "component", "0:1", String(i).padStart(5, "0"), at((i % 100) * 150, Math.floor(i / 100) * 150, 100, 100)));
    const t = performance.now();
    expect(canvasOverlaps(many)).toEqual([]);
    expect(performance.now() - t).toBeLessThan(200);
  });

  it("freier Platz: Zeile 1 rechts neben allem in dieser Höhe, 100 px Abstand", () => {
    expect(freeSpotRight([], { x: 10, y: 10 })).toEqual({ x: 0, y: 0 });
    const rects = [{ x: 0, y: 0, w: 390, h: 800 }, { x: 490, y: 0, w: 390, h: 800 }, { x: 0, y: 1200, w: 3000, h: 500 }];
    expect(freeSpotRight(rects, { x: 390, y: 800 })).toEqual({ x: 980, y: 0 });
    // so hoch, dass die breite Fläche darunter in die Zeile ragt: rechts daneben
    expect(freeSpotRight(rects, { x: 390, y: 1500 })).toEqual({ x: 3100, y: 0 });
  });

  it("Lesereihenfolge mit Toleranz für dieselbe Zeile; sortPositions dreht für die Ebenenliste um", () => {
    const list = [
      base("c", "frame", "0:1", "a", at(0, 1200, 100, 100)),
      base("b", "frame", "0:1", "b", at(500, 10, 390, 800)),
      base("a", "frame", "0:1", "c", at(0, 0, 390, 800)),
    ];
    expect(readingOrder(list, "position").map((n) => n.id)).toEqual(["a", "b", "c"]);
    expect(readingOrder(list, "name", "desc").map((n) => n.id)).toEqual(["c", "b", "a"]);
    const d = doc(list);
    const patch = sortPositions(list, "position");
    const next = { ...d, nodes: { ...d.nodes } };
    for (const [id, p] of Object.entries(patch)) next.nodes[id] = { ...next.nodes[id]!, ...p };
    // Modell: hinten → vorne = c, b, a; die Ebenenliste zeigt a zuoberst
    expect(childrenOf(next, "0:1", buildChildIndex(next)).map((n) => n.id)).toEqual(["c", "b", "a"]);
    expect(sortPositions(childrenOf(next, "0:1", buildChildIndex(next)), "position")).toEqual({});
  });
});

describe("Befehle: Flächenordnung", () => {
  it("create ohne x/y auf der Seite: freier Platz rechts in Zeile 1; mit x/y wie angegeben; in Rahmen unverändert", () => {
    const d = doc(screens());
    const plan = planOps(d, [
      { op: "create", ref: "f", type: "frame", parent: "0:1", props: { name: "Screen 03", width: 390, height: 800 } },
      { op: "create", ref: "g", type: "frame", parent: "0:1", props: { name: "Muster", width: 200, height: 100 } },
      { op: "create", ref: "e", type: "frame", parent: "0:1", props: { x: 0, y: 2000, width: 100, height: 100 } },
      { op: "create", ref: "r", type: "rectangle", parent: "s1" },
    ], { newId });
    const out = applyPlan(d, plan);
    expect(out.nodes[plan.refs["f"]!]!.transform.slice(4)).toEqual([980, 0]);
    expect(out.nodes[plan.refs["g"]!]!.transform.slice(4)).toEqual([1470, 0]);
    expect(out.nodes[plan.refs["e"]!]!.transform.slice(4)).toEqual([0, 2000]);
    expect(out.nodes[plan.refs["r"]!]!.transform.slice(4)).toEqual([0, 0]);
    expect(plan.warnings).toBeUndefined();
  });

  it("leere Seite: (0, 0); instance und clone ohne x/y suchen ebenfalls Platz", () => {
    const comp = base("c1", "component", "0:1", "c", { name: "Karte", ...at(0, 1000, 200, 100) });
    const d = doc([...screens(), comp]);
    const plan = planOps(d, [
      { op: "instance", ref: "i", component: "c1", parent: "0:1" },
      { op: "clone", ref: "k", id: "s2" },
    ], { newId });
    const out = applyPlan(d, plan);
    expect(out.nodes[plan.refs["i"]!]!.transform.slice(4)).toEqual([980, 0]);
    expect(out.nodes[plan.refs["k"]!]!.transform.slice(4)).toEqual([1280, 0]);
    const empty = doc();
    const p2 = planOps(empty, [{ op: "create", ref: "f", type: "frame", parent: "0:1" }], { newId });
    expect(applyPlan(empty, p2).nodes[p2.refs["f"]!]!.transform.slice(4)).toEqual([0, 0]);
  });

  it("später gesetztes x/y im selben Satz geht vor", () => {
    const d = doc(screens());
    const plan = planOps(d, [
      { op: "create", ref: "f", type: "frame", parent: "0:1" },
      { op: "update", id: "$f", props: { x: 5, y: 3000 } },
    ], { newId });
    expect(applyPlan(d, plan).nodes[plan.refs["f"]!]!.transform.slice(4)).toEqual([5, 3000]);
  });

  it("Warnung, wenn ein Rahmen durch Auto Layout über einen Nachbarn wächst (nur neue Überlappungen)", () => {
    const helper = base("h", "frame", "0:1", "c", { name: "Fachmuster", ...at(0, 900, 300, 100), autoLayout: { direction: "vertical", spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "hug" } as Node["autoLayout"] });
    // „Fachmuster“ steht unter Screen 01 und wächst nach oben nicht – aber nach unten; ein Rahmen darunter wird überdeckt
    const below = base("x", "frame", "0:1", "d", { name: "Doku", ...at(0, 1050, 300, 100) });
    const d = doc([...screens(), helper, below]);
    const plan = planOps(d, [{ op: "create", type: "rectangle", parent: "h", props: { width: 300, height: 400 } }], { newId, layoutText: fakeText });
    expect(applyPlan(d, plan).nodes["h"]!.size.y).toBe(400);
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings![0]).toMatch(/„Fachmuster“ \(gewachsen von 300 × 100 auf 300 × 400\) überdeckt jetzt „Doku“ um 300 × 100 px/);
    // bestehende Überlappung wird nicht erneut gemeldet
    const d2 = applyPlan(d, plan);
    const p2 = planOps(d2, [{ op: "update", id: "h", props: { name: "Fachmuster 2" } }], { newId });
    expect(p2.warnings).toBeUndefined();
  });

  it("section: anlegen mit Name, Füllung; Kinder per $ref; ohne Größe an die Kinder angepasst", () => {
    const d = doc(screens());
    const plan = planOps(d, [
      { op: "create", ref: "sec", type: "section", parent: "0:1", props: { name: "Bausteine", x: 0, y: 1100, fill: "#eeeeee" } },
      { op: "create", ref: "m", type: "frame", parent: "$sec", props: { name: "Muster", x: 40, y: 80, width: 300, height: 200 } },
    ], { newId });
    const out = applyPlan(d, plan);
    const s = out.nodes[plan.refs["sec"]!]!;
    expect(s).toMatchObject({ type: "section", name: "Bausteine", size: { x: 380, y: 320 } });
    expect(s.fills[0]).toMatchObject({ type: "solid" });
    expect(out.nodes[plan.refs["m"]!]!.parentId).toBe(s.id);
    // feste Größe bleibt
    const p2 = planOps(d, [{ op: "create", ref: "sec", type: "section", parent: "0:1", props: { x: 0, y: 1100, width: 2000, height: 600 } }, { op: "create", type: "frame", parent: "$sec", props: { x: 10, y: 10, width: 50, height: 50 } }], { newId });
    expect(applyPlan(d, p2).nodes[p2.refs["sec"]!]!.size).toEqual({ x: 2000, y: 600 });
    expect(() => planOps(d, [{ op: "create", type: "section", parent: "s1" }], { newId })).toThrow(/Sections gehören auf eine Seite/);
  });

  it("sort nach Lage und Name ändert nur die Reihenfolge", () => {
    const list = [
      base("m", "frame", "0:1", "a", { name: "Muster", ...at(0, 1200, 300, 100) }),
      ...screens().map((s, i) => ({ ...s, position: ["c", "b"][i]! })),
    ];
    const d = doc(list);
    const plan = planOps(d, [{ op: "sort", parent: "0:1", by: "position" }], { newId });
    const out = applyPlan(d, plan);
    expect(childrenOf(out, "0:1", buildChildIndex(out)).map((n) => n.id).reverse()).toEqual(["s1", "s2", "m"]);
    expect(out.nodes["s1"]!.transform).toEqual(d.nodes["s1"]!.transform);
    const p2 = planOps(d, [{ op: "sort", parent: "0:1", by: "name", direction: "desc" }], { newId });
    const o2 = applyPlan(d, p2);
    expect(childrenOf(o2, "0:1", buildChildIndex(o2)).map((n) => n.name).reverse()).toEqual(["Screen 02", "Screen 01", "Muster"]);
    const al = doc([base("al", "frame", "0:1", "a", { autoLayout: { direction: "vertical", spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "hug" } as Node["autoLayout"] })]);
    expect(() => planOps(al, [{ op: "sort", parent: "al", by: "position" }], { newId })).toThrow(/Auto Layout/);
    // sort im selben Satz wie eine Ebene ohne x/y: sortiert nach der Platzwahl (neu rechts → zuletzt)
    const p3 = planOps(d, [{ op: "create", ref: "neu", type: "frame", parent: "0:1", props: { name: "Neu", width: 100, height: 100 } }, { op: "sort", parent: "0:1", by: "position" }], { newId });
    const o3 = applyPlan(d, p3);
    const order = childrenOf(o3, "0:1", buildChildIndex(o3)).map((n) => n.id).reverse();
    expect(order.indexOf(p3.refs["neu"]!)).toBeGreaterThan(order.indexOf("s2"));
  });
});
