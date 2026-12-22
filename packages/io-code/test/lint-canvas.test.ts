import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { resolveTree } from "@moqli/model";
import { lintDocument, lintFixPatch, lintTree } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number, w: number, h: number): Partial<Node> => ({ transform: [1, 0, 0, 1, x, y], size: { x: w, y: h } });
const make = (list: Node[]): MoqliDocument => ({
  modelVersion: 0, name: "T", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: Object.fromEntries([node("0:0", "document", null), node("p", "page", "0:0", { name: "Seite" }), ...list].map((n) => [n.id, n])),
});
// Beispiel-Client: Hilfsrahmen ist über die Screen-Reihe gewachsen und überdeckt Screen 01
const doc = make([
  node("a1", "frame", "p", { name: "Screen 01", ...at(0, 0, 390, 800) }),
  node("a2", "frame", "p", { name: "Screen 02", ...at(490, 0, 390, 800) }),
  node("b1", "frame", "p", { name: "Content-swap-Quellen", ...at(200, 600, 300, 600) }),
  node("c1", "spec", "p", { name: "Notiz", ...at(0, 0, 200, 200) }),
  node("s1", "section", "p", { name: "Bausteine", ...at(0, 2000, 1000, 800) }),
  node("s2", "frame", "p", { name: "Lose im Abschnitt", ...at(100, 2100, 200, 200) }),
  node("h1", "instance", "p", { name: "Alte Karte", ...at(3000, 0, 100, 100), visible: false, component: { componentId: "k1", overrides: [] } }),
  node("k1", "component", "p", { name: "Karte", ...at(3000, 300, 100, 100), visible: false }),
  node("k2", "instance", "a1", { name: "Karte", component: { componentId: "k1", overrides: [] } }),
]);
const all = () => lintDocument(doc, (id) => resolveTree(doc, id, { includeHidden: true }), [{ id: "p", name: "Seite" }]);

describe("Linter: Fläche (frame-overlap, hidden-layer auf oberster Ebene)", () => {
  it("meldet jede Überlappung einmal mit Partner und Maß; Specs und Inhalt einer Section zählen nicht", () => {
    const o = all().filter((i) => i.rule === "frame-overlap");
    expect(o.map((i) => [i.address, i.severity])).toEqual([["b1", "warning"], ["b1", "warning"]]);
    expect(o[0]!.message).toMatch(/Überlappt „Screen 01“ auf oberster Ebene um 190 × 200 px/);
    expect(o[1]!.message).toMatch(/„Screen 02“ .* um 10 × 200 px/);
  });

  it("einzeln geprüfter Rahmen nennt auch Partner, die ihn überdecken", () => {
    const r = lintTree(doc, resolveTree(doc, "a1", { includeHidden: true })!).filter((i) => i.rule === "frame-overlap");
    expect(r.map((i) => i.message)).toEqual([expect.stringMatching(/„Content-swap-Quellen“/)]);
  });

  it("Korrektur: rechts daneben auf freien Platz bzw. unter alles", () => {
    const i = all().find((x) => x.rule === "frame-overlap")!;
    expect(i.fixes!.map((f) => f.kind === "move" && [f.x, f.y])).toEqual([[980, 600], [200, 2900]]);
    const p = lintFixPatch(doc, "b1", i.fixes![0]!, () => "n")!;
    expect(p.update["b1"]!.transform).toEqual([1, 0, 0, 1, 980, 600]);
  });

  it("abschaltbar und per Name ausnehmbar", () => {
    const off = lintDocument(doc, (id) => resolveTree(doc, id, { includeHidden: true }), [{ id: "p", name: "Seite" }], { rules: { "frame-overlap": "off" } });
    expect(off.some((i) => i.rule === "frame-overlap")).toBe(false);
    const ign = lintDocument(doc, (id) => resolveTree(doc, id, { includeHidden: true }), [{ id: "p", name: "Seite" }], { ignore: ["Content-swap-Quellen"] });
    expect(ign.some((i) => i.rule === "frame-overlap")).toBe(false);
  });

  it("ausgeblendete oberste Ebenen jeder Art: Warnung, löschen statt ausblenden; benutzte Komponente ohne Löschvorschlag", () => {
    const h = all().filter((i) => i.rule === "hidden-layer");
    expect(h.map((i) => [i.address, i.severity])).toEqual([["h1", "warning"], ["k1", "warning"]]);
    expect(h[0]!.message).toMatch(/löschen statt ausblenden/);
    expect(h[0]!.fixes).toEqual([{ kind: "delete", label: "Löschen" }]);
    expect(h[1]!.message).toMatch(/2 Instanzen/);
    expect(h[1]!.fixes).toBeUndefined();
    const info = lintDocument(doc, (id) => resolveTree(doc, id, { includeHidden: true }), [{ id: "p", name: "Seite" }], { rules: { "hidden-layer": "info" } });
    expect(info.filter((i) => i.rule === "hidden-layer").every((i) => i.severity === "info")).toBe(true);
  });
});
