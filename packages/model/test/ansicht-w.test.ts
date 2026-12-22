/**
 * Strang W: Angesehene Seiten im Browser als einfache Objekte (Spiegel-Überlagerung) statt als Seiten-Y.Doc. Schreibt der
 * Editor auf eine solche Seite, bevor ihr Seiten-Doc da ist, hält die Brücke die Änderung im Arbeits-Doc zurück und leitet
 * sie beim Anhängen als eine Transaktion weiter (ein Rückgängig-Schritt); der Spiegel behält beim Anhängen die Objekte
 * unveränderter Knoten (keine Neuaufzeichnung der ganzen Seite).
 */
import { describe, expect, it } from "vitest";
import {
  deleteNodes, DocMirror, insertNodes, nodesMap, PageDocBridge, readPageNodes, sameJsonValue, setMissingNodeSource,
  splitToPageDocs, updateNodes, Y, type Node, type NodeId,
} from "../src/index.ts";
import { node, pageDoc, replica, sampleDoc } from "./pagedocs-fixtures.ts";

const LOCAL = "local";
const HUELLE = ["v1", "v1Icon", "set", "icon", "iconVec", "star"];

/** Browser wie LiveSession mit Strang W: Seite „screen“ nur angesehen, Hülle als Überlagerung */
function browser() {
  const p = splitToPageDocs(sampleDoc());
  const work = new Y.Doc();
  const deferred: NodeId[] = [];
  const rejected: { ids: NodeId[]; why: string }[] = [];
  let mirror: DocMirror | undefined;
  const b = new PageDocBridge(work, p.head, {
    onReject: (ids, why) => rejected.push({ ids, why }),
    closureOverlay: (up, rm) => mirror?.setOverlay(up, rm),
    onDeferred: (pg) => deferred.push(pg),
  });
  setMissingNodeSource(work, (id) => b.readOnlyNode(id));
  const lib = pageDoc(p, "lib");
  b.setClosure({ nodes: [...nodesMap(lib).entries()].filter(([id]) => HUELLE.includes(id)).map(([, m]) => m.toJSON() as Node) });
  // Ansicht der Seite: Knoten wie vom Server (/live/view), als einfache Objekte
  const server = pageDoc(p, "screen");
  b.setView("screen", Object.values(JSON.parse(JSON.stringify(readPageNodes(server))) as Record<string, Node>), { p4: "M4 4" });
  mirror = new DocMirror(work);
  mirror.setOverlay(b.overlayNodes());
  /** Seite anhängen wie LiveSession: Seiten-Doc vom Server holen, Rückgängig je Seite, dann an die Brücke */
  const attach = () => {
    const doc = replica(server);
    const undo = new Y.UndoManager(doc.getMap("nodes"), { trackedOrigins: new Set([LOCAL]) });
    b.addPage("screen", doc);
    return { doc, undo };
  };
  return { p, work, b, mirror, server, deferred, rejected, attach };
}

describe("Strang W: angesehene Seite als einfache Objekte", () => {
  it("Seite liegt nicht im Arbeits-Doc, der Spiegel zeigt sie; ihre Ebenen sind bearbeitbar (nicht Hülle)", () => {
    const { work, b, mirror } = browser();
    for (const id of ["f", "btn", "f2", "lbl"]) {
      expect(nodesMap(work).has(id)).toBe(false);
      expect(mirror.doc.nodes[id]?.id).toBe(id);
      expect(b.isReadOnly(id)).toBe(false);
      expect(b.pageOf(id)).toBe("screen");
    }
    // Hülle bleibt schreibgeschützt; Pfade der Ansicht liegen im Arbeits-Doc
    expect(b.isReadOnly("v1")).toBe(true);
    expect(mirror.doc.paths["p4"]).toBe("M4 4");
    expect(b.viewedPages).toEqual(["screen"]);
  });

  it("Anhängen ohne Änderung: der Spiegel meldet keine Knoten und tauscht die Objekte still gegen die aus dem Y.Doc", () => {
    const { work, b, mirror, attach } = browser();
    const before = { f: mirror.doc.nodes["f"], btn: mirror.doc.nodes["btn"] };
    const changed: Set<NodeId>[] = [];
    mirror.subscribe((_d, c) => changed.push(c));
    const swaps: Map<Node, Node>[] = [];
    mirror.onSwap((m) => swaps.push(m));
    attach();
    expect(nodesMap(work).has("f")).toBe(true);
    expect(swaps.length).toBe(1);
    expect(swaps[0]!.get(before.f!)).toBe(mirror.doc.nodes["f"]);
    expect(mirror.doc.nodes["f"]).toEqual(before.f);
    expect(mirror.doc.nodes["btn"]).toEqual(before.btn);
    // Listen teilt der Knoten jetzt mit dem Y.Doc (die Kopie aus der Ansicht wird frei)
    expect(mirror.doc.nodes["f"]).not.toBe(before.f);
    expect(mirror.doc.nodes["f"]!.fills).toBe(nodesMap(work).get("f")!.get("fills"));
    expect(changed.every((c) => c.size === 0)).toBe(true);
    expect(b.viewedPages).toEqual([]);
    expect(b.pageOf("f")).toBe("screen");
  });

  it("Feld ändern vor dem Anhängen: sichtbar, zurückgehalten, danach ein Rückgängig-Schritt im Seiten-Doc", () => {
    const { work, b, mirror, server, deferred, attach } = browser();
    work.transact(() => updateNodes(work, { f: { opacity: 0.5 } }, LOCAL), LOCAL);
    expect(deferred).toEqual(["screen"]);
    expect(b.hasDeferred("screen")).toBe(true);
    expect(mirror.doc.nodes["f"]?.opacity).toBe(0.5);
    // weiterer Schritt derselben Geste
    work.transact(() => updateNodes(work, { f: { opacity: 0.4 } }, LOCAL), LOCAL);
    expect(nodesMap(server).get("f")!.get("opacity")).toBe(1);
    const { doc, undo } = attach();
    expect(b.hasDeferred()).toBe(false);
    expect(nodesMap(doc).get("f")!.get("opacity")).toBe(0.4);
    expect(mirror.doc.nodes["f"]?.opacity).toBe(0.4);
    expect(undo.undoStack.length).toBe(1);
    undo.undo();
    expect(nodesMap(doc).get("f")!.get("opacity")).toBe(1);
    expect(mirror.doc.nodes["f"]?.opacity).toBe(1);
  });

  it("fremde Änderung eines anderen Felds zwischen Ansicht und Anhängen bleibt erhalten", () => {
    const { work, mirror, server, attach } = browser();
    nodesMap(server).get("f")!.set("name", "Von anderen");
    work.transact(() => updateNodes(work, { f: { opacity: 0.5 } }, LOCAL), LOCAL);
    const { doc } = attach();
    expect(nodesMap(doc).get("f")!.get("opacity")).toBe(0.5);
    expect(nodesMap(doc).get("f")!.get("name")).toBe("Von anderen");
    expect(mirror.doc.nodes["f"]?.name).toBe("Von anderen");
    expect(mirror.doc.nodes["f"]?.opacity).toBe(0.5);
  });

  it("neue Ebenen (im Frame und direkt auf der Seite) vor dem Anhängen landen danach im Seiten-Doc", () => {
    const { work, mirror, deferred, rejected, attach } = browser();
    work.transact(() => insertNodes(work, [node("neu", "rectangle", "f", "z"), node("oben", "frame", "screen", "z")], LOCAL), LOCAL);
    work.transact(() => insertNodes(work, [node("kind", "rectangle", "oben", "a")], LOCAL), LOCAL);
    expect(rejected).toEqual([]);
    expect(deferred.length).toBeGreaterThan(0);
    expect(mirror.doc.nodes["neu"]?.parentId).toBe("f");
    expect(mirror.doc.nodes["kind"]?.parentId).toBe("oben");
    const { doc, undo } = attach();
    for (const id of ["neu", "oben", "kind"]) expect(nodesMap(doc).has(id)).toBe(true);
    undo.undo();
    for (const id of ["neu", "oben", "kind"]) expect(nodesMap(doc).has(id)).toBe(false);
    expect(mirror.doc.nodes["neu"]).toBeUndefined();
  });

  it("Ebene löschen vor dem Anhängen: verschwindet sofort und danach aus dem Seiten-Doc", () => {
    const { work, mirror, attach } = browser();
    deleteNodes(work, mirror.doc, ["f2"], LOCAL);
    expect(mirror.doc.nodes["f2"]).toBeUndefined();
    expect(mirror.doc.nodes["lbl"]).toBeUndefined();
    const { doc, undo } = attach();
    expect(nodesMap(doc).has("f2")).toBe(false);
    expect(nodesMap(doc).has("lbl")).toBe(false);
    expect(mirror.doc.nodes["f2"]).toBeUndefined();
    undo.undo();
    expect(nodesMap(doc).has("f2")).toBe(true);
    expect(mirror.doc.nodes["lbl"]?.parentId).toBe("f2");
  });

  it("Ansicht freigeben: Knoten verschwinden aus dem Spiegel; mit zurückgehaltener Änderung bleibt sie", () => {
    const { work, b, mirror } = browser();
    work.transact(() => updateNodes(work, { f: { opacity: 0.5 } }, LOCAL), LOCAL);
    b.setView("screen", undefined);
    expect(b.viewedPages).toEqual(["screen"]);
    const { b: b2, mirror: m2 } = browser();
    b2.setView("screen", undefined);
    expect(m2.doc.nodes["f"]).toBeUndefined();
    expect(m2.doc.nodes["v1"]?.id).toBe("v1");
    expect(mirror.doc.nodes["f"]?.opacity).toBe(0.5);
  });

  it("neue Ansicht mit geändertem Knoten: nur dieser bekommt ein neues Objekt", () => {
    const { b, mirror, server } = browser();
    const f2 = mirror.doc.nodes["f2"];
    nodesMap(server).get("f")!.set("name", "Neu");
    const changed: Set<NodeId>[] = [];
    mirror.subscribe((_d, c) => changed.push(c));
    b.setView("screen", Object.values(JSON.parse(JSON.stringify(readPageNodes(server))) as Record<string, Node>));
    expect(mirror.doc.nodes["f"]?.name).toBe("Neu");
    expect(mirror.doc.nodes["f2"]).toBe(f2);
    expect([...changed[0]!]).toEqual(["f"]);
  });

  it("sameJsonValue: fehlende und undefinierte Felder gleich, Reihenfolge egal", () => {
    expect(sameJsonValue({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1, d: undefined })).toBe(true);
    expect(sameJsonValue({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameJsonValue([1, 2], [1])).toBe(false);
    expect(sameJsonValue({ a: [] }, { a: {} })).toBe(false);
  });
});
