import { describe, expect, it } from "vitest";
import type { Color, MoqliDocument, Node, Paint } from "@moqli/model";
import { resolveTree } from "@moqli/model";
import { accessibilitySteps, apcaContrast, backdropOf, checkAccessibility, checkContrast, contrastRatio } from "../src/index.ts";
import { LayerIndex } from "../src/a11y.ts";

const c = (hex: string): Color => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a: 1 });
const solid = (hex: string, opacity = 1): Paint => ({ type: "solid", color: c(hex), opacity, visible: true, blendMode: "normal" });
const node = (id: string, type: Node["type"], parentId: string | null, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (id: string, parentId: string, x: number, y: number, fill: string, fontSize = 14, fontWeight = 400) => node(id, "text", parentId, x, y, 100, 20, {
  fills: [solid(fill)],
  text: { characters: "Hallo", autoResize: "none", style: { fontFamily: "Inter", fontStyle: "Regular", fontWeight, fontSize, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } },
});

const nodes = [
  node("0:0", "document", null, 0, 0, 0, 0),
  node("p", "page", "0:0", 0, 0, 0, 0, { background: c("#eeeeee") }),
  node("f", "frame", "p", 0, 0, 400, 300, { fills: [solid("#ffffff")], clipsContent: true }),
  text("t1", "f", 10, 10, "#777777"),                // grau auf weiß: 4,48 → knapp durchgefallen
  node("b", "rectangle", "f", 0, 100, 400, 60, { fills: [solid("#1a1a1a")] }),
  text("t2", "f", 10, 110, "#ffffff"),               // weiß auf fast schwarz
  text("t3", "f", 10, 200, "#949494", 24),           // großer Text, 3:1 reicht
  node("half", "rectangle", "f", 200, 240, 400, 60, { fills: [solid("#000000", 0.5)] }),
  text("t4", "f", 150, 250, "#000000"),             // Hintergrund nur teilweise
];
const doc = { modelVersion: 0, name: "T", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, assets: {}, variables: {}, variableCollections: {} } satisfies MoqliDocument;

describe("Kontrastprüfung", () => {
  it("rechnet Verhältnis und APCA wie die Referenzwerte", () => {
    expect(contrastRatio(c("#000000"), c("#ffffff"))).toBeCloseTo(21, 5);
    expect(contrastRatio(c("#777777"), c("#ffffff"))).toBeCloseTo(4.48, 2);
    expect(apcaContrast(c("#000000"), c("#ffffff"))).toBeCloseTo(106.04, 1);
    expect(apcaContrast(c("#ffffff"), c("#000000"))).toBeCloseTo(-107.88, 1);
  });

  it("findet Hintergrund, Textgröße und Stufe", () => {
    const r = checkContrast(resolveTree(doc, "f")!, { backdrop: backdropOf(doc, "f") });
    const by = Object.fromEntries(r.map((x) => [x.address, x]));
    expect(by.t1).toMatchObject({ level: "fail", required: 4.5, backgroundFrom: "f" });
    expect(by.t2).toMatchObject({ level: "AAA", backgroundFrom: "b" });
    expect(by.t2!.ratio).toBeGreaterThan(15);
    expect(by.t3).toMatchObject({ large: true, required: 3, level: "AA" });
    expect(by.t4!.uncertain).toContain("Hintergrund nur teilweise hinter dem Text");
    expect(checkContrast(resolveTree(doc, "f")!, { onlyFailing: true }).map((x) => x.address)).toEqual(["t1"]);
  });

  it("Hintergrund außerhalb eines Frames: Seitenfarbe", () => {
    expect(backdropOf(doc, "f")).toMatchObject(c("#eeeeee"));
  });
});

describe("Barrierefreiheits-Prüfer", () => {
  const comp = (id: string, name: string, parentId: string | null = "p"): Node => node(id, "component", parentId, 0, 0, 10, 10, { name });
  const inst = (id: string, compId: string, x: number, y: number, w: number, h: number, name = "Instanz") => node(id, "instance", "g", x, y, w, h, { name, component: { componentId: compId, overrides: [] } });
  const list = [
    node("0:0", "document", null, 0, 0, 0, 0),
    node("p", "page", "0:0", 0, 0, 0, 0),
    node("set", "component-set", "p", 0, 0, 10, 10, { name: "Icon Button" }),
    comp("ib", "Size=Small", "set"),
    comp("btn", "Button"),
    node("g", "frame", "p", 0, 0, 400, 300, { fills: [solid("#ffffff")] }),
    inst("i1", "ib", 10, 10, 16, 16),                   // zu klein, ohne Namen
    { ...inst("i2", "btn", 10, 50, 120, 32), },          // mit Text, 32 px hoch → Hinweis 44
    text("t", "i2", 0, 0, "#000000"),
    node("img", "rectangle", "g", 200, 10, 50, 50, { fills: [{ type: "image", imageHash: "x", scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" }] }),
    text("h1", "g", 10, 100, "#000000"),
    text("h3", "g", 10, 140, "#000000"),
  ];
  // Text der Schaltfläche liegt in der Instanz – im aufgelösten Baum hängt er unter der Komponente
  list.find((n) => n.id === "t")!.parentId = "btn";
  const d = { modelVersion: 0, name: "T", rootId: "0:0", nodes: Object.fromEntries(list.map((n) => [n.id, n])), paths: {}, assets: {}, variables: {}, variableCollections: {} } satisfies MoqliDocument;

  it("findet Zielgröße, fehlende Namen, Alternativtext und Überschriftensprünge", () => {
    const r = checkAccessibility(d, resolveTree(d, "g")!, { annotations: { h1: { role: "heading", level: 1 }, h3: { role: "heading", level: 3 } } });
    const of = (rule: string) => r.issues.filter((i) => i.rule === rule).map((i) => `${i.address}:${i.severity}`);
    expect(of("target-size")).toEqual(["i1:error", "i2:info"]);
    expect(of("missing-name")).toEqual(["i1:error"]);
    expect(of("missing-alt")).toEqual(["img:warning"]);
    expect(of("heading-order")).toEqual(["h3:warning"]);
    expect(r.focus.map((f) => f.address)).toEqual(["i1", "i2"]);
  });

  it("Innenleben eines Bedienelements zählt nicht über den Namen als zweiter Fokusstopp (D9: „Tab title“ im Reiter)", () => {
    const ns = [node("0:0", "document", null, 0, 0, 0, 0), node("p", "page", "0:0", 0, 0, 0, 0), node("s", "frame", "p", 0, 0, 390, 844, { fills: [solid("#ffffff")] }),
      node("tab", "frame", "s", 0, 0, 120, 48, { name: "Tab" }), node("title", "frame", "tab", 8, 8, 100, 32, { name: "Tab title" }), text("tt", "title", 0, 0, "#000000"),
      // daneben ein eigener zweiter Reiter: zählt
      node("tab2", "frame", "s", 130, 0, 120, 48, { name: "Tab" }), text("tt2", "tab2", 8, 8, "#000000")];
    const dd = { modelVersion: 0, name: "T", rootId: "0:0", nodes: Object.fromEntries(ns.map((x) => [x.id, x])), paths: {}, assets: {}, variables: {}, variableCollections: {} } satisfies MoqliDocument;
    expect(checkAccessibility(dd, resolveTree(dd, "s")!).focus.map((f) => f.address)).toEqual(["tab", "tab2"]);
    // ausdrücklich annotierte Rolle im Innenleben zählt weiter
    expect(checkAccessibility(dd, resolveTree(dd, "s")!, { annotations: { title: { role: "button" } } }).focus.map((f) => f.address)).toEqual(["tab", "title", "tab2"]);
  });

  it("Ebenen mit Klick-Interaktion sind Bedienelemente (Fokus, Name, Zielgröße)", () => {
    const back = node("zurueck", "vector", "s", 8, 8, 20, 20, { name: "Pfeil", fills: [solid("#000000")], prototype: { interactions: [{ trigger: "click", actions: [{ type: "back" }] }] } as Node["prototype"] });
    const hover = node("deko", "rectangle", "s", 60, 8, 40, 40, { fills: [solid("#000000")], prototype: { interactions: [{ trigger: "hover", actions: [{ type: "back" }] }] } as Node["prototype"] });
    const ns = [node("0:0", "document", null, 0, 0, 0, 0), node("p", "page", "0:0", 0, 0, 0, 0), node("s", "frame", "p", 0, 0, 390, 844, { fills: [solid("#ffffff")] }), back, hover];
    const dd = { modelVersion: 0, name: "T", rootId: "0:0", nodes: Object.fromEntries(ns.map((x) => [x.id, x])), paths: {}, assets: {}, variables: {}, variableCollections: {} } satisfies MoqliDocument;
    const r = checkAccessibility(dd, resolveTree(dd, "s")!);
    expect(r.focus.map((f) => f.address)).toEqual(["zurueck"]);
    expect(r.issues.filter((i) => i.address === "zurueck").map((i) => i.rule).sort()).toEqual(["missing-name", "target-size"]);
    // mit Namen annotiert: nur noch die Zielgröße
    const named = checkAccessibility(dd, resolveTree(dd, "s")!, { annotations: { zurueck: { label: "Zurück" } } });
    expect(named.issues.filter((i) => i.address === "zurueck").map((i) => i.rule)).toEqual(["target-size"]);
  });

  it("Instanzen aus Bibliotheken: Zielgröße und Innenleben prüft die Bibliothek, der Name bleibt Pflicht", () => {
    const lib = {
      ...d, nodes: {
        ...d.nodes,
        lp: node("lp", "page", "0:0", 0, 0, 0, 0, { internal: true }),
        lb: { ...comp("lb", "Icon Button", "lp") },
        limg: node("limg", "rectangle", "lb", 0, 0, 10, 10, { fills: [{ type: "image", imageHash: "x", scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" }] }),
        lbtn: { ...comp("lbtn", "Button"), library: { id: "L", key: "k", version: 1 } },
        i3: inst("i3", "lb", 300, 200, 16, 16, "Schließen"),
        i4: inst("i4", "lbtn", 300, 250, 16, 16),
      },
    } satisfies MoqliDocument;
    const r = checkAccessibility(lib, resolveTree(lib, "g")!);
    const at = (a: string) => r.issues.filter((i) => i.address.split(";")[0] === a).map((i) => i.rule);
    expect(at("i3")).toEqual(["missing-name"]);
    expect(at("i4")).toEqual(["missing-name"]);
    expect(r.issues.some((i) => i.rule === "missing-alt" && i.address.includes("limg"))).toBe(false);
    expect(r.libraryInstances).toBe(2);
    expect(r.focus.map((f) => f.address)).toContain("i3");
    // auf Wunsch doch mitprüfen
    const all = checkAccessibility(lib, resolveTree(lib, "g")!, { includeLibrary: true });
    expect(all.issues.filter((i) => i.address.split(";")[0] === "i3").map((i) => i.rule).sort()).toEqual(["missing-alt", "missing-name", "target-size"]);
    expect(all.libraryInstances).toBe(0);
  });

  it("Annotationen beheben Befunde, dekorativ blendet aus, Fokus folgt der Annotation", () => {
    const r = checkAccessibility(d, resolveTree(d, "g")!, { annotations: { i1: { label: "Schließen", order: 2 }, i2: { order: 1 }, img: { decorative: true } } });
    expect(r.issues.filter((i) => i.severity !== "info").map((i) => i.rule)).toEqual(["target-size"]); // Name behebt nicht die Größe
    expect(r.focus.map((f) => f.address)).toEqual(["i2", "i1"]);
    expect(r.issues.some((i) => i.rule === "focus-order" && i.severity === "info")).toBe(true);
  });
});

describe("Nicht-Text-Kontrast (1.4.11)", () => {
  const stroke = (hex: string, weight = 1) => ({ paints: [solid(hex)], weight, align: "inside" as const, join: "miter" as const, cap: "none" as const });
  const list = [
    node("0:0", "document", null, 0, 0, 0, 0),
    node("p", "page", "0:0", 0, 0, 0, 0),
    node("g", "frame", "p", 0, 0, 400, 400, { fills: [solid("#ffffff")] }),
    // Eingabefeld mit hellgrauem Rand (1,5 : 1) → Fehler; mit dunklem Rand → in Ordnung
    node("in1", "frame", "g", 10, 10, 200, 40, { name: "Text field", fills: [solid("#ffffff")], stroke: stroke("#dddddd") }),
    node("in2", "frame", "g", 10, 60, 200, 40, { name: "Text field", fills: [solid("#ffffff")], stroke: stroke("#767676") }),
    // Eingabefeld nur mit Unterstrich als Kind
    node("in3", "frame", "g", 10, 110, 200, 40, { name: "Eingabe" }),
    node("in3line", "rectangle", "in3", 0, 38, 200, 2, { fills: [solid("#333333")] }),
    // Checkbox: Beschriftung plus kleines Kästchen mit zu hellem Rand
    node("cb", "frame", "g", 10, 160, 200, 24, { name: "Checkbox" }),
    node("cbBox", "rectangle", "cb", 0, 2, 20, 20, { stroke: stroke("#cccccc", 2) }),
    node("cbLabel", "text", "cb", 28, 2, 100, 20, { fills: [solid("#000000")], text: { characters: "Merken", autoResize: "none", style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } } }),
    // Icon-Schaltfläche ohne Text: helles Icon auf weiß → Fehler; Eingabefeld ohne jeden Rand → Warnung
    node("ib", "frame", "g", 300, 10, 44, 44, { name: "Icon Button" }),
    node("icon", "vector", "ib", 12, 12, 20, 20, { fills: [solid("#bbbbbb")] }),
    node("ib2", "frame", "g", 300, 60, 44, 44, { name: "Icon Button", fills: [solid("#0f6cbd")] }),
    node("icon2", "vector", "ib2", 12, 12, 20, 20, { fills: [solid("#ffffff")] }),
    node("in4", "frame", "g", 10, 200, 200, 40, { name: "Suche" }), // als Suchfeld annotiert, ohne Rand
    node("sw", "frame", "g", 10, 250, 24, 24, { name: "switch-horizontal" }), // Icon mit Schalter-Namen: ohne Rand kein Befund
    node("swv", "vector", "sw", 2, 2, 20, 20, { stroke: stroke("#000000") }),
    node("dis", "frame", "g", 10, 300, 200, 40, { name: "Text field disabled", stroke: stroke("#eeeeee") }),
    // annotierte Grafik
    node("chart", "vector", "g", 250, 200, 100, 100, { fills: [solid("#eeeeee")] }),
  ];
  const d = { modelVersion: 0, name: "T", rootId: "0:0", nodes: Object.fromEntries(list.map((n) => [n.id, n])), paths: {}, assets: {}, variables: {}, variableCollections: {} } satisfies MoqliDocument;

  it("prüft Ränder von Eingabeelementen, Icons ohne Text und annotierte Grafiken", () => {
    const r = checkAccessibility(d, resolveTree(d, "g")!, { annotations: { chart: { role: "img", label: "Umsatz" }, in4: { role: "searchbox", label: "Suche" } } });
    const of = r.issues.filter((i) => i.rule === "non-text-contrast").map((i) => `${i.address}:${i.severity}`).sort();
    expect(of).toEqual(["cb:error", "chart:error", "ib:error", "in1:error", "in4:warning"]);
    const by = Object.fromEntries(r.nonText.map((x) => [x.address, x]));
    expect(by.in2!.ratio).toBeGreaterThanOrEqual(4.5);
    expect(by.in3!.ratio).toBeGreaterThan(10); // Unterstrich zählt als Rand
    expect(by.ib2!.ratio).toBeGreaterThan(4); // weißes Icon auf blauer Fläche
    expect(by.in1!.ratio).toBeLessThan(1.5);
    expect(r.issues.find((i) => i.address === "in1" && i.rule === "non-text-contrast")!.message).toMatch(/^Rand oder Fläche des Eingabeelements: Kontrast 1,\d\d : 1 – mindestens 3 : 1$/);
  });

  it("dekorativ markierte Elemente bleiben außen vor", () => {
    const r = checkAccessibility(d, resolveTree(d, "g")!, { annotations: { in1: { decorative: true }, ib: { decorative: true } } });
    expect(r.issues.some((i) => i.rule === "non-text-contrast" && (i.address === "in1" || i.address === "ib"))).toBe(false);
  });
});

describe("Modale Dialoge", () => {
  it("nimmt den Hintergrund unter einem Scrim aus der Fokusreihenfolge", () => {
    const ns = [
      node("0:0", "document", null, 0, 0, 0, 0),
      node("p", "page", "0:0", 0, 0, 0, 0),
      node("s", "frame", "p", 0, 0, 800, 600, { fills: [solid("#ffffff")] }),
      node("menu", "frame", "s", 0, 0, 100, 44, { name: "Button Menü", position: "a" }),
      node("scrim", "rectangle", "s", 0, 0, 800, 600, { position: "b", fills: [solid("#000000", 0.32)] }),
      node("dlg", "frame", "s", 200, 150, 400, 300, { name: "Dialog", position: "c", fills: [solid("#ffffff")] }),
      node("ok", "frame", "dlg", 20, 240, 120, 44, { name: "Button OK" }),
    ];
    const d = { modelVersion: 0, name: "M", rootId: "0:0", nodes: Object.fromEntries(ns.map((n) => [n.id, n])), paths: {}, assets: {}, variables: {}, variableCollections: {} } satisfies MoqliDocument;
    const r = checkAccessibility(d, resolveTree(d, "s")!);
    expect(r.focus.map((f) => f.address)).toEqual(["ok"]);
    expect(r.modal).toEqual({ address: "dlg", name: "Dialog", inert: 1 });
    // ohne Scrim zählt alles
    const { scrim: _, ...rest } = d.nodes;
    const open = { ...d, nodes: rest };
    expect(checkAccessibility(open, resolveTree(open, "s")!).focus.map((f) => f.address).sort()).toEqual(["menu", "ok"]);
  });
});

describe("Kontrastprüfung in großen Frames (Strang AI)", () => {
  it("findet mit dem Raster dieselben Hintergründe wie ohne", () => {
    // Pseudozufall: Flächen in allen Größen (auch über viele Rasterzellen), halbtransparent, dazwischen Texte
    let s = 7;
    const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
    const hex = () => "#" + Array.from({ length: 3 }, () => Math.floor(rnd() * 256).toString(16).padStart(2, "0")).join("");
    const viele: Node[] = [node("0:0", "document", null, 0, 0, 0, 0), node("p", "page", "0:0", 0, 0, 0, 0), node("F", "frame", "p", 0, 0, 3000, 9000, { fills: [solid("#ffffff")] })];
    for (let i = 0; i < 600; i++) {
      const groß = rnd() < 0.05;
      const w = groß ? 2000 + rnd() * 6000 : 20 + rnd() * 400, h = groß ? 2000 + rnd() * 6000 : 20 + rnd() * 300;
      const x = rnd() * 3000 - 200, y = rnd() * 9000 - 200;
      if (rnd() < 0.35) viele.push(text(`t${i}`, "F", x, y, hex(), 12 + Math.floor(rnd() * 16)));
      else viele.push(node(`r${i}`, "rectangle", "F", x, y, w, h, { fills: [solid(hex(), rnd() < 0.5 ? 1 : 0.4 + rnd() * 0.5)] }));
    }
    const d = { ...doc, nodes: Object.fromEntries(viele.map((n) => [n.id, n])) } satisfies MoqliDocument;
    const tree = resolveTree(d, "F")!;
    const mitRaster = checkContrast(tree);
    const zelle = LayerIndex.CELL;
    LayerIndex.CELL = 1e12; // eine Zelle: wie die frühere Suche über alle Flächen
    try {
      expect(mitRaster).toEqual(checkContrast(tree));
    } finally { LayerIndex.CELL = zelle; }
    expect(mitRaster.length).toBeGreaterThan(150);
    expect(mitRaster.some((r) => (r.uncertain?.length ?? 0) > 0)).toBe(true);
    expect(new Set(mitRaster.map((r) => r.backgroundFrom)).size).toBeGreaterThan(10);
  });
});

describe("Prüfung in Schritten (Strang AL)", () => {
  it("gibt bei großen Frames ab und liefert dasselbe wie am Stück, Reihenfolge wie die Tiefensuche", () => {
    const ns: Node[] = [node("0:0", "document", null, 0, 0, 0, 0), node("p", "page", "0:0", 0, 0, 0, 0), node("F", "frame", "p", 0, 0, 2000, 20000, { fills: [solid("#ffffff")] })];
    for (let i = 0; i < 400; i++) {
      const y = i * 48;
      ns.push(node(`b${i}`, "frame", "F", 10, y, i % 3 ? 120 : 20, 40, { name: i % 2 ? "Button" : "Text field", fills: [solid(i % 5 ? "#ffffff" : "#f4f4f4")], ...(i % 7 === 0 ? { visible: false } : {}) }));
      ns.push(text(`t${i}`, `b${i}`, 4, 4, i % 4 ? "#000000" : "#cccccc", 14));
      ns.push(node(`v${i}`, "vector", `b${i}`, 100, 10, 16, 16, { fills: [solid("#999999")] }));
    }
    const d = { ...doc, nodes: Object.fromEntries(ns.map((n) => [n.id, n])) } satisfies MoqliDocument;
    const tree = resolveTree(d, "F")!;
    const opts = { annotations: { b3: { decorative: true }, b8: { role: "button" as const, order: 2 }, b9: { role: "button" as const, order: 1 } } };
    const g = accessibilitySteps(d, tree, opts);
    let steps = 0, r = g.next();
    while (!r.done) { steps++; r = g.next(); }
    expect(steps).toBeGreaterThan(3);
    expect(r.value).toEqual(checkAccessibility(d, tree, opts));
    // Texte in Zeichenreihenfolge (Tiefensuche), ausgeblendete fehlen
    const order: string[] = [];
    const dfs = (x: typeof tree) => { if (!x.node.visible) return; if (x.node.type === "text") order.push(x.address); x.children.forEach(dfs); };
    dfs(tree);
    expect(order.length).toBe(342);
    expect(r.value.contrast.map((c) => c.address)).toEqual(order);
    expect(r.value.issues.some((i) => i.rule === "contrast")).toBe(true);
    expect(r.value.issues.some((i) => i.rule === "non-text-contrast")).toBe(true);
  });
});
