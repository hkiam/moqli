/**
 * Welle 16.3: Motion im Player – Start beim Erscheinen, über „Animation abspielen“, reduzierte Bewegung, Vorschau.
 */
import { describe, expect, it } from "vitest";
import { applyPreset, buildChildIndex, type MoqliDocument, type Node, type NodeMotion } from "@moqli/model";
import { actionPlays, appearPlays, motionRunning, motionView, pageHasMotion } from "../src/motionplay.ts";

const node = (id: string, parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 50 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);
const LIN = { curve: [0, 0, 1, 1] as [number, number, number, number] };
const fade: NodeMotion = { tracks: { opacity: [{ t: 0, value: 0, easing: LIN }, { t: 100, value: 1 }] } };
const view = (nodes: Node[]) => {
  const doc = {
    modelVersion: 1, name: "t", rootId: "page", paths: {}, assets: {}, styles: {}, variables: {}, variableCollections: {},
    nodes: Object.fromEntries([node("page", null, { type: "page" }), node("s1", "page", { type: "frame" }), node("s2", "page", { type: "frame" }), ...nodes].map((n) => [n.id, n])),
  } as unknown as MoqliDocument;
  return { doc, children: buildChildIndex(doc) };
};

describe("Start beim Erscheinen", () => {
  const v = view([node("a", "s1", { motion: fade }), node("b", "s1", { motion: { ...fade, trigger: "action" } }), node("c", "s2", { motion: fade })]);
  it("neuer Bildschirm startet seine Animationen (nicht die mit Auslöser Interaktion)", () => {
    const p = appearPlays(v, ["s1"], [], new Map(), 1000);
    expect([...p]).toEqual([["a", 1000]]);
  });
  it("gleich gebliebener Bildschirm läuft weiter, verlassener fällt weg, Overlay startet dazu", () => {
    const p1 = new Map([["a", 1000], ["b", 1200]]);
    expect([...appearPlays(v, ["s1"], ["s1"], p1, 5000)]).toEqual([["a", 1000], ["b", 1200]]);
    expect([...appearPlays(v, ["s2"], ["s1"], p1, 5000)]).toEqual([["c", 5000]]);
    expect([...appearPlays(v, ["s1", "s2"], ["s1"], p1, 5000)].sort()).toEqual([["a", 1000], ["b", 1200], ["c", 5000]]);
  });
  it("reduzierte Bewegung: einmalige gleich am Ende, Schleifen aus", () => {
    const v2 = view([node("a", "s1", { motion: fade }), node("p", "s1", { motion: applyPreset(node("p", "s1"), "pulse") })]);
    const p = appearPlays(v2, ["s1"], [], new Map(), 1000, true);
    expect(p.has("p")).toBe(false);
    expect(motionView(v2, p, 1000).doc.nodes.a!.opacity).toBe(1);
    expect(motionRunning(v2.doc, p, 1000)).toBe(false);
  });
});

describe("Animation abspielen", () => {
  const v = view([node("g", "s1", { type: "frame" }), node("a", "g", { motion: fade }), node("b", "g", { motion: { ...fade, trigger: "action" } }), node("c", "s1", { motion: fade })]);
  it("Ebene und alles darin von vorn, andere laufen weiter", () => {
    const p = actionPlays(v, "g", new Map([["c", 10], ["a", 10]]), 500);
    expect(Object.fromEntries(p)).toEqual({ c: 10, a: 500, b: 500 });
  });
});

describe("Gezeigter Stand", () => {
  const v = view([node("a", "s1", { motion: fade })]);
  it("vor dem Start (nach einem Übergang) erstes Bild, dann Verlauf, danach fertig", () => {
    const p = new Map([["a", 1000]]);
    expect(motionView(v, p, 800).doc.nodes.a!.opacity).toBe(0);
    expect(motionView(v, p, 1050).doc.nodes.a!.opacity).toBeCloseTo(0.5);
    expect(motionView(v, p, 1050).children.get("s1")![0]!.opacity).toBeCloseTo(0.5);
    expect(motionRunning(v.doc, p, 800)).toBe(true);
    expect(motionRunning(v.doc, p, 1200)).toBe(false);
    expect(motionView(v, new Map(), 0)).toBe(v);
  });
  it("Seite mit Animationen erkennen", () => {
    expect(pageHasMotion(v, "page")).toBe(true);
    expect(pageHasMotion(view([]), "page")).toBe(false);
  });
});
