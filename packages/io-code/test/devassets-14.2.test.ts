import { describe, expect, it } from "vitest";
import { resolveTree, type MoqliDocument, type Node } from "@moqli/model";
import { collectDevAssets, countDevAssets, isIconLike } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 24, y: 24 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const img = (hash: string) => [{ type: "image", imageHash: hash, scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];

function makeDoc(): MoqliDocument {
  return {
    modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
    nodes: {
      d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
      star: node("star", "component", "p", "a", { name: "Icons/Star" }),
      starV: node("starV", "vector", "star", "a"),
      screen: node("screen", "frame", "p", "b", { name: "Seite", size: { x: 400, y: 800 }, transform: [1, 0, 0, 1, 100, 50] }),
      i1: node("i1", "instance", "screen", "a", { transform: [1, 0, 0, 1, 10, 10], component: { componentId: "star", overrides: [] } }),
      i2: node("i2", "instance", "screen", "b", { component: { componentId: "star", overrides: [] } }),
      photo: node("photo", "rectangle", "screen", "c", { name: "Foto", size: { x: 200, y: 100 }, fills: img("h1") }),
      photo2: node("photo2", "rectangle", "screen", "d", { name: "Foto 2", size: { x: 200, y: 100 }, fills: img("h1") }),
      logo: node("logo", "frame", "screen", "e", { name: "Logo", exportSettings: [{ format: "svg", constraint: { type: "scale", value: 1 }, suffix: "" }] }),
      logoV: node("logoV", "vector", "logo", "a"),
      card: node("card", "component", "screen", "f", { name: "Karte" }),
      cardT: node("cardT", "text", "card", "a"),
      big: node("big", "component", "screen", "g", { name: "Riesig", size: { x: 300, y: 300 } }),
      bigV: node("bigV", "vector", "big", "a"),
      hidden: node("hidden", "rectangle", "screen", "h", { visible: false, fills: img("h2") }),
      cut: node("cut", "slice", "screen", "i"),
    },
  } as unknown as MoqliDocument;
}

describe("Assets im Dev Mode (Welle 14.2)", () => {
  it("erkennt Icons: kleine Komponenten bzw. Instanzen nur aus Vektorformen", () => {
    const doc = makeDoc();
    const r = (id: string) => resolveTree(doc, id)!;
    expect(isIconLike(r("star"))).toBe(true);
    expect(isIconLike(r("i1"))).toBe(true);
    expect(isIconLike(r("card"))).toBe(false); // Text
    expect(isIconLike(r("big"))).toBe(false); // zu groß
    expect(isIconLike(r("screen"))).toBe(false);
  });

  it("sammelt Exporte, Icons (je Komponente einmal) und Bilder (je Bild einmal)", () => {
    const doc = makeDoc();
    const seen = new Set<string>();
    const page = [...collectDevAssets(resolveTree(doc, "star")!, doc.nodes["star"]!.transform, seen), ...collectDevAssets(resolveTree(doc, "screen")!, doc.nodes["screen"]!.transform, seen)];
    expect(page.map((a) => [a.kind, a.resolved.node.name])).toEqual([
      ["icon", "Icons/Star"], ["image", "Foto"], ["export", "Logo"], ["export", "cut"],
    ]);
    expect(countDevAssets(page)).toEqual({ export: 2, icon: 1, image: 1 });
    expect(page[0]!.settings[0]!.format).toBe("svg");
    expect(page[1]!.settings[0]).toMatchObject({ format: "png", suffix: "@2x" });
    // Weltlage: Seite + Ebene
    expect(page[1]!.world[4]).toBe(100);
  });

  it("listet Icon-Instanzen, wenn die Komponente nicht im Umfang liegt", () => {
    const doc = makeDoc();
    const list = collectDevAssets(resolveTree(doc, "screen")!, doc.nodes["screen"]!.transform);
    const icon = list.find((a) => a.kind === "icon")!;
    expect(icon.resolved.node.id).toBe("i1");
    expect(icon.world[4]).toBe(110);
    expect(list.filter((a) => a.kind === "icon")).toHaveLength(1);
  });
});
