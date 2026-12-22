import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { existsSync, readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { importFig } from "@moqli/io-figma";
import { clipFromDocument, copyNodes, detachMissing, figmaClipboardBytes, fromHtml, libraryNeeds, missingRefs, pasteNodes, toHtml } from "../src/clipboard.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc: MoqliDocument = {
  modelVersion: 1, name: "T", rootId: "d", paths: { g1: "M0 0L1 1", other: "M2 2" }, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    d: node("d", null, "!", { type: "document" }), p: node("p", "d", "a", { type: "page" }),
    a: node("a", "p", "a", { transform: [1, 0, 0, 1, 100, 50] }),
    a1: node("a1", "a", "a", { type: "vector", transform: [1, 0, 0, 1, 5, 5], derived: { fillGeometry: [{ pathId: "g1", windingRule: "nonzero" }] } }),
    b: node("b", "p", "b", { transform: [1, 0, 0, 1, 300, 0], autoLayout: { direction: "horizontal", spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false } }),
    i: node("i", "p", "c", { type: "instance", component: { componentId: "x", overrides: [] }, fills: [{ type: "image", imageHash: "h", scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" }] }),
  },
};

describe("Zwischenablage", () => {
  it("kopiert Teilbaum und benötigte Pfade; Nachfahren mitgewählter Knoten sind keine Ausgangsknoten", () => {
    const d = copyNodes(doc, "f", [{ id: "a1", world: [1, 0, 0, 1, 105, 55], bounds: { x: 105, y: 55, w: 10, h: 10 } }, { id: "a", world: [1, 0, 0, 1, 100, 50], bounds: { x: 100, y: 50, w: 10, h: 10 } }]);
    expect(d.roots.map((r) => r.id)).toEqual(["a"]);
    expect(d.nodes.map((n) => n.id)).toEqual(["a", "a1"]);
    expect(d.paths).toEqual({ g1: "M0 0L1 1" });
    expect(fromHtml(toHtml(d))).toEqual(d);
  });

  it("fügt mit neuen IDs ein, erhält die Weltlage und positioniert in Auto Layout absolut", () => {
    const d = copyNodes(doc, "f", [{ id: "a", world: [1, 0, 0, 1, 100, 50], bounds: { x: 100, y: 50, w: 10, h: 10 } }]);
    const r = pasteNodes(d, doc, "b", [1, 0, 0, 1, 300, 0]);
    const root = r.nodes.find((n) => n.id === r.roots[0])!;
    expect(root.parentId).toBe("b");
    expect(root.transform).toEqual([1, 0, 0, 1, -200, 50]);
    expect(root.layoutChild?.absolute).toBe(true);
    const child = r.nodes.find((n) => n.name === "a1")!;
    expect(child.parentId).toBe(root.id);
    expect(child.id).not.toBe("a1");
    const r2 = pasteNodes(d, doc, "p", [1, 0, 0, 1, 0, 0], undefined, { x: 10, y: 0 });
    expect(r2.nodes[0]!.transform[4]).toBe(110);
    expect(r2.nodes[0]!.position > "c").toBe(true);
  });

  it("meldet fehlende Bilder und Komponenten in der Zieldatei", () => {
    const d = copyNodes(doc, "f", [{ id: "i", world: [1, 0, 0, 1, 0, 0], bounds: { x: 0, y: 0, w: 10, h: 10 } }]);
    expect(missingRefs(d, doc)).toEqual({ images: 1, components: 1 });
    expect(fromHtml("<b>kein moqli</b>")).toBeUndefined();
  });

  it("löst Instanzen ohne Komponente im Ziel in Ebenen auf (mit Overrides)", () => {
    const red = { type: "solid" as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const };
    const src: MoqliDocument = { ...doc, nodes: {
      ...doc.nodes,
      c: node("c", "p", "x", { type: "component", size: { x: 40, y: 20 } }),
      r: node("r", "c", "a", { type: "rectangle", transform: [1, 0, 0, 1, 3, 4] }),
      j: node("j", "p", "y", { type: "instance", transform: [1, 0, 0, 1, 7, 8], component: { componentId: "c", overrides: [{ path: ["r"], props: { fills: [red] } }] } }),
    } };
    const d = copyNodes(src, "f", [{ id: "j", world: [1, 0, 0, 1, 7, 8], bounds: { x: 7, y: 8, w: 10, h: 10 } }]);
    expect(d.components?.map((n) => n.id)).toEqual(["c", "r"]);
    // Ziel hat die Komponente: Instanz bleibt
    expect(detachMissing(d, src)).toBe(d);
    const out = detachMissing(d, doc);
    const root = out.nodes.find((n) => n.id === "j")!;
    expect(root.type).toBe("frame");
    expect(root.component).toBeUndefined();
    expect(root.transform).toEqual([1, 0, 0, 1, 7, 8]);
    const kid = out.nodes.find((n) => n.parentId === "j")!;
    expect(kid.fills).toEqual([red]);
    expect(kid.transform).toEqual([1, 0, 0, 1, 3, 4]);
    const pasted = pasteNodes(out, doc, "p", [1, 0, 0, 1, 0, 0]);
    expect(new Set(pasted.nodes.map((n) => n.id)).size).toBe(2);
  });

  it("Bibliothekskomponenten, die im Ziel fehlen, zum Nachladen melden statt abzulösen (auch Varianten über ihr Set)", () => {
    const lib = { id: "L", key: "L:set", version: 2 };
    const src: MoqliDocument = { ...doc, nodes: {
      ...doc.nodes,
      // Kopie eines Sets aus Bibliothek L: `library` nur am Set
      s: node("s", "p", "x", { type: "component-set", library: lib }),
      v: node("v", "s", "a", { type: "component" }),
      k: node("k", "p", "y", { type: "component" }),
      j: node("j", "p", "z", { type: "instance", component: { componentId: "v", overrides: [] } }),
      m: node("m", "p", "zz", { type: "instance", component: { componentId: "k", overrides: [] } }),
    } };
    const d = copyNodes(src, "F", [{ id: "j", world: [1, 0, 0, 1, 0, 0], bounds: { x: 0, y: 0, w: 10, h: 10 } }, { id: "m", world: [1, 0, 0, 1, 0, 0], bounds: { x: 0, y: 0, w: 10, h: 10 } }]);
    expect(d.libraries).toEqual({ v: { id: "L", key: "L:set" } });
    // Variante aus L, eigene Komponente der Quelldatei (die selbst eine Bibliothek sein könnte)
    expect(libraryNeeds(d, doc)).toEqual(new Map([["L", ["L:set"]], ["F", ["F:k"]]]));
    // im Ziel vorhanden: nichts nachzuladen
    expect(libraryNeeds(d, src).size).toBe(0);
  });

  it("erkennt die Figma-Zwischenablage", () => {
    expect(figmaClipboardBytes('<span data-buffer="<!--(figma)AQID(/figma)-->"></span>')).toEqual(new Uint8Array([1, 2, 3]));
    expect(figmaClipboardBytes("<p>nichts</p>")).toBeUndefined();
  });

  const fig = new URL("../../../testdata/grosse-datei.fig", import.meta.url).pathname.replace(/%20/g, " ");
  it.skipIf(!existsSync(fig))("übernimmt Inhalte aus einem fig-kiwi-Archiv (wie die Figma-Zwischenablage)", () => {
    const canvas = unzipSync(new Uint8Array(readFileSync(fig)))["canvas.fig"]!;
    const html = `<meta charset="utf-8"><span data-buffer="<!--(figma)${Buffer.from(canvas).toString("base64")}(/figma)-->"></span>`;
    const r = importFig(figmaClipboardBytes(html)!);
    const data = clipFromDocument(r.document, new Set(r.report.pages.filter((p) => p.internal).map((p) => p.id)));
    expect(data.roots.length).toBeGreaterThan(0);
    const target: MoqliDocument = { ...doc, nodes: { d: doc.nodes.d!, p: doc.nodes.p! } };
    const flat = detachMissing(data, target);
    expect(flat.nodes.some((n) => n.type === "instance")).toBe(false);
    const pasted = pasteNodes(flat, target, "p", [1, 0, 0, 1, 0, 0]);
    const ids = new Set(pasted.nodes.map((n) => n.id));
    expect(ids.size).toBe(pasted.nodes.length);
    expect(pasted.nodes.every((n) => n.parentId === "p" || ids.has(n.parentId!))).toBe(true);
  });
});
