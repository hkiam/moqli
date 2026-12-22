import { describe, expect, it } from "vitest";
import { addPaths, DocMirror, migrateYDoc, MODEL_VERSION, findCycles, fromYDoc, setNodeFields, toYDoc, Y, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

const doc: MoqliDocument = {
  modelVersion: 0, name: "T", rootId: "doc", paths: { p1: "M0 0" }, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    doc: node("doc", null, "!", { type: "document" }),
    page: node("page", "doc", "a", { type: "page" }),
    x: node("x", "page", "a"),
    y: node("y", "page", "b"),
  },
};

/** Zwei Replikate, die alle Updates gegenseitig sofort austauschen können */
function pair() {
  const a = toYDoc(doc);
  const b = new Y.Doc();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const sync = () => {
    const ua = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)), ub = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
    Y.applyUpdate(a, ub, "remote"); Y.applyUpdate(b, ua, "remote");
  };
  return { a, b, sync };
}

describe("Live-Dokument (Yjs)", () => {
  it("bildet das Dokument verlustfrei ab", () => {
    expect(fromYDoc(toYDoc(doc))).toEqual(doc);
  });

  it("spiegelt Änderungen als neues Dokumentobjekt mit geänderten Knoten", () => {
    const yd = toYDoc(doc);
    const m = new DocMirror(yd);
    const seen: string[][] = [];
    m.subscribe((_d, changed) => seen.push([...changed]));
    const before = m.doc;
    setNodeFields(yd, "x", { name: "neu", transform: [1, 0, 0, 1, 5, 5] });
    expect(seen).toEqual([["x"]]);
    expect(m.doc).not.toBe(before);
    expect(m.doc.nodes.x!.name).toBe("neu");
    expect(m.doc.nodes.y).toBe(before.nodes.y);
  });

  it("hebt Live-Dokumente alter Modellversion an (Zeilenhöhe)", () => {
    const style = { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, lineHeight: { value: 100, unit: "percent" as const }, letterSpacing: { value: 0, unit: "percent" as const } };
    const old: MoqliDocument = { ...doc, modelVersion: 0, nodes: { ...doc.nodes, x: { ...doc.nodes.x!, type: "text", text: { characters: "a", autoResize: "none", style } } } };
    const yd = toYDoc(old);
    expect(migrateYDoc(yd)).toBe(true);
    const d = fromYDoc(yd);
    expect(d.modelVersion).toBe(MODEL_VERSION);
    expect(d.nodes.x!.text!.style.lineHeight).toEqual({ unit: "auto", value: 0 });
    expect(d.nodes.y).toEqual(old.nodes.y);
    expect(migrateYDoc(yd)).toBe(false);
  });

  it("führt Pfade schrittweise nach und überschreibt vorhandene nicht", () => {
    const yd = toYDoc({ ...doc, paths: { a: "M0 0" } });
    const m = new DocMirror(yd);
    let calls = 0;
    m.subscribe(() => calls++);
    const nodesBefore = m.doc.nodes;
    addPaths(yd, { a: "M1 1", b: "M2 2" });
    expect(m.doc.paths).toEqual({ a: "M0 0", b: "M2 2" });
    expect(m.doc.nodes).toBe(nodesBefore);
    addPaths(yd, { a: "x", b: "y" });
    expect(calls).toBe(1);
  });

  it("konvergiert bei gleichzeitigen Änderungen verschiedener Felder", () => {
    const { a, b, sync } = pair();
    setNodeFields(a, "x", { name: "von A" });
    setNodeFields(b, "x", { opacity: 0.5 });
    sync();
    expect(fromYDoc(a)).toEqual(fromYDoc(b));
    expect(fromYDoc(a).nodes.x).toMatchObject({ name: "von A", opacity: 0.5 });
  });

  it("repariert Zyklen nach Verschieben über Kreuz gleich auf allen Replikaten", () => {
    const { a, b, sync } = pair();
    const ma = new DocMirror(a), mb = new DocMirror(b);
    setNodeFields(a, "x", { parentId: "y" });
    setNodeFields(b, "y", { parentId: "x" });
    sync(); sync();
    expect(findCycles(a)).toEqual([]);
    expect(fromYDoc(a)).toEqual(fromYDoc(b));
    expect(ma.doc.nodes.x!.parentId).toBe("page"); // kleinste ID des Zyklus wandert auf die Seite
    expect(mb.doc.nodes.y!.parentId).toBe("x");
  });
});
