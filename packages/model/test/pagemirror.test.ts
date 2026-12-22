import { describe, expect, it } from "vitest";
import {
  buildChildIndex, ComponentUsageIndex, moveNodesToPage, pageClosure, nodesMap, PageDocMirror, pagePackage, pathsMap, resolveTree, setNodeFields, splitToPageDocs,
  type MoqliDocument, type NodeId, type PageDocs, type PartialDocument,
} from "../src/index.ts";
import { bigSample, pageDoc, replica, sampleDoc, syncPair } from "./pagedocs-fixtures.ts";

/** Hülle einer Seite, wie sie der Server liefert: Paket ohne die Knoten der Seite selbst */
const closureOf = (doc: MoqliDocument, p: PageDocs, pageId: NodeId) => {
  const pkg = pagePackage(doc, buildChildIndex(doc), [pageId]);
  const own = nodesMap(pageDoc(p, pageId));
  return { nodes: Object.values(pkg.nodes).filter((n) => !own.has(n.id)), paths: pkg.paths };
};

const mirrorFor = (p: PageDocs, doc: MoqliDocument, pageId: NodeId, opts?: { flush?: "transaction" | "manual" }) => {
  const m = new PageDocMirror(p.head, opts);
  m.setClosure(closureOf(doc, p, pageId));
  m.addPage(pageId, pageDoc(p, pageId));
  m.flush();
  return m;
};

/** Orakel: Szene jeder obersten Ebene der Seite gleich wie aus dem Volldokument */
function expectSameScene(full: MoqliDocument, part: PartialDocument, pageId: NodeId) {
  const fc = buildChildIndex(full), pc = buildChildIndex(part);
  const tops = fc.get(pageId) ?? [];
  expect(tops.length).toBeGreaterThan(0);
  for (const t of tops) {
    const a = resolveTree(full, t.id, { children: fc, includeHidden: true });
    const b = resolveTree(part, t.id, { children: pc, includeHidden: true });
    expect(JSON.stringify(b)).toEqual(JSON.stringify(a));
  }
}

describe("Teilspiegel (PageDocMirror)", () => {
  it("Orakel: Kopf + Seite + Hülle löst jede Seite gleich auf wie das Volldokument (Beispieldatei)", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    for (const pageId of p.pages.keys()) {
      const m = mirrorFor(p, doc, pageId);
      expect(m.doc.partial?.pages).toEqual([pageId]);
      expectSameScene(doc, m.doc, pageId);
      m.destroy();
    }
  });

  it("Orakel: große synthetische Datei, jede Seite", () => {
    const { doc } = bigSample(6000, 3);
    const p = splitToPageDocs(doc);
    for (const pageId of p.pages.keys()) {
      const m = mirrorFor(p, doc, pageId);
      expectSameScene(doc, m.doc, pageId);
      // nur Seite + Hülle geladen, nicht die ganze Datei (außer auf der Bibliotheksseite)
      if (!pageId.endsWith("page")) expect(Object.keys(m.doc.nodes).length).toBeLessThan(Object.keys(doc.nodes).length / 2);
      m.destroy();
    }
  });

  it("Orakel mit Hülle aus Seiten-Docs (pageClosure, wie der Server sie liefert)", () => {
    const { doc } = bigSample(6000, 3);
    const p = splitToPageDocs(doc);
    const index = ComponentUsageIndex.fromPageDocs(p.pages);
    for (const pageId of p.pages.keys()) {
      const loaded: NodeId[] = [];
      const closure = pageClosure({ head: p.head, index, load: (id) => { loaded.push(id); return p.pages.get(id); }, pageId });
      const expected = closureOf(doc, p, pageId);
      expect(closure.nodes.map((n) => n.id).sort()).toEqual(expected.nodes.map((n) => n.id).filter((id) => !nodesMap(p.head).has(id)).sort());
      const m = new PageDocMirror(p.head);
      m.setClosure(closure);
      m.addPage(pageId, pageDoc(p, pageId));
      expectSameScene(doc, m.doc, pageId);
      m.destroy();
    }
  });

  it("aktualisiert inkrementell: nur geänderte Knoten sind neue Objekte", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const m = mirrorFor(p, doc, "screen");
    const seen: string[][] = [];
    m.subscribe((_d, changed) => seen.push([...changed]));
    const before = m.doc;
    setNodeFields(pageDoc(p, "screen"), "f", { name: "neu" });
    expect(seen).toEqual([["f"]]);
    expect(m.doc).not.toBe(before);
    expect(m.doc.nodes["f"]!.name).toBe("neu");
    expect(m.doc.nodes["btn"]).toBe(before.nodes["btn"]);
    expect(m.doc.paths).toBe(before.paths);
    expect(m.docFor("f")).toBe(pageDoc(p, "screen"));
    expect(m.docFor("screen")).toBe(p.head);
    expect(m.pageOf("f")).toBe("screen");
  });

  it("Kopf-Änderungen (Seitenname, Variablen, Name) kommen an", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const m = mirrorFor(p, doc, "screen");
    setNodeFields(p.head, "other", { name: "Andere" });
    p.head.getMap("variables").set("v1", { id: "v1", name: "x" });
    p.head.getMap("meta").set("name", "Neu");
    expect(m.doc.nodes["other"]!.name).toBe("Andere");
    expect(m.doc.variables["v1"]).toEqual({ id: "v1", name: "x" });
    expect(m.doc.name).toBe("Neu");
  });

  it("Modus „manual“: viele Transaktionen, eine Kopie", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const m = mirrorFor(p, doc, "screen", { flush: "manual" });
    const n0 = m.flushes;
    const s = pageDoc(p, "screen");
    for (let i = 0; i < 1000; i++) setNodeFields(s, i % 2 ? "f" : "f2", { name: `n${i}` });
    expect(m.flushes).toBe(n0);
    let changed: Set<string> | undefined;
    m.subscribe((_d, c) => { changed = c; });
    m.flush();
    expect(m.flushes).toBe(n0 + 1);
    expect([...changed!].sort()).toEqual(["f", "f2"]);
    expect(m.doc.nodes["f"]!.name).toBe("n999");
  });

  it("Hülle ist schreibgeschützt, wird durch Teil-Updates ersetzt und weicht geladenen Seiten", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const m = mirrorFor(p, doc, "screen");
    expect(m.isReadOnly("v1")).toBe(true);
    expect(m.isReadOnly("f")).toBe(false);
    expect(m.docFor("v1")).toBeUndefined();
    // Komponente auf der Bibliotheksseite geändert → Server schickt Hüllen-Update
    const v1 = { ...doc.nodes["v1"]!, size: { x: 99, y: 99 } };
    m.applyClosureDelta({ upsert: [v1] });
    expect(m.doc.nodes["v1"]!.size).toEqual({ x: 99, y: 99 });
    // Bibliotheksseite laden: lebendige Knoten haben Vorrang
    m.addPage("lib", pageDoc(p, "lib"));
    expect(m.isReadOnly("v1")).toBe(false);
    expect(m.doc.nodes["v1"]!.size).toEqual({ x: 10, y: 10 });
    expect(m.doc.nodes["unused"]).toBeDefined();
    expect(m.doc.partial?.pages).toEqual(["screen", "lib"]);
    // wieder entladen: Hülle greift, Unbenutztes verschwindet
    m.removePage("lib");
    expect(m.doc.nodes["v1"]!.size).toEqual({ x: 99, y: 99 });
    expect(m.doc.nodes["unused"]).toBeUndefined();
    expect(m.doc.paths["p2"]).toBeUndefined();
    expect(m.doc.paths["p1"]).toBe("M0 0L1 1");
    // Hülle komplett ersetzt
    m.setClosure({ nodes: {} });
    expect(m.doc.nodes["v1"]).toBeUndefined();
    expect(m.doc.nodes["f"]).toBeDefined();
  });

  it("blendet verschobene Knoten aus und zeigt sie auf der Zielseite", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const m = mirrorFor(p, doc, "screen");
    m.addPage("other", pageDoc(p, "other"));
    moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), ["f2"]);
    expect(m.doc.nodes["f2"]!.parentId).toBe("other");
    expect(m.pageOf("f2")).toBe("other");
    expect(m.pageOf("lbl")).toBe("other");
    expect(m.doc.paths["p4"]).toBe("M4 4");
    m.removePage("other");
    expect(m.doc.nodes["f2"]).toBeUndefined();
  });

  it("repariert Zyklen nach fremden Änderungen", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const s = pageDoc(p, "screen");
    const other = replica(s);
    const m = mirrorFor(p, doc, "screen");
    setNodeFields(s, "f", { parentId: "f2" });
    setNodeFields(other, "f2", { parentId: "f" });
    syncPair(s, other);
    expect(m.doc.nodes["f"]!.parentId).toBe("screen");
    expect(m.doc.nodes["f2"]!.parentId).toBe("f");
  });

  it("Pfade einer Seite kommen an und gehen mit ihr", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const m = mirrorFor(p, doc, "screen");
    pathsMap(pageDoc(p, "screen")).set("neu", "M1 1");
    expect(m.doc.paths["neu"]).toBe("M1 1");
    m.removePage("screen");
    expect(m.doc.paths["neu"]).toBeUndefined();
    expect(m.doc.nodes["f"]).toBeUndefined();
  });

  it("Hülle aus einem Paket: Kopf-Knoten und Seitenknoten bleiben lebendig", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const m = mirrorFor(p, doc, "screen");
    expect(m.isReadOnly("lib")).toBe(false);
    expect(m.isReadOnly("d")).toBe(false);
    expect(nodesMap(p.head).has("lib")).toBe(true);
  });
});
