/**
 * Welle 16.4: Motion als CSS – @keyframes je Eigenschaftsgruppe, Prozent aus Zeit, Verlauf je Keyframe (Kurve, Feder
 * als linear(), Easing-Variable als var()), Wiederholen und Verzögerung, Einbau in den React-Export.
 */
import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, NodeMotion, Variable } from "@moqli/model";
import { generateReact, generateReactParts, motionCss, motionCssText, springLinear } from "../src/index.ts";

const node = (id: string, extra: Partial<Node> = {}, parentId = "frame"): Node => ({
  id, type: "rectangle", name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 10, 20], size: { x: 100, y: 50 }, fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }],
  effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);
const doc = (nodes: Node[], vars: Variable[] = []): MoqliDocument => ({
  modelVersion: 1, name: "t", rootId: "page", paths: {}, assets: {}, styles: {},
  nodes: Object.fromEntries([node("page", { type: "page" } as Partial<Node>, null as unknown as string), node("frame", { type: "frame", name: "Karte", size: { x: 300, y: 200 }, transform: [1, 0, 0, 1, 0, 0] } as Partial<Node>, "page"), ...nodes].map((n) => [n.id, n])),
  variables: Object.fromEntries(vars.map((v) => [v.id, v])),
  variableCollections: { c: { id: "c", name: "Bewegung", modes: [{ id: "m1", name: "Standard" }], defaultModeId: "m1" } },
} as unknown as MoqliDocument);

const motion = (m: NodeMotion, extra: Partial<Node> = {}) => doc([node("a", { name: "Knopf", motion: m, ...extra })]);

describe("motionCss", () => {
  it("Deckkraft mit Kurve: 0 % und 100 %, Verlauf am ersten Keyframe, Dauer und fill-mode", () => {
    const d = motion({ tracks: { opacity: [{ t: 0, value: 0, easing: { curve: [0, 0, 0.58, 1] } }, { t: 400, value: 1 }] } });
    const mc = motionCss(d, d.nodes["a"]!)!;
    expect(mc.props["animation"]).toBe("knopf-opacity 400ms linear 0ms both");
    expect(mc.keyframes[0]).toBe("@keyframes knopf-opacity {\n  0% { opacity: 0; animation-timing-function: ease-out; }\n  100% { opacity: 1; }\n}");
  });
  it("Keyframes nach dem Beginn und vor dem Ende halten ihren Wert (Durchlauf aus duration)", () => {
    const d = motion({ duration: 1000, tracks: { opacity: [{ t: 200, value: 0 }, { t: 600, value: 1 }] } });
    const kf = motionCss(d, d.nodes["a"]!)!.keyframes[0]!;
    expect(kf).toContain("0% { opacity: 0; animation-timing-function: linear; }");
    expect(kf).toContain("20% { opacity: 0; animation-timing-function: ease-in-out; }");
    expect(kf).toContain("60% { opacity: 1; }");
    expect(kf).toContain("100% { opacity: 1; }");
  });
  it("Lage als translate relativ zur gestalteten Lage, Drehung und Skalierung einzeln", () => {
    const d = motion({ tracks: {
      x: [{ t: 0, value: 50 }, { t: 300, value: 10 }], y: [{ t: 0, value: 20 }, { t: 300, value: 60 }],
      rotation: [{ t: 0, value: 0 }, { t: 300, value: 90 }], scale: [{ t: 0, value: 0.5 }, { t: 300, value: 1 }],
    } });
    const mc = motionCss(d, d.nodes["a"]!)!;
    expect(mc.keyframes.find((k) => k.includes("knopf-translate"))).toContain("0% { translate: 40px 0px;");
    expect(mc.keyframes.find((k) => k.includes("knopf-translate"))).toContain("100% { translate: 0px 40px; }");
    expect(mc.keyframes.find((k) => k.includes("knopf-rotate"))).toContain("100% { rotate: 90deg; }");
    expect(mc.keyframes.find((k) => k.includes("knopf-scale"))).toContain("0% { scale: 0.5;");
    expect(mc.props["animation"]!.split(", ")).toHaveLength(3);
  });
  it("X und Y mit verschiedenen Takten werden gemeinsam gesampelt (linear)", () => {
    const d = motion({ tracks: { x: [{ t: 0, value: 10 }, { t: 100, value: 20 }], y: [{ t: 0, value: 20 }, { t: 300, value: 80 }] } });
    const kf = motionCss(d, d.nodes["a"]!)!.keyframes[0]!;
    expect(kf.split("\n").length).toBeGreaterThan(15);
    expect(kf).toContain("animation-timing-function: linear;");
    expect(kf).toContain("100% { translate: 10px 60px; }");
  });
  it("Feder als linear() mit Stützstellen (überschwingt), Easing-Variable als var() mit Rückfall", () => {
    const v = { id: "e", name: "motion/easing/standard", collectionId: "c", type: "easing", valuesByMode: { m1: [0.2, 0, 0, 1] } } as unknown as Variable;
    const d = doc([node("a", { name: "Knopf", motion: { tracks: {
      scale: [{ t: 0, value: 0.6, easing: { spring: { mass: 1, stiffness: 300, damping: 10 } } }, { t: 500, value: 1 }],
      opacity: [{ t: 0, value: 0, easing: { variable: "e" } }, { t: 200, value: 1 }],
    } } })], [v]);
    const mc = motionCss(d, d.nodes["a"]!)!;
    const scale = mc.keyframes.find((k) => k.includes("scale"))!;
    expect(scale).toMatch(/animation-timing-function: linear\(0, [^)]*, 1\);/);
    const vals = /linear\(([^)]*)\)/.exec(scale)![1]!.split(", ").map(Number);
    expect(Math.max(...vals)).toBeGreaterThan(1);
    expect(mc.keyframes.find((k) => k.includes("opacity"))).toContain("animation-timing-function: var(--motion-easing-standard, cubic-bezier(0.2, 0, 0, 1));");
    expect(springLinear((p) => p, 4)).toBe("linear(0, 0.25, 0.5, 0.75, 1)");
  });
  it("Schleife, Hin und zurück, Verzögerung und Auslöser „Animation abspielen“", () => {
    const tracks = { opacity: [{ t: 0, value: 0 }, { t: 100, value: 1 }] };
    const loop = motion({ tracks, repeat: "loop", delay: 250 });
    expect(motionCss(loop, loop.nodes["a"]!)!.props["animation"]).toBe("knopf-opacity 100ms linear 250ms infinite both");
    const alt = motion({ tracks, repeat: "alternate", trigger: "action" });
    const mc = motionCss(alt, alt.nodes["a"]!)!;
    expect(mc.props["animation"]).toContain("infinite alternate both");
    expect(mc.props["animation-play-state"]).toBe("paused");
    expect(motionCssText(mc)).toContain("/* Auslöser „Animation abspielen“");
  });
  it("Füllfarbe: background-color, bei Text color; Eckenradius als border-radius", () => {
    const fill = { fill: [{ t: 0, value: { r: 1, g: 0, b: 0, a: 1 } }, { t: 100, value: { r: 0, g: 0, b: 1, a: 0.5 } }], cornerRadius: [{ t: 0, value: 0 }, { t: 100, value: 12 }] };
    const d = motion({ tracks: fill });
    const mc = motionCss(d, d.nodes["a"]!)!;
    expect(mc.keyframes.join("\n")).toContain("0% { background-color: #ff0000;");
    expect(mc.keyframes.join("\n")).toContain("100% { background-color: rgba(0, 0, 255, 0.5); }");
    expect(mc.keyframes.join("\n")).toContain("100% { border-radius: 12px; }");
    const t = motion({ tracks: { fill: fill.fill } }, { type: "text" } as Partial<Node>);
    expect(motionCss(t, t.nodes["a"]!)!.keyframes[0]).toContain("color: #ff0000;");
  });
  it("ohne Animation oder ohne Dauer undefined", () => {
    const d = motion({ tracks: { opacity: [{ t: 0, value: 1 }] } });
    expect(motionCss(d, d.nodes["frame"]!)).toBeUndefined();
    expect(motionCss(d, d.nodes["a"]!)).toBeUndefined();
  });
});

describe("React-Export mit Motion", () => {
  const d = motion({ tracks: { opacity: [{ t: 0, value: 0, easing: { curve: [0, 0, 0.58, 1] } }, { t: 400, value: 1 }] } });
  it("CSS-Module: animation in der Klasse, @keyframes im Modul", () => {
    const p = generateReactParts(d, "frame", { styling: "css", instances: "component" });
    expect(p.css).toMatch(/\.knopf \{[^}]*animation: knopf-opacity 400ms linear 0ms both;/);
    expect(p.css).toContain("@keyframes knopf-opacity {");
  });
  it("Tailwind: animation als beliebige Eigenschaft, Keyframes als <style> neben der obersten Ebene", () => {
    const tsx = generateReact(d, "frame", { styling: "tailwind", instances: "component" });
    expect(tsx).toContain("[animation:knopf-opacity_400ms_linear_0ms_both]");
    expect(tsx).toContain("const MOTION_KEYFRAMES = `\n@keyframes knopf-opacity {");
    expect(tsx).toMatch(/return \(\n {4}<>\n {6}<style>\{MOTION_KEYFRAMES\}<\/style>\n {6}<div/);
  });
  it("ohne Motion unverändert (kein <style>)", () => {
    const plain = doc([node("a", { name: "Knopf" })]);
    expect(generateReact(plain, "frame", { styling: "tailwind", instances: "component" })).not.toContain("MOTION_KEYFRAMES");
  });
});
