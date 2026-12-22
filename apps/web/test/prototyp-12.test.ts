import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node, type PrototypeInfo } from "@moqli/model";
import { actionAt, collectLinks, curveDistance, flagRect, inRect, linkCurve, moveFlowStart, moveItem, nextFlowName, pickLink, removeLink, retargetLink, sameRef, updateActionAt } from "../src/protolinks.ts";
import { deviceMigration, legacyDevice, pageFlows, pagePrototype } from "../src/protosettings.ts";
import { preservedScroll, scrollTarget, videoMediaOf } from "../src/protoplay.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const mkDoc = (nodes: Node[]): MoqliDocument => ({ modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {}, nodes: Object.fromEntries(nodes.map((n) => [n.id, n])) });

const proto: PrototypeInfo = {
  interactions: [
    { trigger: "click", actions: [{ type: "navigate", target: "s2" }, { type: "set-mode" }] },
    { trigger: "hover", actions: [{ type: "conditional", branches: [{ actions: [{ type: "overlay", target: "s3", adaptive: { compact: "s2" } }] }, { actions: [{ type: "navigate", target: "s1" }] }] }] },
  ],
  scroll: "vertical",
};

describe("Verbindungen (Welle 12.2)", () => {
  it("sammelt Pfeile auch aus Wenn/Sonst-Zweigen, mit Lage der Aktion", () => {
    const links = collectLinks([{ address: "btn", node: node("btn", "s1", "a", { prototype: proto }) }], new Set(["s1", "s2", "s3"]));
    expect(links.map((l) => [l.to, l.kind, l.ref.interaction, l.ref.path.join(".")])).toEqual([
      ["s2", "navigate", 0, "0"], ["s3", "overlay", 1, "0.0.0"], ["s1", "navigate", 1, "0.1.0"],
    ]);
    // Ziele, die keine obersten Frames sind, ergeben keinen Pfeil
    expect(collectLinks([{ address: "btn", node: node("btn", "s1", "a", { prototype: proto }) }], new Set(["s1"]))).toHaveLength(1);
  });

  it("findet und ersetzt Aktionen über den Pfad", () => {
    const list = proto.interactions![1]!.actions;
    expect(actionAt(list, [0, 1, 0])?.target).toBe("s1");
    expect(actionAt(list, [0, 5, 0])).toBeUndefined();
    const next = updateActionAt(list, [0, 0, 0], (a) => ({ ...a, target: "x" }));
    expect(actionAt(next, [0, 0, 0])?.target).toBe("x");
    expect(actionAt(list, [0, 0, 0])?.target).toBe("s3"); // unverändert
    expect(updateActionAt(list, [3], () => undefined)).toBe(list);
  });

  it("hängt das Ziel um (Frames je Breite fallen weg) und löscht Verbindungen", () => {
    const re = retargetLink(proto, { node: "btn", interaction: 1, path: [0, 0, 0] }, "s1")!;
    expect(actionAt(re.interactions![1]!.actions, [0, 0, 0])).toEqual({ type: "overlay", target: "s1" });
    expect(retargetLink(proto, { node: "btn", interaction: 4, path: [0] }, "s1")).toBeUndefined();
    // Aktion fällt weg, Interaktion bleibt (hat noch „Mode wechseln“)
    const a = removeLink(proto, { node: "btn", interaction: 0, path: [0] }) as PrototypeInfo;
    expect(a.interactions![0]!.actions).toEqual([{ type: "set-mode" }]);
    // letzte Aktion: Interaktion fällt mit; ohne Interaktionen bleibt der Rest des Prototyps
    const only: PrototypeInfo = { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "s2" }] }], scroll: "vertical" };
    expect(removeLink(only, { node: "b", interaction: 0, path: [0] })).toEqual({ scroll: "vertical" });
    expect(removeLink({ interactions: only.interactions! }, { node: "b", interaction: 0, path: [0] })).toBeUndefined();
    expect(removeLink(only, { node: "b", interaction: 0, path: [3] })).toBe(false);
  });

  it("vergleicht Verweise", () => {
    expect(sameRef({ node: "a", interaction: 0, path: [1, 0, 2] }, { node: "a", interaction: 0, path: [1, 0, 2] })).toBe(true);
    expect(sameRef({ node: "a", interaction: 0, path: [1] }, { node: "a", interaction: 0, path: [1, 0] })).toBe(false);
    expect(sameRef(undefined, { node: "a", interaction: 0, path: [] })).toBe(false);
  });

  it("trifft Bogen und Spitze", () => {
    const c = linkCurve({ x: 0, y: 0, w: 100, h: 40 }, { x: 300, y: 0, w: 200, h: 400 });
    expect(c.right).toBe(true);
    expect(c.p0).toEqual({ x: 100, y: 20 });
    expect(c.p1).toEqual({ x: 300, y: 40 });
    expect(curveDistance(c, 200, 30)).toBeLessThan(6);
    expect(curveDistance(c, 200, 200)).toBeGreaterThan(50);
    const links = [{ id: "a", curve: c }, { id: "b", curve: linkCurve({ x: 0, y: 100, w: 100, h: 40 }, { x: 300, y: 0, w: 200, h: 400 }) }];
    expect(pickLink(links, 301, 41)).toEqual({ link: links[0], end: true });
    expect(pickLink(links, 200, 30)?.end).toBe(false);
    expect(pickLink(links, 200, 300)).toBeUndefined();
    // Ziel links der Quelle: Bogen aus der linken Kante
    expect(linkCurve({ x: 500, y: 0, w: 100, h: 40 }, { x: 0, y: 0, w: 100, h: 100 }).p1.x).toBe(100);
  });

  it("schiebt Elemente einer Liste", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    const l = ["a"];
    expect(moveItem(l, 0, 0)).toBe(l);
    expect(moveItem(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });
});

describe("Prototyp ohne Auswahl (Welle 12.1)", () => {
  const doc = mkDoc([
    node("d", null, "!", { type: "document" }), node("p", "d", "a", { type: "page" }), node("p2", "d", "b", { type: "page", prototype: { device: "tablet" } }),
    node("s1", "p", "a", { prototype: { start: { name: "Anmelden", description: "Login" } } }),
    node("sec", "p", "b", { type: "section" }), node("s2", "sec", "a", { prototype: { start: { name: "Kaufen" }, scroll: "vertical" } }),
    node("s3", "p", "c"),
  ]);

  it("liest das alte Browser-Gerät und überträgt es auf Seiten ohne Gerät", () => {
    expect(legacyDevice("phone")).toBe("phone");
    expect(legacyDevice("auto")).toBeUndefined();
    expect(legacyDevice("toaster")).toBeUndefined();
    expect(legacyDevice(null)).toBeUndefined();
    expect(deviceMigration(doc, "desktop")).toEqual({ p: { prototype: { device: "desktop" } } });
    expect(deviceMigration(doc, "auto")).toEqual({});
  });

  it("setzt Felder des Seiten-Prototyps und räumt leere weg", () => {
    const page = doc.nodes.p2!;
    expect(pagePrototype(page, { background: { r: 1, g: 0, b: 0, a: 1 } })).toEqual({ prototype: { device: "tablet", background: { r: 1, g: 0, b: 0, a: 1 } } });
    expect(pagePrototype(page, { device: undefined })).toEqual({ prototype: undefined });
  });

  it("listet Abläufe in Ebenenreihenfolge, auch aus Abschnitten", () => {
    expect(pageFlows(doc, "p")).toEqual([
      { id: "s1", name: "Anmelden", description: "Login", frame: "s1" },
      { id: "s2", name: "Kaufen", frame: "s2" },
    ]);
  });

  it("zieht den Startpunkt auf einen anderen Bildschirm, tauscht bei belegtem Ziel", () => {
    expect(moveFlowStart(doc, "s1", "s3")).toEqual({ s1: { prototype: undefined }, s3: { prototype: { start: { name: "Anmelden", description: "Login" } } } });
    const swap = moveFlowStart(doc, "s1", "s2")!;
    expect(swap.s1!.prototype).toEqual({ start: { name: "Kaufen" } });
    expect(swap.s2!.prototype).toEqual({ start: { name: "Anmelden", description: "Login" }, scroll: "vertical" });
    expect(moveFlowStart(doc, "s3", "s1")).toBeUndefined();
    expect(moveFlowStart(doc, "s1", "s1")).toBeUndefined();
  });

  it("Fähnchen sitzt über dem Namen und ist trefferbar", () => {
    const r = flagRect({ x: 10, y: 100, w: 300, h: 500 }, "Ablauf 1");
    expect(r.y + r.h).toBeLessThan(100 - 18);
    expect(inRect(r, 15, r.y + 5)).toBe(true);
    expect(inRect(r, 15, 110)).toBe(false);
    expect(nextFlowName(["Ablauf 1", "ablauf 2"])).toBe("Ablauf 3");
  });
});

describe("Aktionen im Player (Welle 12.3)", () => {
  const nodes = [
    node("d", null, "!", { type: "document" }), node("p", "d", "a", { type: "page" }),
    node("a", "p", "a", { size: { x: 100, y: 200 }, prototype: { scroll: "vertical" } }), node("aTall", "a", "a", { size: { x: 100, y: 1000 } }),
    node("aList", "a", "b", { name: "Liste", size: { x: 100, y: 100 }, prototype: { scroll: "horizontal" } }), node("aRow", "aList", "a", { size: { x: 500, y: 50 } }),
    node("b", "p", "b", { size: { x: 100, y: 200 }, prototype: { scroll: "vertical" } }), node("bTall", "b", "a", { size: { x: 100, y: 500 } }),
    node("bList", "b", "b", { name: "Liste", size: { x: 100, y: 100 }, prototype: { scroll: "horizontal" } }), node("bRow", "bList", "a", { size: { x: 300, y: 50 } }),
  ];
  const doc = mkDoc(nodes);
  const view = { doc, children: buildChildIndex(doc) };

  it("übernimmt Scrollstände beim Navigieren, begrenzt auf den neuen Bildschirm", () => {
    const kept = preservedScroll(view, new Map([["a", { x: 0, y: 600 }], ["aList", { x: 350, y: 0 }]]), "a", "b");
    expect(kept.get("b")).toEqual({ x: 0, y: 300 });
    expect(kept.get("bList")).toEqual({ x: 200, y: 0 });
    expect(preservedScroll(view, new Map(), "a", "b").size).toBe(0);
  });

  it("berücksichtigt den Versatz bei „Scrollen zu“", () => {
    expect(scrollTarget(0, 400, { x: 0, y: 0 }, { x: 0, y: 800 })).toEqual({ x: 0, y: 400 });
    expect(scrollTarget(0, 400, { x: 0, y: 0 }, { x: 0, y: 800 }, { x: 0, y: 40 })).toEqual({ x: 0, y: 360 });
    expect(scrollTarget(0, 10, { x: 0, y: 0 }, { x: 0, y: 800 }, { x: 0, y: 40 })).toEqual({ x: 0, y: 0 });
    expect(scrollTarget(0, 900, { x: 0, y: 0 }, { x: 0, y: 800 })).toEqual({ x: 0, y: 800 });
  });

  it("findet die Video-Füllung einer Ebene", () => {
    const media = { kind: "video" as const, hash: "h" };
    const v = node("v", "a", "c", { fills: [{ type: "solid", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }, { type: "image", imageHash: "p", scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal", media } as Node["fills"][number]] });
    expect(videoMediaOf(v)).toEqual(media);
    expect(videoMediaOf(node("x", "a", "d"))).toBeUndefined();
  });
});
