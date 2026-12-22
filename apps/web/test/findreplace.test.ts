import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { applyNamePattern, findMatches, replaceOps, selectSame } from "../src/findreplace.ts";

const red = { type: "solid" as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const };
const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (characters: string) => ({ characters, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14 } }) as unknown as Node["text"];
const doc: MoqliDocument = {
  modelVersion: 0, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    d: node("d", null, "!", { type: "document" }), p: node("p", "d", "a", { type: "page" }),
    f: node("f", "p", "a", { type: "frame", name: "Karte" }),
    t1: node("t1", "f", "a", { type: "text", name: "Titel", text: text("Jetzt kaufen") }),
    t2: node("t2", "f", "b", { type: "text", name: "Hinweis", text: text("Kaufen Sie jetzt, kaufen!") }),
    r1: node("r1", "f", "c", { name: "Rechteck 1", fills: [red] }),
    r2: node("r2", "p", "b", { name: "Rechteck 2", fills: [red] }),
    r3: node("r3", "p", "c", { name: "Fläche", fills: [{ ...red, color: { r: 0, g: 0, b: 1, a: 1 } }] }),
  },
};
const kids = buildChildIndex(doc);

describe("Suchen und Ersetzen", () => {
  it("findet Texte ohne Groß-/Kleinschreibung, ganze Wörter, ersetzt wörtlich", () => {
    const hits = findMatches(doc, kids, ["p"], { query: "kaufen", target: "text" });
    expect(hits.map((h) => [h.id, h.ranges.length])).toEqual([["t1", 1], ["t2", 2]]);
    expect(findMatches(doc, kids, ["p"], { query: "kaufen", target: "text", caseSensitive: true }).map((h) => h.id)).toEqual(["t1", "t2"]);
    expect(findMatches(doc, kids, ["p"], { query: "kauf", target: "text", wholeWord: true })).toEqual([]);
    const r = replaceOps(doc, kids, ["p"], { query: "kaufen", target: "text" }, "$ bestellen");
    expect(r.count).toBe(3);
    expect(r.ops).toEqual([{ op: "update", id: "t1", props: { text: "Jetzt $ bestellen" } }, { op: "update", id: "t2", props: { text: "$ bestellen Sie jetzt, $ bestellen!" } }]);
  });

  it("Namen mit Mustern und Stapel-Umbenennen", () => {
    expect(applyNamePattern("{parent}/{nn} {name}", doc.nodes.r1!, 2, doc)).toBe("Karte/03 Rechteck 1");
    const r = replaceOps(doc, kids, ["p"], { query: "Rechteck", target: "names" }, "Box");
    expect(r.ops.map((o) => (o as { props: { name: string } }).props.name)).toEqual(["Box 1", "Box 2"]);
    const batch = replaceOps(doc, kids, [], { query: "", target: "names" }, "Element {n}", ["r1", "r3"]);
    expect(batch.ops).toEqual([{ op: "update", id: "r1", props: { name: "Element 1" } }, { op: "update", id: "r3", props: { name: "Element 2" } }]);
    // regulärer Ausdruck mit Rückverweis
    const re = replaceOps(doc, kids, ["p"], { query: "Rechteck (\\d)", target: "names", regex: true }, "R-$1");
    expect(re.ops.map((o) => (o as { props: { name: string } }).props.name)).toEqual(["R-1", "R-2"]);
  });
});

describe("Gleiche auswählen", () => {
  it("nach Füllung, Typ und Schrift", () => {
    expect(selectSame(doc, kids, "p", ["r1"], "fill")).toEqual(["r1", "r2"]);
    expect(selectSame(doc, kids, "p", ["t1"], "font")).toEqual(["t1", "t2"]);
    expect(selectSame(doc, kids, "p", ["r3"], "type")).toEqual(["r1", "r2", "r3"]);
    expect(selectSame(doc, kids, "p", ["f"], "component")).toEqual([]);
  });
});
