import { describe, expect, it } from "vitest";
import { applyStyle, detachEditedStyles, styleChanges, styleFromNode, styleMatches, styleOrError, styleUses, unlinkStyle, type MoqliDocument, type Node, type Paint, type Style } from "../src/index.ts";

const solid = (r: number): Paint => ({ type: "solid", color: { r, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" });
const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [solid(0)], effects: [], clipsContent: false, ...extra,
}) as Node;
const text = { characters: "Hallo", autoResize: "none" as const, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 12, textAlign: "center" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } } };

describe("Stile", () => {
  const styles: Record<string, Style> = {
    rot: { id: "rot", name: "Farben/Rot", type: "paint", paints: [solid(1)] },
    gross: { id: "gross", name: "Überschrift", type: "text", text: { fontFamily: "Inter", fontStyle: "Bold", fontSize: 24, textAlign: "left", lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } },
  };
  const doc = { modelVersion: 1, name: "", rootId: "p", nodes: { a: node("a"), t: node("t", { type: "text", text }) }, paths: {}, variables: {}, variableCollections: {}, styles, assets: {} } as MoqliDocument;

  it("wendet an, folgt Änderungen und löst sich beim Bearbeiten", () => {
    const p = applyStyle(doc, "a", "fill", "rot")!;
    expect(p).toEqual({ fills: [solid(1)], styleRefs: { fill: "rot" } });
    expect(applyStyle(doc, "a", "text", "rot")).toBeUndefined(); // falsche Art
    const d2 = { ...doc, nodes: { ...doc.nodes, a: { ...doc.nodes.a!, ...p } } } as MoqliDocument;
    expect(styleUses(d2, "rot")).toEqual([{ id: "a", kind: "fill" }]);
    expect(styleMatches(d2.nodes.a!, "fill", styles.rot!)).toBe(true);
    // Stil ändern → Knoten zieht nach
    const d3 = { ...d2, styles: { ...styles, rot: { ...styles.rot!, paints: [solid(0.5)] } } };
    expect(styleChanges(d3, "rot").updates).toEqual({ a: { fills: [solid(0.5)] } });
    // von Hand ändern → Verknüpfung weg; gleicher Wert → bleibt
    expect(detachEditedStyles(d2.nodes.a!, { fills: [solid(0.2)] })).toEqual({ fills: [solid(0.2)], styleRefs: undefined });
    expect(detachEditedStyles(d2.nodes.a!, { fills: [solid(1)] })).toEqual({ fills: [solid(1)] });
    expect(detachEditedStyles(d2.nodes.a!, { opacity: 0.5 })).toEqual({ opacity: 0.5 });
    expect(unlinkStyle(d2, "rot")).toEqual({ a: { styleRefs: undefined } });
  });

  it("Textstil lässt die Ausrichtung am Text", () => {
    const p = applyStyle(doc, "t", "text", "gross")!;
    expect(p.text!.style).toMatchObject({ fontStyle: "Bold", fontSize: 24, textAlign: "center" });
    const t2 = { ...doc.nodes.t!, ...p } as Node;
    expect(styleMatches(t2, "text", styles.gross!)).toBe(true);
    expect(styleChanges({ ...doc, nodes: { ...doc.nodes, t: t2 } }, "gross").texts).toEqual(["t"]);
    expect(styleFromNode(t2, "text", "neu", "Neu")!.text).not.toHaveProperty("textAlign");
  });

  it("Rasterstile: anwenden, vergleichen, beim Bearbeiten lösen", () => {
    const g = { pattern: "columns" as const, visible: true, color: { r: 1, g: 0, b: 0, a: 0.1 }, alignment: "stretch" as const, count: 12, size: 0, gutter: 20, offset: 20 };
    const d = { ...doc, styles: { raster: { id: "raster", name: "12 Spalten", type: "grid", grids: [g] } as Style } } as MoqliDocument;
    const p = applyStyle(d, "a", "grid", "raster")!;
    expect(p).toEqual({ layoutGrids: [g], styleRefs: { grid: "raster" } });
    const a = { ...d.nodes.a!, ...p } as Node;
    expect(styleMatches(a, "grid", d.styles!.raster!)).toBe(true);
    expect(styleFromNode(a, "grid", "x", "X")).toMatchObject({ type: "grid", grids: [g] });
    expect(detachEditedStyles(a, { layoutGrids: undefined })).toEqual({ layoutGrids: undefined, styleRefs: undefined });
  });

  it("gleichwertige Doppel sind nicht mehrdeutig, verschiedene schon", () => {
    const t = (size: number) => ({ fontFamily: "Inter", fontStyle: "Regular", fontSize: size, textAlign: "left" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } });
    const same = { styles: { c1: { id: "c1", name: "Caption 1", type: "text", text: t(12) }, c2: { id: "c2", name: "Caption 1", type: "text", text: t(12) } } as Record<string, Style> };
    expect(styleOrError(same, "Caption 1", "text")).toEqual({ style: same.styles.c1 });
    const old = { styles: { c1: { id: "c1", name: "Caption 1", type: "text", text: t(12), deprecated: { note: "alt" } }, c2: { id: "c2", name: "Caption 1", type: "text", text: t(11) } } as Record<string, Style> };
    expect(styleOrError(old, "Caption 1", "text")).toEqual({ style: old.styles.c2 });
    const diff = { styles: { c1: { id: "c1", name: "Caption 1", type: "text", text: t(12) }, c2: { id: "c2", name: "Caption 1", type: "text", text: t(11) } } as Record<string, Style> };
    expect(styleOrError(diff, "Caption 1", "text")).toMatchObject({ error: expect.stringContaining("mehrdeutig") });
  });
});
