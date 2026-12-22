import { describe, expect, it } from "vitest";
import { applyPlan, deviceChrome, deviceSize, effectivePadding, matchDeviceProfile, planOps, safeInsets, scaleSvgPath, type MoqliDocument, type Node } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: { "0:0": base("0:0", "document", null), "0:1": base("0:1", "page", "0:0") },
});
let n = 0;
const newId = () => `d${++n}`;
const fakeText = (node: Node) => ({ size: { x: node.text!.characters.length * 8, y: node.text!.style.fontSize * 1.2 }, derived: { glyphs: [], layoutSize: { x: 0, y: 0 } }, paths: {} });

describe("Geräteprofile", () => {
  it("Größe, Querformat, Safe Area und Erkennung", () => {
    expect(deviceSize({ profile: "iphone-16" })).toEqual({ x: 393, y: 852 });
    expect(deviceSize({ profile: "iphone-16", landscape: true })).toEqual({ x: 852, y: 393 });
    expect(safeInsets({ profile: "iphone-16" })).toEqual({ top: 59, right: 0, bottom: 34, left: 0 });
    expect(safeInsets({ profile: "iphone-16", landscape: true })).toMatchObject({ left: 59, right: 59, top: 0 });
    expect(matchDeviceProfile(852, 393)).toMatchObject({ profile: { id: "iphone-16" }, landscape: true });
    expect(matchDeviceProfile(1000, 1000)).toBeUndefined();
    const c = deviceChrome({ profile: "iphone-16", statusBar: "light" }, 393, 852)!;
    expect(c.cutout).toMatchObject({ kind: "island", w: 125 });
    expect(c.statusBar).toMatchObject({ tone: "light", h: 54 });
    expect(c.homeIndicator!.y).toBeGreaterThan(830);
    expect(deviceChrome({ profile: "android-compact" }, 360, 640)!.navButtons).toMatchObject({ y: 592, h: 48 });
  });

  it("Safe Area als Innenabstand im Auto Layout", () => {
    const al = { direction: "vertical" as const, spacing: 0, padding: { top: 16, right: 16, bottom: 16, left: 16 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "fixed" as const, counterSizing: "fixed" as const, wrap: false };
    expect(effectivePadding({ autoLayout: al })).toEqual(al.padding);
    expect(effectivePadding({ autoLayout: al, device: { profile: "iphone-16", safePadding: true } })).toEqual({ top: 59, right: 16, bottom: 34, left: 16 });
  });

  it("SVG-Pfade skalieren", () => {
    expect(scaleSvgPath("M0 0L24 12h-6v6a2 2 0 0 1 4 4Z", 2, 2)).toBe("M0 0 L48 24 h-12 v12 a4 4 0 0 1 8 8 Z");
  });
});

describe("Befehle für Vorlagen", () => {
  it("Seite, Variablen, Gerät, Vektor, Schatten und Interaktionen", () => {
    const plan = planOps(doc(), [
      { op: "variables", collection: "Thema", modes: ["Hell", "Dunkel"], variables: { "Hintergrund": { values: { Hell: "#ffffff", Dunkel: "#000000" } }, "Abstand": { value: 16 } } },
      { op: "page", ref: "p", name: "Bildschirme" },
      { op: "create", ref: "a", type: "frame", parent: "$p", props: { name: "Start", device: { profile: "iphone-16", safePadding: true }, fillVariable: "Thema/Hintergrund", autoLayout: { direction: "vertical", padding: 16, primarySizing: "fixed", counterSizing: "fixed" }, flowStart: "App" } },
      { op: "create", ref: "t", type: "text", parent: "$a", props: { text: "Weiter", interactions: [{ navigate: "$b", transition: "push", direction: "left" }] } },
      { op: "create", type: "vector", parent: "$a", props: { width: 48, height: 48, path: "M0 0H24V24H0Z", pathBox: [24, 24], shadow: { y: 2, blur: 8 } } },
      { op: "create", ref: "b", type: "frame", parent: "$p", props: { name: "Detail", x: 500, device: { profile: "iphone-16" }, interactions: [{ back: true, trigger: "after-delay", delay: 2 }, { setMode: { collection: "Thema", mode: "Dunkel" } }] } },
    ], { newId, layoutText: fakeText });
    const d = applyPlan(doc(), plan);
    const col = Object.values(d.variableCollections).find((c) => c.name === "Thema")!;
    expect(col.modes.map((m) => m.name)).toEqual(["Hell", "Dunkel"]);
    const abstand = Object.values(d.variables).find((v) => v.name === "Abstand")!;
    expect(Object.values(abstand.valuesByMode)).toEqual([16, 16]);
    const page = d.nodes[plan.refs["p"]!]!;
    expect(page).toMatchObject({ type: "page", parentId: "0:0" });
    const a = d.nodes[plan.refs["a"]!]!;
    expect(a.size).toEqual({ x: 393, y: 852 });
    expect(a.prototype?.start?.name).toBe("App");
    const t = d.nodes[plan.refs["t"]!]!;
    expect(t.transform.slice(4)).toEqual([16, 59]);
    expect(t.prototype?.interactions?.[0]?.actions[0]).toMatchObject({ type: "navigate", target: plan.refs["b"], transition: { type: "push", direction: "left" } });
    const vec = Object.values(d.nodes).find((x) => x.type === "vector")!;
    expect(d.paths[vec.derived!.fillGeometry![0]!.pathId]).toBe("M0 0 H48 V48 H0 Z");
    expect(vec.effects[0]).toMatchObject({ type: "drop-shadow", offset: { x: 0, y: 2 }, radius: 8 });
    const b = d.nodes[plan.refs["b"]!]!;
    expect(b.prototype?.interactions?.map((i) => i.actions[0]!.type)).toEqual(["back", "set-mode"]);
    expect(b.prototype?.interactions?.[1]?.actions[0]).toMatchObject({ collectionId: col.id, modeId: col.modes[1]!.id });
  });
});
