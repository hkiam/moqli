import { describe, expect, it } from "vitest";
import { applyDocument, diffDocuments, fromYDoc, mergeDocuments, toYDoc, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = { type: "solid" as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const };
const blue = { ...red, color: { r: 0, g: 0, b: 1, a: 1 } };

const base = (): MoqliDocument => ({
  modelVersion: 2, name: "", rootId: "0", paths: {}, assets: {}, variableCollections: {},
  variables: { v: { id: "v", name: "Abstand", collectionId: "c", type: "number", valuesByMode: { m: 8 } } },
  nodes: {
    "0": node("0", "document", null), p: node("p", "page", "0"),
    f: node("f", "frame", "p", { name: "Start" }),
    a: node("a", "rectangle", "f"), b: node("b", "rectangle", "f"), c: node("c", "rectangle", "f"),
  },
});
const clone = (d: MoqliDocument) => JSON.parse(JSON.stringify(d)) as MoqliDocument;

describe("Branching", () => {
  it("vergleicht je Knoten und Eigenschaft", () => {
    const o = base(), x = clone(o);
    x.nodes.a!.fills = [red];
    x.nodes.a!.derived = { fillGeometry: [] };
    delete x.nodes.b;
    x.nodes.n = node("n", "text", "f");
    x.variables.v!.valuesByMode = { m: 12 };
    const d = diffDocuments(o, x);
    expect(d.counts).toEqual({ added: 1, removed: 1, changed: 1, tables: 1 });
    expect(d.nodes.find((n) => n.id === "a")).toMatchObject({ change: "changed", fields: ["fills"], frame: { id: "f", name: "Start" }, page: { id: "p" } });
    expect(d.tables[0]).toMatchObject({ table: "variables", id: "v", name: "Abstand", change: "changed" });
  });

  it("übernimmt Änderungen beider Seiten und meldet Konflikte", () => {
    const o = base(), main = clone(o), br = clone(o);
    main.nodes.a!.name = "Hauptname";           // nur Hauptdatei
    br.nodes.a!.fills = [red];                    // nur Branch, anderes Feld → beides
    br.nodes.a!.derived = { fillGeometry: [{ pathId: "x", windingRule: "nonzero" }] };
    main.nodes.b!.fills = [blue]; br.nodes.b!.fills = [red];           // Konflikt
    delete br.nodes.c; main.nodes.c!.opacity = 0.5;                    // gelöscht ↔ geändert
    br.nodes.n = node("n", "text", "f");                               // neu im Branch
    main.variables.v!.valuesByMode = { m: 4 }; br.variables.v!.valuesByMode = { m: 12 }; // Tabellenkonflikt

    const r = mergeDocuments(o, main, br);
    expect(r.conflicts.map((c) => c.key).sort()).toEqual(["node:b:fills", "node:c", "table:variables:v"]);
    expect(r.unresolved).toHaveLength(3);
    expect(r.doc.nodes.a).toMatchObject({ name: "Hauptname", fills: [red], derived: { fillGeometry: [{ pathId: "x" }] } });
    expect(r.doc.nodes.b!.fills).toEqual([blue]);
    expect(r.doc.nodes.c!.opacity).toBe(0.5);
    expect(r.doc.nodes.n).toBeDefined();
    expect(r.taken).toMatchObject({ added: 1, changed: 1 });

    const r2 = mergeDocuments(o, main, br, { "node:b:fills": "branch", "node:c": "branch", "table:variables:v": "branch" });
    expect(r2.unresolved).toEqual([]);
    expect(r2.doc.nodes.b!.fills).toEqual([red]);
    expect(r2.doc.nodes.c).toBeUndefined();
    expect(r2.doc.variables.v!.valuesByMode).toEqual({ m: 12 });
  });

  it("verwirft Ebenen, deren Eltern auf der anderen Seite gelöscht wurde", () => {
    const o = base(), main = clone(o), br = clone(o);
    delete main.nodes.f; delete main.nodes.a; delete main.nodes.b; delete main.nodes.c;
    br.nodes.n = node("n", "text", "f");
    const r = mergeDocuments(o, main, br);
    expect(r.dropped).toEqual(["n"]);
    expect(r.doc.nodes.f).toBeUndefined();
  });

  it("schreibt das Ergebnis als Änderungen ins Live-Dokument", () => {
    const o = base(), br = clone(o);
    br.nodes.a!.fills = [red]; delete br.nodes.b; br.nodes.n = node("n", "text", "f");
    br.variables.w = { id: "w", name: "Neu", collectionId: "c", type: "number", valuesByMode: { m: 1 } };
    const yd = toYDoc(o);
    const res = applyDocument(yd, o, mergeDocuments(o, o, br).doc);
    const after = fromYDoc(yd);
    expect(res).toEqual({ nodes: 3, tables: 1 });
    expect(after.nodes.a!.fills).toEqual([red]);
    expect(after.nodes.b).toBeUndefined();
    expect(after.nodes.n).toBeDefined();
    expect(after.variables.w).toBeDefined();
    expect(diffDocuments(after, br).nodes).toEqual([]);
  });
});
