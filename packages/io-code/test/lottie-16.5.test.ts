/**
 * Welle 16.5: Lottie-Export – Struktur nach den Pflichtfeldern des Lottie-Schemas (5.x), Transform-Zerlegung wie
 * applyMotionValues, Keyframes mit Bezier-Tangenten, Federn gesampelt, Wiederholen ausgeschrieben, Formen und Text
 * als Pfade, Hinweise für nicht Unterstütztes.
 */
import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, NodeMotion } from "@moqli/model";
import { exportLottie, svgPathToLottie, validateLottie, type LottieKeyframe } from "../src/index.ts";

const node = (id: string, extra: Partial<Node> = {}, parentId = "frame"): Node => ({
  id, type: "rectangle", name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 10, 20], size: { x: 100, y: 50 }, fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }],
  effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);
const doc = (nodes: Node[], paths: Record<string, string> = {}): MoqliDocument => ({
  modelVersion: 1, name: "t", rootId: "page", paths, assets: {}, styles: {}, variables: {}, variableCollections: {},
  nodes: Object.fromEntries([
    node("page", { type: "page" } as Partial<Node>, null as unknown as string),
    node("frame", { type: "frame", name: "Start", size: { x: 320, y: 240 }, transform: [1, 0, 0, 1, 500, 300], fills: [{ type: "solid", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] } as Partial<Node>, "page"),
    ...nodes,
  ].map((n) => [n.id, n])),
} as unknown as MoqliDocument);

type Rec = Record<string, unknown>;
const root = (j: { layers: Rec[] }) => (j.layers[0]!["shapes"] as Rec[])[0]!;
const items = (g: Rec) => g["it"] as Rec[];
const trOf = (g: Rec) => items(g)[items(g).length - 1]!;
const childGroup = (j: { layers: Rec[] }, name: string) => items(root(j)).find((x) => x["nm"] === name)!;

describe("exportLottie", () => {
  const m: NodeMotion = { tracks: { opacity: [{ t: 0, value: 0, easing: { curve: [0, 0, 0.58, 1] } }, { t: 500, value: 1 }] } };
  const d = doc([node("a", { name: "Kreis", type: "ellipse", motion: m })]);
  const { json, warnings } = exportLottie(d, "frame", { fps: 30 });

  it("Kopf und Ebene nach dem Schema, Länge aus der längsten Animation", () => {
    expect(validateLottie(json)).toEqual([]);
    expect(json).toMatchObject({ v: "5.7.4", fr: 30, ip: 0, op: 15, w: 320, h: 240, nm: "Start" });
    expect(json.layers[0]).toMatchObject({ ty: 4, ind: 1, ip: 0, op: 15, st: 0 });
    expect(warnings).toEqual([]);
  });
  it("oberster Frame im Ursprung, Kind mit Mitte als Position und halber Größe als Anker", () => {
    expect(trOf(root(json))).toMatchObject({ p: { a: 0, k: [160, 120] }, a: { a: 0, k: [160, 120] } });
    const g = childGroup(json, "Kreis");
    expect(trOf(g)).toMatchObject({ p: { a: 0, k: [60, 45] }, a: { a: 0, k: [50, 25] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 } });
    const form = items(g).find((x) => x["nm"] === "Form")!;
    expect(items(form).map((x) => x["ty"])).toEqual(["el", "fl", "tr"]);
  });
  it("Deckkraft mit Bezier-Tangenten (o = erster, i = zweiter Kontrollpunkt), letzter Keyframe nur t und s", () => {
    const o = trOf(childGroup(json, "Kreis"))["o"] as { a: number; k: LottieKeyframe[] };
    expect(o.a).toBe(1);
    expect(o.k).toEqual([{ t: 0, s: [0], o: { x: [0], y: [0] }, i: { x: [0.58], y: [1] } }, { t: 15, s: [100] }]);
  });
  it("Kinder oben zuerst, Frame-Füllung als Rechteck unter den Kindern", () => {
    const d2 = doc([node("a", { name: "Unten", position: "a" }), node("b", { name: "Oben", position: "b" })]);
    const j = exportLottie(d2, "frame").json;
    expect(items(root(j)).map((x) => x["nm"])).toEqual(["Oben", "Unten", "Form", "Transformieren"]);
    expect(items(items(root(j))[2]!).map((x) => x["ty"])).toEqual(["rc", "fl", "tr"]);
    expect(j.op).toBe(1);
    expect(exportLottie(d2, "frame").warnings).toContain("Keine Animationen – Lottie mit einem Standbild");
  });
  it("Position aus X und Breite: gleich getaktet exakt, sonst im Bildtakt gesampelt", () => {
    const same = doc([node("a", { motion: { tracks: { x: [{ t: 0, value: 0 }, { t: 1000, value: 100 }], width: [{ t: 0, value: 100 }, { t: 1000, value: 200 }] } } })]);
    const p = trOf(childGroup(exportLottie(same, "frame", { fps: 10 }).json, "a"))["p"] as { k: LottieKeyframe[] };
    expect(p.k.map((k) => k.s)).toEqual([[50, 45], [200, 45]]);
    const diff = doc([node("a", { motion: { tracks: { x: [{ t: 0, value: 0 }, { t: 500, value: 100 }], width: [{ t: 0, value: 100 }, { t: 1000, value: 200 }] } } })]);
    const j = exportLottie(diff, "frame", { fps: 10 }).json;
    const p2 = trOf(childGroup(j, "a"))["p"] as { k: LottieKeyframe[] };
    expect(p2.k).toHaveLength(11);
    expect(validateLottie(j)).toEqual([]);
  });
  it("Feder als gesampelte lineare Keyframes, Drehung und Skalierung", () => {
    const d3 = doc([node("a", { motion: { tracks: { scale: [{ t: 0, value: 0.5, easing: { spring: { mass: 1, stiffness: 200, damping: 8 } } }, { t: 1000, value: 1 }], rotation: [{ t: 0, value: 0 }, { t: 1000, value: 90 }] } } })]);
    const j = exportLottie(d3, "frame", { fps: 30 }).json;
    const t = trOf(childGroup(j, "a"));
    const s = (t["s"] as { k: LottieKeyframe[] }).k;
    expect(s.length).toBeGreaterThanOrEqual(30);
    expect(s[1]!.o).toEqual({ x: [0, 0], y: [0, 0] });
    expect(Math.max(...s.map((k) => k.s[0]!))).toBeGreaterThan(100);
    expect((t["r"] as { k: LottieKeyframe[] }).k.at(-1)!.s).toEqual([90]);
    expect(validateLottie(j)).toEqual([]);
  });
  it("Verzögerung verschiebt, Hin und zurück wird ausgeschrieben (Kurve gespiegelt)", () => {
    const d4 = doc([node("a", { motion: { delay: 500, repeat: "alternate", tracks: { opacity: [{ t: 0, value: 0, easing: { curve: [0.4, 0, 1, 1] } }, { t: 1000, value: 1 }] } } })]);
    const j = exportLottie(d4, "frame", { fps: 10 }).json;
    expect(j.op).toBe(25);
    const o = (trOf(childGroup(j, "a"))["o"] as { k: LottieKeyframe[] }).k;
    expect(o.map((k) => [k.t, k.s[0]])).toEqual([[0, 0], [5, 0], [15, 100], [25, 0]]);
    expect(o[2]!.o).toEqual({ x: [0], y: [0] });
    expect(o[2]!.i).toEqual({ x: [0.6], y: [1] });
  });
  it("Füllfarbe animiert (Farbe und Deckkraft), Eckenradius am Rechteck", () => {
    const d5 = doc([node("a", { motion: { tracks: { fill: [{ t: 0, value: { r: 1, g: 0, b: 0, a: 1 } }, { t: 100, value: { r: 0, g: 0, b: 1, a: 0.5 } }], cornerRadius: [{ t: 0, value: 0 }, { t: 100, value: 10 }] } } })]);
    const j = exportLottie(d5, "frame", { fps: 10 }).json;
    const form = items(childGroup(j, "a")).find((x) => x["nm"] === "Form")!;
    const fl = items(form).find((x) => x["ty"] === "fl")!;
    expect((fl["c"] as { k: LottieKeyframe[] }).k.at(-1)!.s).toEqual([0, 0, 1, 1]);
    expect((fl["o"] as { k: LottieKeyframe[] }).k.at(-1)!.s).toEqual([50]);
    expect(((items(form)[0]!["r"]) as { k: LottieKeyframe[] }).k.at(-1)!.s).toEqual([10]);
    expect(validateLottie(j)).toEqual([]);
  });
  it("Text als Glyphen-Pfade, Vektoren aus der Geometrie, Hinweise für Nicht-Unterstütztes", () => {
    const d6 = doc([
      node("t", { type: "text", name: "Titel", text: { characters: "A" } as Node["text"], derived: { text: { glyphs: [{ pathId: "g", x: 5, y: 30, fontSize: 20 }], layoutSize: { x: 20, y: 30 } } } }),
      node("v", { type: "vector", name: "Pfeil", derived: { fillGeometry: [{ pathId: "p", windingRule: "evenodd" }] }, effects: [{ type: "drop-shadow", visible: true } as unknown as Node["effects"][number]] }),
    ], { g: "M0 0L1 0L0.5 1Z", p: "M0 0C10 0 20 10 20 20Q30 30 40 20A10 10 0 0 1 60 20Z" });
    const { json: j, warnings: w } = exportLottie(d6, "frame");
    expect(validateLottie(j)).toEqual([]);
    const glyph = items(items(childGroup(j, "Titel")).find((x) => x["nm"] === "Form")!)[0]!;
    expect((glyph["ks"] as { k: { v: number[][] } }).k.v).toEqual([[5, 30], [25, 30], [15, 10]]);
    const vec = items(items(childGroup(j, "Pfeil")).find((x) => x["nm"] === "Form")!);
    expect(vec.find((x) => x["ty"] === "fl")!["r"]).toBe(2);
    expect(w).toContain("Effekte (Schatten, Unschärfe) werden nicht exportiert");
  });
  it("validateLottie findet Fehler", () => {
    expect(validateLottie({ v: "4.0", fr: 30, ip: 0, op: 0, w: 1, h: 1, layers: [{ ty: 4 }] })).toEqual(expect.arrayContaining(["Kopf: v muss 5.x sein", "Kopf: op muss größer als ip sein", "Ebene 0: ind fehlt"]));
  });
});

describe("svgPathToLottie", () => {
  it("geschlossener Pfad mit Kurve: letzter Punkt = erster wird zusammengelegt, Tangenten relativ", () => {
    const [s] = svgPathToLottie("M0 0L10 0C10 5 5 10 0 10C-5 10 0 5 0 0Z");
    expect(s!.c).toBe(true);
    expect(s!.v).toEqual([[0, 0], [10, 0], [0, 10]]);
    expect(s!.o[1]).toEqual([0, 5]);
    expect(s!.i[2]).toEqual([5, 0]);
    expect(s!.i[0]).toEqual([0, 5]);
  });
  it("relative Befehle, H/V und mehrere Unterpfade; Bogen als Kurven", () => {
    const list = svgPathToLottie("m10 10h10v10h-10z M0 0 l5 5");
    expect(list).toHaveLength(2);
    expect(list[0]!.v).toEqual([[10, 10], [20, 10], [20, 20], [10, 20]]);
    expect(list[1]).toMatchObject({ c: false, v: [[0, 0], [5, 5]] });
    const arc = svgPathToLottie("M0 0A10 10 0 0 1 20 0")[0]!;
    expect(arc.v.at(-1)).toEqual([20, 0]);
    expect(arc.v.length).toBe(3);
    expect(arc.v[1]![1]).toBeCloseTo(-10, 3);
  });
});
