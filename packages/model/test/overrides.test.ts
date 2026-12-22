import { describe, expect, it } from "vitest";
import { clearOverrides, instancePatch, overrideCount, overridablePatch, overridesAt, resolveNode, setOverride, splitAddress, type InstanceOverride, type Node } from "../src/index.ts";

describe("Overrides in Instanzen", () => {
  it("zerlegt Adressen", () => {
    expect(splitAddress("1:2")).toBeUndefined();
    expect(splitAddress("1:2;3:4/5:6")).toEqual({ instanceId: "1:2", path: ["3:4", "5:6"] });
  });

  it("fasst Einträge eines Pfads zusammen und entfernt Felder", () => {
    let list: InstanceOverride[] = [{ path: ["a"], props: { visible: false } }, { path: ["a"], props: { opacity: 0.5 } }, { path: ["b"], props: { name: "B" } }];
    list = setOverride(list, ["a"], { opacity: 0.2, name: "A" });
    expect(list.filter((o) => o.path[0] === "a")).toHaveLength(1);
    expect(overridesAt(list, ["a"])).toEqual({ visible: false, opacity: 0.2, name: "A" });
    list = setOverride(list, ["a"], { visible: undefined, opacity: undefined, name: undefined });
    expect(list).toEqual([{ path: ["b"], props: { name: "B" } }]);
  });

  it("setzt Teilbäume zurück und zählt", () => {
    const list: InstanceOverride[] = [{ path: ["a"], props: { visible: false, opacity: 1 } }, { path: ["a", "x"], props: { name: "X" } }, { path: ["ab"], props: { name: "AB" } }];
    expect(overrideCount(list)).toBe(4);
    expect(overrideCount(list, ["a"])).toBe(3);
    expect(clearOverrides(list, ["a"])).toEqual([{ path: ["ab"], props: { name: "AB" } }]);
    expect(clearOverrides(list)).toEqual([]);
  });

  it("lässt nur überschreibbare Felder durch und wirkt in der Auflösung", () => {
    // seit Welle 7.8 ist auch die Sperre überschreibbar (Schloss in der Ebenenliste, wie in Figma), seit 9.5 der Mischmodus
    const p = overridablePatch({ name: "N", opacity: 0.3, transform: [1, 0, 0, 1, 5, 5], locked: true, blendMode: "multiply", isMask: true });
    expect(p).toEqual({ name: "N", opacity: 0.3, locked: true, blendMode: "multiply" });
    const node = { id: "c", name: "orig", opacity: 1, visible: true } as Node;
    const r = resolveNode(node, ["c"], [{ base: [], overrides: new Map([["c", p]]), derived: new Map() }]);
    expect(r.name).toBe("N");
    expect(r.opacity).toBe(0.3);
  });

  it("überschreibt Radius, Konturstärke und Auto Layout nur mit geänderten Feldern", () => {
    const paints = [{ type: "solid", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];
    const node = {
      id: "c", name: "Box", opacity: 1, visible: true, cornerRadius: 4, size: { x: 100, y: 40 },
      stroke: { paints, weight: 1, align: "inside", join: "miter", cap: "none" },
      autoLayout: { direction: "horizontal", spacing: 8, padding: { top: 4, right: 4, bottom: 4, left: 4 }, primaryAlign: "start", counterAlign: "center", primarySizing: "hug", counterSizing: "hug" },
      derived: { fillGeometry: [{ pathId: "p", windingRule: "nonzero" }] },
    } as unknown as Node;
    const p1 = instancePatch(node, { stroke: { ...node.stroke!, weight: 3, sides: { top: 0, right: 0, bottom: 3, left: 0 } } });
    // Farbe unverändert: kein Farb-Override, nur Stärke und Seiten
    expect(p1).toEqual({ strokeProps: { weight: 3, sides: { top: 0, right: 0, bottom: 3, left: 0 } } });
    const p2 = instancePatch(node, { autoLayout: { ...node.autoLayout!, spacing: 16 } }, p1);
    expect(p2).toEqual({ autoLayout: { spacing: 16 } });
    const p3 = instancePatch(node, { cornerRadius: 12, size: { x: 100, y: 40 } });
    expect(p3).toEqual({ cornerRadius: 12 });
    const r = resolveNode(node, ["c"], [{ base: [], overrides: new Map([["c", { ...p1, ...p2, ...p3 }]]), derived: new Map() }]);
    expect(r.stroke?.weight).toBe(3);
    expect(r.stroke?.sides?.bottom).toBe(3);
    expect(r.stroke?.align).toBe("inside");
    expect(r.autoLayout?.spacing).toBe(16);
    expect(r.autoLayout?.padding.top).toBe(4);
    expect(r.cornerRadius).toBe(12);
    // geänderte Form: vorberechnete Geometrie fällt weg
    expect(r.derived?.fillGeometry).toBeUndefined();
  });

  it("überschreibt den Textstil nur mit geänderten Feldern, auch über Style Runs", () => {
    const style = { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 14, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } };
    const node = {
      id: "t", name: "Label", opacity: 1, visible: true, type: "text",
      text: { characters: "Hallo", style, autoResize: "width-and-height", runs: [{ start: 0, end: 2, style: { fontSize: 20, textDecoration: "underline" } }] },
    } as Node;
    const p1 = instancePatch(node, { text: { ...node.text!, style: { ...style, fontSize: 16, fontStyle: "Bold", fontWeight: 700 } } });
    expect(p1).toEqual({ textStyle: { fontSize: 16, fontStyle: "Bold", fontWeight: 700 } });
    const p2 = instancePatch(node, { text: { ...node.text!, autoResize: "height", characters: "Neu" } }, p1);
    expect(p2.textProps).toEqual({ autoResize: "height" });
    expect(p2.text?.characters).toBe("Neu");
    expect(p2.textStyle).toBeUndefined();
    const r = resolveNode(node, ["t"], [{ base: [], overrides: new Map([["t", { ...p1, ...p2 }]]), derived: new Map() }]);
    expect(r.text?.style).toMatchObject({ fontSize: 16, fontStyle: "Bold", fontWeight: 700, fontFamily: "Inter" });
    expect(r.text?.runs).toEqual([{ start: 0, end: 2, style: { textDecoration: "underline" } }]);
    expect([r.text?.autoResize, r.text?.characters]).toEqual(["height", "Neu"]);
    expect(node.text!.style.fontSize).toBe(14);
  });
});
