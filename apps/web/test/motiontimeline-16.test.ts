/**
 * Welle 16.2: Zeitleiste – Zeitachse, Auswahl, Verschieben, Löschen, Kopieren/Einfügen, ◆ am Abspielkopf, Vorschau.
 */
import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node, type NodeMotion } from "@moqli/model";
import {
  advance, copySelection, deleteSelection, formatMs, keyframeAt, moveSelection, pasteClip, patchChildren, previewAt, scopeMotionIds, scopeOf, snapTime, tickStep,
  timelineEnd, timelineLoops, timelineNodes, toggleKeyframeAt, trackTimes, valueAt,
} from "../src/motiontimeline.ts";

const LIN = { curve: [0, 0, 1, 1] as [number, number, number, number] };
const node = (id: string, parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 10, 20], size: { x: 100, y: 50 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);
const fade: NodeMotion = { tracks: { opacity: [{ t: 0, value: 0, easing: LIN }, { t: 400, value: 1 }] } };
const mk = (aMotion: NodeMotion | undefined = fade, bMotion?: NodeMotion): MoqliDocument => ({
  modelVersion: 1, name: "t", rootId: "page", paths: {}, assets: {}, styles: {}, variables: {}, variableCollections: {},
  nodes: Object.fromEntries([
    node("page", null, { type: "page" }), node("screen", "page", { type: "frame" }), node("other", "page", { type: "frame" }),
    node("a", "screen", aMotion ? { motion: aMotion } : {}), node("b", "screen", bMotion ? { motion: bMotion } : {}), node("c", "other"),
  ].map((n) => [n.id, n])),
} as unknown as MoqliDocument);

describe("Zeitachse", () => {
  it("Zeit lesbar, Länge mindestens 1 s, auf halbe Sekunden", () => {
    expect(formatMs(350)).toBe("0,35 s");
    expect(formatMs(-5)).toBe("0,00 s");
    const d = mk(fade, { tracks: { x: [{ t: 0, value: 0 }, { t: 900, value: 5 }] }, delay: 300 });
    expect(timelineEnd(d, ["a"])).toBe(1000);
    expect(timelineEnd(d, ["a", "b"])).toBe(1500);
  });
  it("Schleife, wenn eine Ebene wiederholt; Abspielen hält am Ende bzw. springt zurück", () => {
    expect(timelineLoops(mk(), ["a"])).toBe(false);
    expect(timelineLoops(mk({ ...fade, repeat: "alternate" }), ["a"])).toBe(true);
    expect(advance(900, 200, 1000, false)).toEqual({ t: 1000, done: true });
    expect(advance(900, 200, 1000, true)).toEqual({ t: 100, done: false });
    expect(advance(100, 16, 1000, false)).toEqual({ t: 116, done: false });
  });
  it("Skalenstriche je Zoom, Einrasten auf 10 ms und an den Abspielkopf", () => {
    expect(tickStep(240)).toBe(250);
    expect(tickStep(1200)).toBe(50);
    expect(snapTime(123)).toBe(120);
    expect(snapTime(-4)).toBe(0);
    expect(snapTime(497, [500], 5)).toBe(500);
  });
});

describe("Ebenen und Spuren", () => {
  it("Bildschirm einer Ebene, animierte Ebenen darin, gewählte dazu (nur im Bildschirm)", () => {
    const d = mk();
    expect(scopeOf(d, "a")).toBe("screen");
    expect(scopeOf(d, "screen")).toBe("screen");
    expect(scopeOf(d, "page")).toBeUndefined();
    expect(scopeMotionIds(d, "screen")).toEqual(["a"]);
    expect(timelineNodes(d, "screen", ["b", "c"]).map((n) => n.id)).toEqual(["a", "b"]);
    expect(timelineNodes(d, undefined, ["a"])).toEqual([]);
  });
  it("Zeiten auf der Zeitleiste mit Verzögerung", () => {
    const d = mk({ ...fade, delay: 200 });
    expect(trackTimes(d, d.nodes.a!, "opacity").map((k) => k.at)).toEqual([200, 600]);
    expect(valueAt(d, d.nodes.a!, "opacity", 400)).toBeCloseTo(0.5);
    expect(valueAt(d, d.nodes.a!, "x", 400)).toBe(10);
  });
});

describe("Keyframes bearbeiten", () => {
  it("◆ setzt mit dem aktuellen Wert und entfernt am Abspielkopf", () => {
    const d = mk();
    const set = toggleKeyframeAt(d, "a", "opacity", 200);
    expect(set.a!.motion!.tracks.opacity!.map((k) => [k.t, k.value])).toEqual([[0, 0], [200, 0.5], [400, 1]]);
    const off = toggleKeyframeAt(d, "a", "opacity", 400);
    expect(off.a!.motion!.tracks.opacity!.length).toBe(1);
    const fresh = toggleKeyframeAt(d, "b", "x", 300);
    expect(fresh.b!.motion!.tracks.x).toEqual([{ t: 300, value: 10 }]);
  });
  it("Keyframe mit Wert unter Abzug der Verzögerung", () => {
    const d = mk({ ...fade, delay: 100 });
    expect(keyframeAt(d, "a", "x", 300, 42).a!.motion!.tracks.x).toEqual([{ t: 200, value: 42 }]);
  });
  it("Verschieben über mehrere Ebenen: gemeinsame Grenze bei 0, neue Auswahl", () => {
    const d = mk(fade, { tracks: { x: [{ t: 100, value: 0 }, { t: 300, value: 1 }] } });
    const r = moveSelection(d, [{ nodeId: "a", prop: "opacity", index: 1 }, { nodeId: "b", prop: "x", index: 0 }], -250);
    expect(r.patch.a!.motion!.tracks.opacity!.map((k) => k.t)).toEqual([0, 300]);
    expect(r.patch.b!.motion!.tracks.x!.map((k) => k.t)).toEqual([0, 300]);
    expect(r.sel).toEqual([{ nodeId: "a", prop: "opacity", index: 1 }, { nodeId: "b", prop: "x", index: 0 }]);
  });
  it("Löschen; letzte Keyframes entfernen das Feld", () => {
    const d = mk();
    expect(deleteSelection(d, [{ nodeId: "a", prop: "opacity", index: 0 }]).a!.motion!.tracks.opacity!.length).toBe(1);
    expect(deleteSelection(d, [{ nodeId: "a", prop: "opacity", index: 0 }, { nodeId: "a", prop: "opacity", index: 1 }]).a!.motion).toBeUndefined();
  });
  it("Kopieren und Einfügen am Abspielkopf, auf eine andere gewählte Ebene", () => {
    const d = mk();
    const clip = copySelection(d, [{ nodeId: "a", prop: "opacity", index: 0 }, { nodeId: "a", prop: "opacity", index: 1 }]);
    expect(clip.items.map((i) => i.at)).toEqual([0, 400]);
    const same = pasteClip(d, clip, 1000);
    expect(same.a!.motion!.tracks.opacity!.map((k) => k.t)).toEqual([0, 400, 1000, 1400]);
    const other = pasteClip(d, clip, 0, "b");
    expect(other.b!.motion!.tracks.opacity).toEqual([{ t: 0, value: 0, easing: LIN }, { t: 400, value: 1 }]);
    expect(other.a).toBeUndefined();
  });
});

describe("Vorschau", () => {
  it("Dokument zur Zeit T, Kinderlisten nachgezogen, Original unverändert", () => {
    const d = mk();
    const children = buildChildIndex(d);
    const p = previewAt(d, ["a"], 200);
    expect(p.nodes.a!.opacity).toBeCloseTo(0.5);
    expect(d.nodes.a!.opacity).toBe(1);
    const ch = patchChildren(children, p, ["a"]);
    expect(ch.get("screen")!.find((n) => n.id === "a")).toBe(p.nodes.a);
    expect(children.get("screen")!.find((n) => n.id === "a")).toBe(d.nodes.a);
    expect(ch.get("other")).toBe(children.get("other"));
    expect(patchChildren(children, d, ["a"])).toBe(children);
  });
});
