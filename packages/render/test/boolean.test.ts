import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { booleanPath, createContext, outlinePath, renderToPng } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";

const rect = (id: string, x: number, y: number, w: number, h: number, position: string): Node => ({
  id, type: "rectangle", name: id, parentId: "b", position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, fills: [], effects: [], clipsContent: false, isMask: false,
});

function doc(op?: Node["booleanOp"]): MoqliDocument {
  const b: Node = { ...rect("b", 0, 0, 30, 20, "a"), type: "boolean", parentId: "p", ...(op ? { booleanOp: op } : {}) };
  const page: Node = { ...rect("p", 0, 0, 0, 0, "a"), type: "page", parentId: null };
  return { nodes: { p: page, b, r1: rect("r1", 0, 0, 20, 20, "a"), r2: rect("r2", 10, 0, 20, 20, "b") }, paths: {}, variables: {}, styles: {} } as unknown as MoqliDocument;
}

describe("Boolesche Verknüpfung", () => {
  it("rechnet Vereinigung, Subtraktion, Schnittmenge aus den Kindern", async () => {
    const ck = await loadCanvasKit();
    const bounds = (op?: Node["booleanOp"]) => {
      const ctx = createContext(ck, doc(op), new Map());
      const p = booleanPath(ctx, ctx.doc.nodes["b"]!)!;
      const r = Array.from(p.computeTightBounds());
      const inside = [p.contains(5, 10), p.contains(15, 10), p.contains(25, 10)];
      p.delete();
      return { r, inside };
    };
    expect(bounds()).toEqual({ r: [0, 0, 30, 20], inside: [true, true, true] });
    expect(bounds("subtract")).toEqual({ r: [0, 0, 10, 20], inside: [true, false, false] });
    expect(bounds("intersect")).toEqual({ r: [10, 0, 20, 20], inside: [false, true, false] });
    expect(bounds("exclude").inside).toEqual([true, false, true]);
  });

  it("liefert den Umriss einer Verknüpfung auch über outlinePath", async () => {
    const ck = await loadCanvasKit();
    const ctx = createContext(ck, doc("subtract"), new Map());
    const p = outlinePath(ctx, ctx.doc.nodes["b"]!)!;
    expect(p.toSVGString()).toContain("M");
    p.delete();
  });

  it("leere Figma-Geometrie bleibt leer (auf 0 verkleinertes Symbol), fehlende wird live gerechnet", async () => {
    const ck = await loadCanvasKit();
    const alpha = (fillGeometry?: { pathId: string; windingRule: "nonzero" }[]) => {
      const d = doc();
      d.nodes.b = { ...d.nodes.b!, fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as never, ...(fillGeometry ? { derived: { fillGeometry } } : {}) };
      d.paths = { leer: "" };
      const png = renderToPng(createContext(ck, d, new Map()), { pageId: "p", region: { x: 0, y: 0, width: 30, height: 20 }, scale: 1, background: null });
      const img = ck.MakeImageFromEncoded(png)!;
      const px = img.readPixels(0, 0, { width: 30, height: 20, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
      img.delete();
      return px[(10 * 30 + 5) * 4 + 3];
    };
    expect(alpha()).toBe(255);
    expect(alpha([{ pathId: "leer", windingRule: "nonzero" }])).toBe(0);
  });
});
