/**
 * Strang F (ADR 0007 Option F): Hülle im Browser als einfache Objekte statt im Arbeits-Y.Doc. Die Brücke meldet die Hülle
 * an den Spiegel (`closureOverlay` → `DocMirror.setOverlay`), Schreiben auf einen Hüllenknoten legt ihn über
 * `setMissingNodeSource` kurz im Arbeits-Doc an, die Brücke nimmt es zurück und meldet die versuchten Felder – nach dem
 * Anhängen seiner Seite lässt sich die Änderung wie jede eigene anwenden (Rückgängig je Seite).
 */
import { describe, expect, it } from "vitest";
import {
  DocMirror, insertNodes, nodesMap, PageDocBridge, pageClosureOf, readPageNodes, setMissingNodeSource, setNodeFields,
  splitToPageDocs, updateNodes, ComponentUsageIndex, Y, type Node, type NodeId,
} from "../src/index.ts";
import { node, pageDoc, replica, sampleDoc } from "./pagedocs-fixtures.ts";

const LOCAL = "local";
const HUELLE = ["v1", "v1Icon", "set", "icon", "iconVec", "star"];

/** Browser wie LiveSession: Arbeits-Doc, Brücke mit Überlagerung, Spiegel, Quelle für fehlende Knoten */
function browser() {
  const p = splitToPageDocs(sampleDoc());
  const work = new Y.Doc();
  const rejected: { ids: NodeId[]; why: string; attempts?: Map<NodeId, Partial<Node>> }[] = [];
  let mirror: DocMirror | undefined;
  const b = new PageDocBridge(work, p.head, {
    onReject: (ids, why, attempts) => rejected.push({ ids, why, ...(attempts ? { attempts } : {}) }),
    closureOverlay: (up, rm) => mirror?.setOverlay(up, rm),
  });
  setMissingNodeSource(work, (id) => b.readOnlyNode(id));
  b.addPage("screen", pageDoc(p, "screen"));
  const lib = pageDoc(p, "lib");
  const closure = () => [...nodesMap(lib).entries()].filter(([id]) => HUELLE.includes(id)).map(([, m]) => m.toJSON() as Node);
  b.setClosure({ nodes: closure() });
  mirror = new DocMirror(work);
  mirror.setOverlay(b.closureNodes());
  return { p, work, b, mirror, lib, rejected, closure };
}

describe("Strang F: Hülle als einfache Objekte (Spiegel-Überlagerung)", () => {
  it("Hülle liegt nicht im Arbeits-Doc, der Spiegel zeigt sie trotzdem", () => {
    const { work, b, mirror } = browser();
    for (const id of HUELLE) {
      expect(nodesMap(work).has(id)).toBe(false);
      expect(mirror.doc.nodes[id]?.id).toBe(id);
      expect(b.isReadOnly(id)).toBe(true);
    }
    // eigene Knoten der geladenen Seite liegen wie bisher im Arbeits-Doc
    expect(nodesMap(work).has("btn")).toBe(true);
    expect(mirror.doc.nodes["btn"]?.component?.componentId).toBe("v1");
  });

  it("gleiche Hülle neu geladen: Knoten behalten ihr Objekt, der Spiegel meldet nichts", () => {
    const { b, mirror, closure } = browser();
    const before = mirror.doc.nodes["v1"];
    let n = 0;
    mirror.subscribe(() => n++);
    b.setClosure({ nodes: closure() });
    expect(n).toBe(0);
    expect(mirror.doc.nodes["v1"]).toBe(before);
    // geänderter Hüllenknoten (Server: yclosure) kommt als neuer Stand an, entfernte verschwinden
    const next = closure().map((x) => (x.id === "v1" ? { ...x, name: "Größe=XS" } : x)).filter((x) => x.id !== "star");
    const changed: Set<NodeId>[] = [];
    mirror.subscribe((_d, c, origin) => { changed.push(c); expect(origin).toBe("closure"); });
    b.setClosure({ nodes: next });
    expect(mirror.doc.nodes["v1"]?.name).toBe("Größe=XS");
    expect(mirror.doc.nodes["star"]).toBeUndefined();
    expect([...changed[0]!].sort()).toEqual(["star", "v1"]);
  });

  it("Schreiben auf einen Hüllenknoten: wird zurückgenommen und mit den versuchten Feldern gemeldet", () => {
    const { work, mirror, lib, rejected } = browser();
    work.transact(() => updateNodes(work, { v1: { opacity: 0.5, name: "Größe=M" } }, LOCAL), LOCAL);
    expect(nodesMap(work).has("v1")).toBe(false);
    expect(mirror.doc.nodes["v1"]?.opacity).toBe(1);
    expect(mirror.doc.nodes["v1"]?.name).toBe("Größe=S");
    expect(nodesMap(lib).get("v1")!.get("opacity")).toBe(1);
    const r = rejected.at(-1)!;
    expect(r.why).toBe("readonly");
    expect(r.ids).toEqual(["v1"]);
    expect(r.attempts?.get("v1")).toEqual({ opacity: 0.5, name: "Größe=M" });
    // ohne Änderung (gleicher Wert) gibt es keine versuchten Felder
    setNodeFields(work, "v1", { name: "Größe=S" }, LOCAL);
    expect(rejected.at(-1)!.attempts?.has("v1")).toBe(false);
    // Knoten, die es weder im Arbeits-Doc noch in der Hülle gibt: wie bisher ein Fehler
    expect(() => setNodeFields(work, "gibtsnicht", { name: "x" }, LOCAL)).toThrow(/gibt es nicht/);
  });

  it("nach dem Anhängen der Seite: Änderung geht ins Seiten-Doc, Rückgängig je Seite nimmt sie zurück", () => {
    const { work, b, mirror, lib, rejected } = browser();
    setNodeFields(work, "v1", { opacity: 0.25 }, LOCAL);
    const attempts = rejected.at(-1)!.attempts!;
    // wie LiveSession.editOnPage: Seite anhängen, Rückgängig aufnehmen, Änderung als eigenen Schritt anwenden
    b.addPage("lib", lib);
    expect(b.isReadOnly("v1")).toBe(false);
    expect(nodesMap(work).has("v1")).toBe(true);
    const undo = new Y.UndoManager(lib.getMap("nodes"), { trackedOrigins: new Set([LOCAL]) });
    work.transact(() => { for (const [id, f] of attempts) setNodeFields(work, id, f, LOCAL); }, LOCAL);
    expect(nodesMap(lib).get("v1")!.get("opacity")).toBe(0.25);
    expect(mirror.doc.nodes["v1"]?.opacity).toBe(0.25);
    undo.undo();
    expect(nodesMap(lib).get("v1")!.get("opacity")).toBe(1);
    expect(mirror.doc.nodes["v1"]?.opacity).toBe(1);
    // Seite wieder abhängen: der Spiegel fällt auf die Hülle zurück, Knoten außerhalb der Hülle verschwinden
    b.removePage("lib");
    expect(nodesMap(work).has("v1")).toBe(false);
    expect(mirror.doc.nodes["v1"]?.name).toBe("Größe=S");
    expect(mirror.doc.nodes["unused"]).toBeUndefined();
  });

  it("Kind unter einem Hüllenknoten anlegen bleibt verboten", () => {
    const { work, mirror, rejected } = browser();
    insertNodes(work, [node("neu", "frame", "v1", "z")], LOCAL);
    expect(nodesMap(work).has("neu")).toBe(false);
    expect(mirror.doc.nodes["neu"]).toBeUndefined();
    expect(rejected.at(-1)!.why).toBe("unknown");
  });

  it("fremde Änderung am Seiten-Doc einer Hüllenseite erreicht den Spiegel erst nach dem Anhängen (bis dahin über die Hülle)", () => {
    const { b, mirror, lib, closure } = browser();
    const other = replica(lib);
    setNodeFields(other, "v1", { name: "von B" }, "local");
    Y.applyUpdate(lib, Y.encodeStateAsUpdate(other, Y.encodeStateVector(lib)), "remote");
    expect(mirror.doc.nodes["v1"]?.name).toBe("Größe=S");
    // Server schickt yclosure, der Browser lädt die Hülle neu
    b.setClosure({ nodes: closure() });
    expect(mirror.doc.nodes["v1"]?.name).toBe("von B");
  });
});

describe("Strang F: Hülle mit zusätzlichen Teilbäumen (Komponente zum Einfügen)", () => {
  it("pageClosureOf nimmt eine unbenutzte Komponente einer anderen Seite samt Abhängigkeiten mit", () => {
    const p = splitToPageDocs(sampleDoc());
    const index = ComponentUsageIndex.fromPageDocs(p.pages);
    const head = { ...sampleDoc(), nodes: {} as Record<NodeId, Node> };
    for (const [id, m] of nodesMap(p.head)) head.nodes[id] = m.toJSON() as Node;
    const read = (pg: NodeId) => { const d = p.pages.get(pg); return d ? { nodes: readPageNodes(d), paths: d.getMap<string>("paths").toJSON() as Record<string, string> } : undefined; };
    const plain = pageClosureOf({ headDoc: head, index, read, pageId: "screen" });
    expect(plain.nodes.some((n) => n.id === "unused")).toBe(false);
    const more = pageClosureOf({ headDoc: head, index, read, pageId: "screen", extraRoots: ["unused"] });
    const ids = new Set(more.nodes.map((n) => n.id));
    expect(ids.has("unused") && ids.has("unusedVec")).toBe(true);
    expect(more.paths["p2"]).toBe("M0 0L2 2");
    // die eigentliche Hülle bleibt enthalten, Knoten der Seite selbst nicht
    for (const id of HUELLE) expect(ids.has(id)).toBe(true);
    expect(ids.has("btn")).toBe(false);
  });
});
