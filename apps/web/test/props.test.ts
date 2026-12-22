import { describe, expect, it } from "vitest";
import type { Node } from "@moqli/model";
import { copyProps, propsPatch } from "../src/props.ts";

const base = (type: Node["type"], extra: Partial<Node> = {}): Node => ({
  id: type, type, name: type, parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

describe("Eigenschaften kopieren/einfügen", () => {
  const red = { type: "solid" as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const };
  const src = base("frame", { fills: [red], opacity: 0.5, blendMode: "pass-through", cornerRadius: 8,
    stroke: { paints: [red], weight: 2, align: "inside", join: "miter", cap: "none" },
    effects: [{ type: "layer-blur", radius: 4, visible: true }] });

  it("überträgt Aussehen, aber nicht Geometrie", () => {
    const patch = propsPatch(base("rectangle", { size: { x: 99, y: 99 } }), copyProps(src));
    expect(patch).toMatchObject({ fills: [red], opacity: 0.5, cornerRadius: 8, blendMode: "normal" });
    expect(patch.stroke?.weight).toBe(2);
    expect(patch.size).toBeUndefined();
  });

  it("setzt Radius nur bei Formen mit Ecken und entfernt fehlende Kontur", () => {
    const p = copyProps(base("ellipse", { fills: [red] }));
    expect(propsPatch(base("ellipse"), p)).not.toHaveProperty("cornerRadius");
    expect(propsPatch(base("rectangle", { cornerRadius: 5 }), p).cornerRadius).toBe(0);
    expect("stroke" in propsPatch(base("rectangle"), p) && propsPatch(base("rectangle"), p).stroke).toBeFalsy();
  });

  it("nimmt den Textstil nur von Texten mit", () => {
    expect(copyProps(src).text).toBeUndefined();
    const t = base("text", { text: { characters: "x", autoResize: "none", style: { fontFamily: "Inter" } as never } });
    expect(copyProps(t).text?.fontFamily).toBe("Inter");
  });
});
