import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { matchLayers, snapshot } from "../src/animate.ts";
import { applyState, chainAt, clickSuppressed, DRAG_THRESHOLD, dragDirection, startsDrag, swipeTrigger, deviceFor, deviceFrame, findInteraction, interactionSource, navigationScreen, screenHits, screensOf, scrollRange, topFrameOf, uprightScreens, variantChoices, variantHost, variantTarget } from "../src/prototype.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

// Komponentenset „Knopf“ mit zwei Varianten; Variante „aus“ wechselt bei Hover zu „an“.
// Bildschirm s1: Instanz (Knopf), Karte mit verschachteltem Knopf, Liste (scrollt) – s2 ist Navigationsziel.
const doc: MoqliDocument = {
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    d: node("d", null, "!", { type: "document" }), p: node("p", "d", "a", { type: "page" }),
    set: node("set", "p", "z", { type: "component-set", transform: [1, 0, 0, 1, 1000, 0], size: { x: 200, y: 100 } }),
    off: node("off", "set", "a", { type: "component", size: { x: 40, y: 20 }, prototype: { interactions: [{ trigger: "hover", actions: [{ type: "change-to", target: "on" }] }] } }),
    on: node("on", "set", "b", { type: "component", size: { x: 60, y: 20 }, transform: [1, 0, 0, 1, 0, 50] }),
    offLabel: node("offLabel", "off", "a", { type: "text", ext: { figma: { overrideKey: "1:1" } } }),
    card: node("card", "p", "y", { type: "component", transform: [1, 0, 0, 1, 2000, 0], size: { x: 100, y: 100 } }),
    cardBtn: node("cardBtn", "card", "a", { type: "instance", component: { componentId: "off", overrides: [] }, transform: [1, 0, 0, 1, 10, 10], ext: { figma: { overrideKey: "2:2" } } }),
    s1: node("s1", "p", "a", { size: { x: 300, y: 200 }, clipsContent: true, prototype: { start: { name: "Start" }, scroll: "vertical" } }),
    btn: node("btn", "s1", "a", { type: "instance", component: { componentId: "off", overrides: [] }, transform: [1, 0, 0, 1, 10, 10], size: { x: 40, y: 20 },
      prototype: { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "s2" }] }] },
      derived: { instance: [{ path: ["1:1"], props: { transform: [1, 0, 0, 1, 3, 3] } }] } }),
    cardInst: node("cardInst", "s1", "b", { type: "instance", component: { componentId: "card", overrides: [] }, transform: [1, 0, 0, 1, 100, 100], size: { x: 100, y: 100 },
      derived: { instance: [{ path: ["2:2"], props: { transform: [1, 0, 0, 1, 10, 10], size: { x: 40, y: 20 } } }, { path: ["2:2", "1:1"], props: { transform: [1, 0, 0, 1, 1, 1] } }] } }),
    tall: node("tall", "s1", "c", { transform: [1, 0, 0, 1, 0, 150], size: { x: 300, y: 400 } }),
    sec: node("sec", "p", "b", { type: "section" }),
    s2: node("s2", "sec", "a", { size: { x: 300, y: 200 } }),
  },
};
const view = { doc, children: buildChildIndex(doc) };

describe("Prototyp", () => {
  it("stellt gespiegelte und gedrehte Bildschirme aufrecht, ohne andere zu ändern", () => {
    const flipped = { ...doc, nodes: { ...doc.nodes, s1: { ...doc.nodes.s1!, transform: [-1, 0, 0, 1, 800, 50] as [number, number, number, number, number, number] }, s2: { ...doc.nodes.s2!, transform: [0, 1, -1, 0, 400, 0] as [number, number, number, number, number, number] } } };
    const v = { doc: flipped, children: buildChildIndex(flipped) };
    const up = uprightScreens(v, "p");
    expect(up.doc.nodes.s1!.transform).toEqual([1, 0, 0, 1, 500, 50]);
    expect(up.doc.nodes.s2!.transform).toEqual([1, 0, 0, 1, 200, 0]);
    expect(up.children.get("p")!.find((n) => n.id === "s1")).toBe(up.doc.nodes.s1);
    expect(up.children.get("sec")![0]).toBe(up.doc.nodes.s2);
    expect(up.doc.nodes.btn).toBe(flipped.nodes.btn);
    expect(uprightScreens(view, "p")).toBe(view);
  });

  it("findet Bildschirme, Abläufe und den obersten Frame (auch in Abschnitten)", () => {
    const s = screensOf(view, "p");
    expect(s.frames.map((n) => n.id)).toEqual(["s1", "s2", "card"]);
    expect(s.flows.map((n) => n.id)).toEqual(["s1"]);
    expect(topFrameOf(doc, "btn")).toBe("s1");
    expect(topFrameOf(doc, "s2")).toBe("s2");
  });

  it("Treffer: innerster Knoten zuerst, Interaktion der Komponente gilt für die Instanz", () => {
    const hits = screenHits(view, "s1");
    const chain = chainAt(hits, 15, 15);
    expect(chain.map((h) => h.address)).toEqual(["btn;1:1", "btn", "s1"]);
    expect(findInteraction(doc, chain, "click")?.hit.address).toBe("btn");
    expect(findInteraction(doc, chain, "hover")?.hit.address).toBe("btn");
    // außerhalb des beschneidenden Frames: nichts
    expect(chainAt(hits, 15, 500)).toEqual([]);
  });

  it("Variante wechseln an einer Instanz direkt im Bildschirm", () => {
    const chain = chainAt(screenHits(view, "s1"), 15, 15);
    const host = variantHost(doc, chain, "on")!;
    expect(host.address).toBe("btn");
    const v = applyState(view, { variants: new Map([["btn", "on"]]), scroll: new Map() });
    expect(v.doc.nodes.btn!.component!.componentId).toBe("on");
    expect(v.doc.nodes.btn!.size).toEqual({ x: 60, y: 20 });
    expect(v.doc.nodes.btn!.derived?.instance).toBeUndefined();
    expect(v.children.get("s1")!.find((n) => n.id === "btn")!.component!.componentId).toBe("on");
    expect(doc.nodes.btn!.component!.componentId).toBe("off"); // Original unverändert
  });

  it("Variante wechseln an einer verschachtelten Instanz (Override an der äußeren Instanz)", () => {
    const chain = chainAt(screenHits(view, "s1"), 115, 115);
    expect(chain[0]!.address).toBe("cardInst;2:2/1:1");
    const host = variantHost(doc, chain, "on")!;
    expect(host.address).toBe("cardInst;2:2");
    const v = applyState(view, { variants: new Map([[host.address, "on"]]), scroll: new Map() });
    const inst = v.doc.nodes.cardInst!;
    expect(inst.component!.overrides).toEqual([{ path: ["2:2"], props: { swapComponentId: "on", size: { x: 60, y: 20 } } }]);
    expect(inst.derived!.instance).toEqual([{ path: ["2:2"], props: { transform: [1, 0, 0, 1, 10, 10] } }]);
    const swapped = screenHits(v, "s1").find((h) => h.address === "cardInst;2:2")!;
    expect(swapped.node.component!.componentId).toBe("on");
    expect(swapped.bounds).toEqual({ x: 110, y: 110, w: 60, h: 20 });
  });

  it("Scrollen verschiebt die Kinder innerhalb der Grenzen", () => {
    expect(scrollRange(view, "s1", "vertical")).toEqual({ x: 0, y: 350 });
    const v = applyState(view, { variants: new Map(), scroll: new Map([["s1", { x: 0, y: 100 }]]) });
    expect(v.doc.nodes.tall!.transform[5]).toBe(50);
    expect(v.doc.nodes.btn!.transform[5]).toBe(-90);
    expect(chainAt(screenHits(v, "s1"), 15, 60)[0]!.address).toBe("tall");
  });

  it("Gerät nach Breite und Rahmenmaße", () => {
    expect([deviceFor("auto", 390), deviceFor("auto", 834), deviceFor("auto", 1440), deviceFor("none", 390)]).toEqual(["phone", "tablet", "desktop", "none"]);
    const ph = deviceFrame("phone", 390, 844);
    expect(ph.inset.top).toBe(14);
    expect(ph.screenRadius).toBe(55);
    expect(deviceFrame("desktop", 1440, 900).inset).toEqual({ top: 36, right: 1, bottom: 1, left: 1 });
    expect(deviceFrame("none", 100, 100).inset.top).toBe(0);
  });
});

describe("Navigationsziel als Bildschirm", () => {
  const view = { doc, children: buildChildIndex(doc) };
  it("oberster Frame bleibt Bildschirm, auch im Abschnitt", () => {
    expect(navigationScreen(view, "s1")).toEqual({ screen: "s1" });
    expect(navigationScreen(view, "s2")).toEqual({ screen: "s2" });
  });
  it("innere Ebene führt zu ihrem Bildschirm und scrollt dorthin", () => {
    expect(navigationScreen(view, "tall")).toEqual({ screen: "s1", inner: "tall" });
  });
  it("Abschnitt und Seite führen zum ersten Bildschirm (Startpunkt zuerst)", () => {
    expect(navigationScreen(view, "sec")).toEqual({ screen: "s2" });
    expect(navigationScreen(view, "p")?.screen).toBe("s1");
  });
  it("unbekannte Ziele führen nirgendwohin", () => {
    expect(navigationScreen(view, "fehlt")).toBeUndefined();
  });
});

describe("Interaktive Komponenten (Variante wechseln im Set)", () => {
  it("bietet die Varianten des Sets an Variante, Ebene darin und Instanz an", () => {
    const ids = (n: string) => variantChoices(doc, doc.nodes[n]!, view.children).map((g) => [g.set, g.variants.map((v) => v.id)]);
    expect(ids("off")).toEqual([["set", ["off", "on"]]]);
    expect(ids("offLabel")).toEqual([["set", ["off", "on"]]]);
    expect(ids("btn")).toEqual([["set", ["off", "on"]]]);
    // Instanz in einer Einzelkomponente: nur ihr Set; ein normaler Bildschirm: nichts
    expect(ids("cardBtn")).toEqual([["set", ["off", "on"]]]);
    expect(ids("s1")).toEqual([]);
  });

  it("Interaktion an einer Ebene der Variante wirkt in Instanzen und wechselt die Instanz", () => {
    const d: MoqliDocument = { ...doc, nodes: { ...doc.nodes, offLabel: { ...doc.nodes.offLabel!, prototype: { interactions: [{ trigger: "click", actions: [{ type: "change-to", target: "on", transition: { type: "smart-animate", duration: 0.3 } }] }] } } } };
    const v = { doc: d, children: buildChildIndex(d) };
    const chain = chainAt(screenHits(v, "s1"), 15, 15);
    const found = findInteraction(d, chain, "click")!;
    expect(found.hit.address).toBe("btn;1:1");
    expect(interactionSource(d, found.hit, found.interaction)).toBe("off");
    const host = variantHost(d, chain.slice(found.index), "on")!;
    expect(host.address).toBe("btn");
    expect(variantTarget(d, "off", "on", "off", v.children)).toBe("on");
  });

  it("Quelle der Interaktion: geerbt von der Variante, eigene der Instanz ohne Quelle", () => {
    const chain = chainAt(screenHits(view, "s1"), 15, 15);
    const btn = chain.find((h) => h.address === "btn")!;
    const hover = findInteraction(doc, chain, "hover")!.interaction;
    const click = findInteraction(doc, chain, "click")!.interaction;
    expect(interactionSource(doc, btn, hover)).toBe("off");
    expect(interactionSource(doc, btn, click)).toBeUndefined();
  });

  // Set mit zwei Eigenschaften: Interaktionen nur an den kleinen Varianten, Instanz zeigt „Größe=L“
  const two: MoqliDocument = {
    ...doc,
    nodes: {
      ...doc.nodes,
      sw: node("sw", "p", "x", { type: "component-set", name: "Schalter" }),
      aS: node("aS", "sw", "a", { type: "component", name: "Zustand=Aus, Größe=S" }),
      nS: node("nS", "sw", "b", { type: "component", name: "Zustand=An, Größe=S" }),
      aL: node("aL", "sw", "c", { type: "component", name: "Zustand=Aus, Größe=L" }),
      nL: node("nL", "sw", "d", { type: "component", name: "Zustand=An, Größe=L" }),
      other: node("other", "p", "w", { type: "component-set", name: "Kopie" }),
      oN: node("oN", "other", "a", { type: "component", name: "Größe=L, Zustand=An" }),
      plain: node("plain", "p", "v", { type: "component-set" }),
      p1: node("p1", "plain", "a", { type: "component", name: "Eins" }),
      p2: node("p2", "plain", "b", { type: "component", name: "Zwei" }),
    },
  };
  const ix = buildChildIndex(two);

  it("löst das Ziel über die Varianteneigenschaften auf: nur geänderte Eigenschaften wechseln", () => {
    expect(variantTarget(two, "aL", "nS", "aS", ix)).toBe("nL");
    expect(variantTarget(two, "nL", "aS", "nS", ix)).toBe("aL");
    // ohne Quelle (eigene Interaktion der Instanz): genau das Ziel
    expect(variantTarget(two, "aL", "nS", undefined, ix)).toBe("nS");
    // Ziel aus einem anderen Set mit gleichen Eigenschaften: Variante des Instanz-Sets
    expect(variantTarget(two, "aS", "oN", undefined, ix)).toBe("nL");
    // Namen ohne Eigenschaften: das Ziel selbst, fremde Ziele nicht
    expect(variantTarget(two, "p1", "p2", "p1", ix)).toBe("p2");
    expect(variantTarget(two, "p1", "aS", undefined, ix)).toBeUndefined();
  });

  it("Smart Animate zwischen Varianten: gleichnamige Ebenen werden einander zugeordnet", () => {
    const d: MoqliDocument = { ...doc, nodes: { ...doc.nodes,
      knobOff: node("knobOff", "off", "b", { name: "Knopf", type: "ellipse", transform: [1, 0, 0, 1, 2, 2] }),
      knobOn: node("knobOn", "on", "a", { name: "Knopf", type: "ellipse", transform: [1, 0, 0, 1, 40, 2] }),
    } };
    const v = { doc: d, children: buildChildIndex(d) };
    const after = applyState(v, { variants: new Map([["btn", "on"]]), scroll: new Map() });
    const a = snapshot(v.doc, "s1", v.children), b = snapshot(after.doc, "s1", after.children);
    const knob = (sn: typeof a) => Object.values(sn.doc.nodes).find((n) => n.name === "Knopf" && sn.doc.nodes[n.parentId ?? ""]?.name === "btn")!;
    const ka = knob(a), kb = knob(b);
    expect(ka.transform[4]).toBe(2);
    expect(kb.transform[4]).toBe(40);
    expect(matchLayers(a, b).get(kb.id)).toBe(ka.id);
  });

  it("Instanz einer Set-Kopie wechselt in ihrem eigenen Set", () => {
    const d: MoqliDocument = { ...two, nodes: { ...two.nodes, s3: node("s3", "p", "u", { size: { x: 100, y: 100 }, transform: [1, 0, 0, 1, 0, 600] }), si: node("si", "s3", "a", { type: "instance", component: { componentId: "aS", overrides: [] } }) } };
    const v = { doc: d, children: buildChildIndex(d) };
    const chain = chainAt(screenHits(v, "s3"), 5, 605);
    expect(variantHost(d, chain, "oN")?.address).toBe("si");
    expect(variantTarget(d, "aS", "oN", undefined, v.children)).toBe("nL");
    expect(variantHost(d, chain, "on")).toBeUndefined();
  });
});

describe("Zeigergesten: Klick, Ziehen, Wischen", () => {
  it("„Ziehen“ beginnt erst nach einer Bewegung über die Schwelle, nie beim reinen Klick", () => {
    expect(startsDrag({ dx: 0, dy: 0, drag: 0 })).toBe(false);
    expect(startsDrag({ dx: 2, dy: 2, drag: 0 })).toBe(false);
    expect(startsDrag({ dx: DRAG_THRESHOLD, dy: 0, drag: 0 })).toBe(true);
    expect(startsDrag({ dx: 0, dy: -5, drag: 1 })).toBe(true);
    // ohne Interaktion „Ziehen“ nie
    expect(startsDrag({ dx: 50, dy: 0 })).toBe(false);
  });

  it("andere Gesten haben Vorrang, wenn sie schon laufen oder näher am Zeiger liegen", () => {
    for (const mode of ["edge", "sheet", "scroll", "swipe", "drag"]) expect(startsDrag({ dx: 20, dy: 0, drag: 0, mode })).toBe(false);
    // scrollender Container innen bzw. dieselbe Ebene: Scrollen
    expect(startsDrag({ dx: 0, dy: 10, drag: 1, scroll: 0 })).toBe(false);
    expect(startsDrag({ dx: 0, dy: 10, drag: 1, scroll: 1 })).toBe(false);
    // Ebene mit „Ziehen“ in einer scrollenden Liste: Ziehen
    expect(startsDrag({ dx: 0, dy: 10, drag: 0, scroll: 2 })).toBe(true);
    // Wischen an derselben oder einer inneren Ebene gewinnt, an einer äußeren nicht
    expect(startsDrag({ dx: -10, dy: 0, drag: 0, swipe: 0 })).toBe(false);
    expect(startsDrag({ dx: -10, dy: 0, drag: 2, swipe: 1 })).toBe(false);
    expect(startsDrag({ dx: -10, dy: 0, drag: 0, swipe: 3 })).toBe(true);
  });

  it("Klick bleibt nach Ziehen, langem Drücken oder größerer Bewegung aus", () => {
    expect(clickSuppressed(0, 0, undefined, false)).toBe(false);
    expect(clickSuppressed(5, 0, undefined, false)).toBe(false);
    expect(clickSuppressed(5, 0, "drag", false)).toBe(true);
    expect(clickSuppressed(0, 0, undefined, true)).toBe(true);
    expect(clickSuppressed(0, 9, undefined, false)).toBe(true);
  });

  it("Wischrichtung beim Loslassen und Zugrichtung", () => {
    expect(swipeTrigger(-50, 5)).toBe("swipe-left");
    expect(swipeTrigger(50, 0)).toBe("swipe-right");
    expect(swipeTrigger(0, -60)).toBe("swipe-up");
    expect(swipeTrigger(3, 45)).toBe("swipe-down");
    expect(swipeTrigger(30, 0)).toBeUndefined();
    expect(swipeTrigger(50, 45)).toBeUndefined();
    expect(dragDirection(-4, 1)).toBe("swipe-left");
    expect(dragDirection(1, 4)).toBe("swipe-down");
  });
});
