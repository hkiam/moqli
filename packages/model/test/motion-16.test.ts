/**
 * Welle 16.1: Motion-Modell – Keyframes je Eigenschaft, Interpolation, Easing (Kurve, Feder, Variable), Timing-
 * Variablen, Verzögerung und Wiederholen, Anwenden auf Knoten, Bearbeiten und Vorlagen.
 */
import { describe, expect, it } from "vitest";
import {
  applyMotion, applyMotionValues, applyPreset, cubicBezier, effectiveKeyframes, motionBase, motionCycle, motionLocalTime, motionNodes, motionPreviewDoc,
  motionTotal, moveKeyframes, pasteKeyframes, removeKeyframes, sampleAnimation, sampleTrack, setKeyframe, setKeyframeEasing, springEasing,
  type MoqliDocument, type Node, type NodeMotion, type Variable,
} from "../src/index.ts";

const col = { id: "c", name: "Bewegung", modes: [{ id: "m1", name: "Standard" }, { id: "m2", name: "Ruhig" }], defaultModeId: "m1" };
const variable = (id: string, type: Variable["type"], m1: unknown, m2: unknown = m1): Variable => ({ id, name: id, collectionId: "c", type, valuesByMode: { m1, m2 } } as Variable);
const node = (id: string, extra: Partial<Node> = {}, parentId = "frame"): Node => ({
  id, type: "rectangle", name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 10, 20], size: { x: 100, y: 50 }, fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }],
  effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);
const doc = (nodes: Node[], vars: Variable[] = []): MoqliDocument => ({
  modelVersion: 1, name: "t", rootId: "page", paths: {}, assets: {}, styles: {},
  nodes: Object.fromEntries([node("page", { type: "page" } as Partial<Node>, null as unknown as string), node("frame", { type: "frame" } as Partial<Node>, "page"), ...nodes].map((n) => [n.id, n])),
  variables: Object.fromEntries(vars.map((v) => [v.id, v])),
  variableCollections: { c: col },
} as unknown as MoqliDocument);

const LIN = { curve: [0, 0, 1, 1] as [number, number, number, number] };

describe("Interpolation", () => {
  const m: NodeMotion = { tracks: { opacity: [{ t: 0, value: 0, easing: LIN }, { t: 1000, value: 1 }], x: [{ t: 500, value: 10, easing: LIN }, { t: 1500, value: 110 }] } };
  const d = doc([node("a", { motion: m })]);
  it("linear zwischen zwei Keyframes, vor dem ersten und nach dem letzten gilt dessen Wert", () => {
    expect(sampleAnimation(d, "a", 0).opacity).toBe(0);
    expect(sampleAnimation(d, "a", 250).opacity).toBeCloseTo(0.25);
    expect(sampleAnimation(d, "a", 250).x).toBe(10);
    expect(sampleAnimation(d, "a", 1000).x).toBeCloseTo(60);
    expect(sampleAnimation(d, "a", 5000)).toEqual({ opacity: 1, x: 110 });
  });
  it("Farben je Kanal", () => {
    const d2 = doc([node("a", { motion: { tracks: { fill: [{ t: 0, value: { r: 1, g: 0, b: 0, a: 1 }, easing: LIN }, { t: 100, value: { r: 0, g: 0, b: 1, a: 0.5 } }] } } })]);
    const v = sampleAnimation(d2, "a", 50).fill as { r: number; b: number; a: number };
    expect(v.r).toBeCloseTo(0.5); expect(v.b).toBeCloseTo(0.5); expect(v.a).toBeCloseTo(0.75);
  });
  it("ohne Animation leer", () => {
    expect(sampleAnimation(d, "frame", 100)).toEqual({});
    expect(sampleAnimation(d, "fehlt", 100)).toEqual({});
  });
  it("ein einzelner Keyframe hält seinen Wert", () => {
    expect(sampleTrack(d, [{ t: 300, value: 4 }], 0)).toBe(4);
    expect(sampleTrack(d, [], 0)).toBeUndefined();
  });
});

describe("Easing", () => {
  it("cubic-bezier: Endpunkte, linear, ease-in langsamer als linear, ease-out schneller", () => {
    expect(cubicBezier([0, 0, 1, 1])(0.3)).toBeCloseTo(0.3, 4);
    expect(cubicBezier([0.42, 0, 1, 1])(0.3)).toBeLessThan(0.3);
    expect(cubicBezier([0, 0, 0.58, 1])(0.3)).toBeGreaterThan(0.3);
    expect(cubicBezier([0.42, 0, 0.58, 1])(0.5)).toBeCloseTo(0.5, 3);
    expect(cubicBezier([0.42, 0, 0.58, 1])(0)).toBe(0);
    expect(cubicBezier([0.42, 0, 0.58, 1])(1)).toBe(1);
  });
  it("ohne Angabe ease-in-out (symmetrisch, Mitte = Hälfte)", () => {
    const d = doc([node("a", { motion: { tracks: { x: [{ t: 0, value: 0 }, { t: 100, value: 100 }] } } })]);
    expect(sampleAnimation(d, "a", 50).x).toBeCloseTo(50, 1);
    expect(sampleAnimation(d, "a", 20).x as number).toBeLessThan(20);
  });
  it("Feder: über die Segmentdauer gestreckt, schwingt bei geringer Dämpfung über", () => {
    const spring = { mass: 1, stiffness: 600, damping: 8 };
    const d = doc([node("a", { motion: { tracks: { scale: [{ t: 0, value: 0, easing: { spring } }, { t: 1000, value: 1 }] } } })]);
    const ease = springEasing(spring).ease;
    expect(sampleAnimation(d, "a", 300).scale).toBeCloseTo(ease(0.3), 6);
    const peak = Math.max(...Array.from({ length: 100 }, (_, i) => sampleAnimation(d, "a", i * 10).scale as number));
    expect(peak).toBeGreaterThan(1);
    expect(sampleAnimation(d, "a", 1000).scale).toBe(1);
  });
  it("Easing-Variable im Standard-Mode, andere Modes über opts, fehlende Variable = Standard", () => {
    const vars = [variable("lin", "easing", [0, 0, 1, 1], [0.42, 0, 1, 1])];
    const d = doc([node("a", { motion: { tracks: { x: [{ t: 0, value: 0, easing: { variable: "lin" } }, { t: 100, value: 100 }] } } })], vars);
    expect(sampleAnimation(d, "a", 30).x).toBeCloseTo(30, 3);
    expect(sampleAnimation(d, "a", 30, { modes: { c: "m2" } }).x as number).toBeLessThan(25);
    const d2 = doc([node("a", { motion: { tracks: { x: [{ t: 0, value: 0, easing: { variable: "weg" } }, { t: 100, value: 100 }] } } })]);
    expect(sampleAnimation(d2, "a", 50).x).toBeCloseTo(50, 1);
  });
});

describe("Timing-Variablen", () => {
  const vars = [variable("kurz", "timing", 200, 800), variable("alias", "timing", { alias: "kurz" })];
  const m: NodeMotion = { tracks: { x: [{ t: 0, value: 0, easing: LIN, timing: "alias" }, { t: 500, value: 100, easing: LIN }, { t: 700, value: 0 }] } };
  const d = doc([node("a", { motion: m })], vars);
  it("Segmentdauer aus der Variable (Alias aufgelöst), Folgekeyframes verschieben sich mit", () => {
    const k = effectiveKeyframes(d, m.tracks.x!);
    expect(k.map((x) => x.t)).toEqual([0, 200, 400]);
    expect(sampleAnimation(d, "a", 100).x).toBeCloseTo(50);
    expect(motionCycle(d, m)).toBe(400);
  });
  it("Mode „Ruhig“: längere Dauer", () => {
    expect(effectiveKeyframes(d, m.tracks.x!, { modes: { c: "m2" } }).map((x) => x.t)).toEqual([0, 800, 1000]);
  });
  it("fehlende Variable: gespeicherte Zeit gilt", () => {
    const d2 = doc([node("a", { motion: m })]);
    expect(effectiveKeyframes(d2, m.tracks.x!).map((x) => x.t)).toEqual([0, 500, 700]);
  });
});

describe("Verzögerung und Wiederholen", () => {
  const base: NodeMotion = { tracks: { x: [{ t: 0, value: 0, easing: LIN }, { t: 100, value: 100 }] } };
  it("Verzögerung: vorher Anfangswert", () => {
    const d = doc([node("a", { motion: { ...base, delay: 200 } })]);
    expect(sampleAnimation(d, "a", 150).x).toBe(0);
    expect(sampleAnimation(d, "a", 250).x).toBeCloseTo(50);
    expect(sampleAnimation(d, "a", 250, { local: true }).x).toBe(100);
    expect(motionTotal(d, { ...base, delay: 200 })).toBe(300);
  });
  it("Schleife und hin und zurück", () => {
    expect(motionLocalTime(100, 250, { repeat: "loop" })).toBeCloseTo(50);
    expect(motionLocalTime(100, 150, { repeat: "alternate" })).toBeCloseTo(50);
    expect(motionLocalTime(100, 180, { repeat: "alternate" })).toBeCloseTo(20);
    expect(motionLocalTime(100, 250, { repeat: "alternate" })).toBeCloseTo(50);
    expect(motionLocalTime(100, 250, {})).toBe(100);
    const d = doc([node("a", { motion: { ...base, repeat: "loop" } })]);
    expect(sampleAnimation(d, "a", 1030).x).toBeCloseTo(30);
    expect(motionTotal(d, { ...base, repeat: "loop" })).toBe(Infinity);
  });
  it("Dauer länger als der letzte Keyframe: Pause am Ende des Durchlaufs", () => {
    const m = { ...base, duration: 200, repeat: "loop" as const };
    const d = doc([node("a", { motion: m })]);
    expect(motionCycle(d, m)).toBe(200);
    expect(sampleAnimation(d, "a", 150).x).toBe(100);
    expect(sampleAnimation(d, "a", 250).x).toBeCloseTo(50);
  });
});

describe("Werte am Knoten", () => {
  it("Ausgangswerte aus Matrix, Größe, Füllung", () => {
    const b = motionBase(node("a", { cornerRadius: [4, 8, 8, 8] }));
    expect(b).toMatchObject({ x: 10, y: 20, width: 100, height: 50, rotation: 0, scale: 1, opacity: 1, cornerRadius: 4, fill: { r: 1, g: 0, b: 0, a: 1 } });
  });
  it("Drehung und Skalierung um die Mitte; Mitte bleibt", () => {
    const n = node("a");
    const r = applyMotionValues(n, { rotation: 90, scale: 2 });
    const [a, b, c, d, e, f] = r.transform;
    const cx = a * 50 + c * 25 + e, cy = b * 50 + d * 25 + f;
    expect(cx).toBeCloseTo(60); expect(cy).toBeCloseTo(45);
    expect(a).toBeCloseTo(0); expect(b).toBeCloseTo(2);
    expect(r.size).toEqual(n.size);
    // gedrehter Knoten: Rückweg liefert dieselben Werte
    expect(motionBase(r).rotation).toBeCloseTo(90);
    expect(motionBase(applyMotionValues(n, { rotation: 30 })).x).toBeCloseTo(10);
  });
  it("Lage, Größe, Deckkraft, Radius, Füllfarbe; Original bleibt unverändert", () => {
    const n = node("a", { derived: { fillGeometry: [] } });
    const r = applyMotionValues(n, { x: 0, y: 0, width: 200, opacity: 2, cornerRadius: -3, fill: { r: 0, g: 1, b: 0, a: 1 } });
    expect(r.transform).toEqual([1, 0, -0, 1, 0, 0]);
    expect(r.size).toEqual({ x: 200, y: 50 });
    expect(r.derived?.fillGeometry).toBeUndefined();
    expect(r.opacity).toBe(1);
    expect(r.cornerRadius).toBe(0);
    expect(r.fills[0]).toMatchObject({ type: "solid", color: { g: 1 } });
    expect(n.transform[4]).toBe(10);
    expect(applyMotionValues(n, {})).toBe(n);
  });
  it("gespiegelter Knoten bleibt gespiegelt", () => {
    const n = node("a", { transform: [-1, 0, 0, 1, 110, 20] });
    const r = applyMotionValues(n, { scale: 1 });
    expect(r.transform[0] * r.transform[3] - r.transform[1] * r.transform[2]).toBeLessThan(0);
  });
});

describe("Dokument", () => {
  const m: NodeMotion = { tracks: { opacity: [{ t: 0, value: 0, easing: LIN }, { t: 100, value: 1 }] } };
  const d = doc([node("a", { motion: m }), node("b"), node("c", { motion: { tracks: {} } })]);
  it("animierte Ebenen im Teilbaum", () => {
    expect(motionNodes(d, "frame").map((n) => n.id)).toEqual(["a"]);
  });
  it("Vorschau zu einem Zeitpunkt kopiert nur betroffene Knoten", () => {
    const p = motionPreviewDoc(d, "frame", 50);
    expect(p.ids).toEqual(["a"]);
    expect(p.doc.nodes.a!.opacity).toBeCloseTo(0.5);
    expect(p.doc.nodes.b).toBe(d.nodes.b);
    expect(d.nodes.a!.opacity).toBe(1);
    expect(applyMotion(d, [], 0)).toBe(d);
  });
  it("Startzeit je Ebene", () => {
    const r = applyMotion(d, [{ nodeId: "a", start: 1000 }], 1025);
    expect(r.nodes.a!.opacity).toBeCloseTo(0.25);
  });
});

describe("Bearbeiten", () => {
  it("Keyframe setzen ersetzt gleiche Zeit, sortiert", () => {
    let m = setKeyframe(undefined, "x", 300, 5);
    m = setKeyframe(m, "x", 0, 1);
    m = setKeyframe(m, "x", 300.4, 7);
    expect(m.tracks.x).toEqual([{ t: 0, value: 1 }, { t: 300, value: 7 }]);
  });
  it("verschieben (nicht vor 0), ersetzt Keyframes am Ziel, liefert neue Indizes", () => {
    const m: NodeMotion = { tracks: { x: [{ t: 0, value: 0 }, { t: 100, value: 1 }, { t: 300, value: 3 }] } };
    const r = moveKeyframes(m, [{ prop: "x", index: 2 }], -200);
    expect(r.motion.tracks.x!.map((k) => [k.t, k.value])).toEqual([[0, 0], [100, 3]]);
    expect(r.refs).toEqual([{ prop: "x", index: 1 }]);
    const r2 = moveKeyframes(m, [{ prop: "x", index: 1 }, { prop: "x", index: 2 }], -500);
    expect(r2.motion.tracks.x!.map((k) => [k.t, k.value])).toEqual([[0, 1], [200, 3]]);
  });
  it("löschen; ohne Spuren undefined", () => {
    const m: NodeMotion = { tracks: { x: [{ t: 0, value: 0 }], y: [{ t: 0, value: 0 }, { t: 5, value: 1 }] } };
    expect(removeKeyframes(m, [{ prop: "x", index: 0 }])?.tracks).toEqual({ y: m.tracks.y });
    expect(removeKeyframes(m, [{ prop: "x", index: 0 }, { prop: "y", index: 0 }, { prop: "y", index: 1 }])).toBeUndefined();
  });
  it("Easing und Timing setzen bzw. lösen", () => {
    const m: NodeMotion = { tracks: { x: [{ t: 0, value: 0, timing: "v" }, { t: 5, value: 1 }] } };
    const a = setKeyframeEasing(m, [{ prop: "x", index: 0 }], { variable: "e" });
    expect(a.tracks.x![0]).toEqual({ t: 0, value: 0, easing: { variable: "e" }, timing: "v" });
    expect(setKeyframeEasing(a, [{ prop: "x", index: 0 }], undefined, null).tracks.x![0]).toEqual({ t: 0, value: 0 });
  });
  it("einfügen relativ zum frühesten kopierten Keyframe", () => {
    const m = pasteKeyframes(undefined, [{ prop: "x", kf: { t: 100, value: 1, easing: LIN } }, { prop: "opacity", kf: { t: 300, value: 0.5 } }], 1000);
    expect(m.tracks.x).toEqual([{ t: 1000, value: 1, easing: LIN }]);
    expect(m.tracks.opacity).toEqual([{ t: 1200, value: 0.5 }]);
  });
});

describe("Vorlagen", () => {
  const n = node("a", { opacity: 0.8 });
  it("Einblenden endet beim aktuellen Wert", () => {
    const m = applyPreset(n, "fade-in");
    expect(m.tracks.opacity!.map((k) => k.value)).toEqual([0, 0.8]);
    expect(m.tracks.opacity!.at(-1)!.t).toBe(400);
  });
  it("Gleiten aus einer Richtung", () => {
    expect(applyPreset(n, "slide-in", { direction: "left", distance: 50 }).tracks.x!.map((k) => k.value)).toEqual([-40, 10]);
    expect(applyPreset(n, "slide-in").tracks.y!.map((k) => k.value)).toEqual([60, 20]);
  });
  it("Pulsieren in Schleife, Skalieren mit Feder", () => {
    const p = applyPreset(n, "pulse");
    expect(p.repeat).toBe("loop");
    expect(p.tracks.scale!.map((k) => k.value)).toEqual([1, 1.08, 1]);
    const s = applyPreset(n, "scale-in", { duration: 500 });
    expect(s.tracks.scale![0]!.easing).toHaveProperty("spring");
    expect(s.tracks.scale!.at(-1)).toEqual({ t: 500, value: 1 });
  });
  it("ersetzt nur betroffene Spuren, behält Auslöser", () => {
    const m = applyPreset(node("a", { motion: { tracks: { rotation: [{ t: 0, value: 0 }] }, trigger: "action" } }), "fade-in");
    expect(Object.keys(m.tracks).sort()).toEqual(["opacity", "rotation"]);
    expect(m.trigger).toBe("action");
  });
});
