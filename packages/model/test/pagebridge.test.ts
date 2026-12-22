import { describe, expect, it } from "vitest";
import {
  addPaths, deleteNodes, fromYDoc, insertNodes, joinPageDocs, moveNodesToPage, movedMap, nodesMap, PageDocBridge, pathsMap,
  setNodeFields, setTableEntries, splitToPageDocs, updateNodes, Y, type NodeId,
} from "../src/index.ts";
import { bigSample, canon, node, pageDoc, replica, sampleDoc, syncPair } from "./pagedocs-fixtures.ts";

const LOCAL = "local";

/** Arbeits-Doc über Kopf + Seiten (Server-Modus: alle Seiten angehängt) */
function fullBridge(p: ReturnType<typeof splitToPageDocs>, opts: ConstructorParameters<typeof PageDocBridge>[2] = {}) {
  const work = new Y.Doc();
  const b = new PageDocBridge(work, p.head, { mode: "server", ...opts });
  for (const [id, d] of p.pages) b.addPage(id, d);
  return { work, b };
}

describe("PageDocBridge: Arbeits-Doc ↔ Kopf/Seiten", () => {
  it("Arbeits-Doc mit allen Seiten entspricht dem Dokument", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const { work } = fullBridge(p);
    expect(canon(fromYDoc(work))).toEqual(canon(fromYDoc(new Y.Doc()) && joinPageDocs(p.head, p.pages)));
    expect(canon(fromYDoc(work))).toEqual(canon(doc));
  });

  it("leitet Felder, neue Knoten, Pfade, Löschungen und Tabellen an das zuständige Doc", () => {
    const p = splitToPageDocs(sampleDoc());
    const work = new Y.Doc();
    const b = new PageDocBridge(work, p.head);
    b.addPage("screen", pageDoc(p, "screen"));
    const screen = pageDoc(p, "screen");
    setNodeFields(work, "f", { name: "Rahmen neu" }, LOCAL);
    expect(nodesMap(screen).get("f")!.get("name")).toBe("Rahmen neu");
    // Seitenknoten und Tabellen liegen im Kopf
    setNodeFields(work, "screen", { name: "Bildschirme" }, LOCAL);
    expect(nodesMap(p.head).get("screen")!.get("name")).toBe("Bildschirme");
    setTableEntries(work, "variables", { v1: { id: "v1", name: "Farbe" } }, LOCAL);
    expect(p.head.getMap("variables").get("v1")).toEqual({ id: "v1", name: "Farbe" });
    // neuer Knoten mit neuem Pfad unter einem neuen Knoten
    work.transact(() => {
      addPaths(work, { pNeu: "M0 0L9 9" }, LOCAL);
      insertNodes(work, [node("g", "group", "f", "z"), node("gv", "vector", "g", "a", { derived: { fillGeometry: [{ pathId: "pNeu", windingRule: "nonzero" }] } })], LOCAL);
    }, LOCAL);
    expect(nodesMap(screen).has("g") && nodesMap(screen).has("gv")).toBe(true);
    expect(pathsMap(screen).get("pNeu")).toBe("M0 0L9 9");
    expect(pathsMap(p.head).has("pNeu")).toBe(false);
    // Pfad ohne Benutzer → Kopf
    addPaths(work, { pFrei: "M1 1" }, LOCAL);
    expect(pathsMap(p.head).get("pFrei")).toBe("M1 1");
    // Löschen samt Nachfahren
    deleteNodes(work, fromYDoc(work), ["g"], LOCAL);
    expect(nodesMap(screen).has("g") || nodesMap(screen).has("gv")).toBe(false);
    // keine Rückkopplung: Kopf/Seite werden je Transaktion genau einmal geschrieben
    let n = 0;
    screen.on("update", () => n++);
    setNodeFields(work, "f", { opacity: 0.5 }, LOCAL);
    expect(n).toBe(1);
  });

  it("übernimmt fremde Änderungen und Grabsteine ins Arbeits-Doc", () => {
    const p = splitToPageDocs(sampleDoc());
    const work = new Y.Doc();
    const b = new PageDocBridge(work, p.head);
    const screen = pageDoc(p, "screen"), other = pageDoc(p, "other");
    b.addPage("screen", screen);
    const origins: unknown[] = [];
    work.on("afterTransaction", (tr: Y.Transaction) => origins.push(tr.origin));
    // fremde Änderung (anderer Client) am Seiten-Doc
    const remote = replica(screen);
    setNodeFields(remote, "f", { name: "von B" }, "local");
    Y.applyUpdate(screen, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(screen)), "remote");
    expect(nodesMap(work).get("f")!.get("name")).toBe("von B");
    expect(origins.at(-1)).toBe("remote");
    // Server verschiebt f2 auf die (nicht angehängte) Seite „other“: verschwindet
    moveNodesToPage(screen, other, ["f2"]);
    expect(nodesMap(work).has("f2")).toBe(false);
    expect(nodesMap(work).has("lbl")).toBe(false);
    // Seite „other“ anhängen: dort ist er wieder da
    b.addPage("other", other);
    expect(nodesMap(work).get("f2")!.get("parentId")).toBe("other");
    expect(b.pageOf("f2")).toBe("other");
    // Seite abhängen: ihre Knoten verschwinden
    b.removePage("other");
    expect(nodesMap(work).has("o") || nodesMap(work).has("f2")).toBe(false);
  });

  it("Client: Hülle ist schreibgeschützt, Umhängen auf eine andere Seite wird zurückgenommen", () => {
    const p = splitToPageDocs(sampleDoc());
    const work = new Y.Doc();
    const rejected: [NodeId[], string][] = [];
    const b = new PageDocBridge(work, p.head, { onReject: (ids, why) => rejected.push([ids, why]) });
    b.addPage("screen", pageDoc(p, "screen"));
    b.addPage("other", pageDoc(p, "other"));
    const lib = pageDoc(p, "lib");
    b.setClosure({ nodes: [...nodesMap(lib).entries()].filter(([id]) => ["v1", "v1Icon", "set", "icon", "iconVec", "star"].includes(id)).map(([, m]) => m.toJSON() as never) });
    expect(b.isReadOnly("v1")).toBe(true);
    setNodeFields(work, "v1", { name: "verboten" }, LOCAL);
    expect(nodesMap(work).get("v1")!.get("name")).toBe("Größe=S");
    expect(nodesMap(lib).get("v1")!.get("name")).toBe("Größe=S");
    expect(rejected.at(-1)).toEqual([["v1"], "readonly"]);
    // Kind unter einem Hüllenknoten anlegen: zurückgenommen
    insertNodes(work, [node("neu", "frame", "v1", "z")], LOCAL);
    expect(nodesMap(work).has("neu")).toBe(false);
    expect(rejected.at(-1)![1]).toBe("unknown");
    // f von „screen“ nach „other“ umhängen: Server-Operation nötig
    setNodeFields(work, "f", { parentId: "o" }, LOCAL);
    expect(nodesMap(work).get("f")!.get("parentId")).toBe("screen");
    expect(nodesMap(pageDoc(p, "other")).has("f")).toBe(false);
    expect(rejected.at(-1)).toEqual([["f"], "crosspage"]);
  });

  it("Server: Umhängen auf eine andere Seite wird zum Verschieben mit Grabsteinen", () => {
    const p = splitToPageDocs(sampleDoc());
    const { work } = fullBridge(p);
    const screen = pageDoc(p, "screen"), other = pageDoc(p, "other");
    updateNodes(work, { f2: { parentId: "o", position: "z", name: "f2 verschoben" } }, "agent");
    expect(movedMap(screen).get("f2")).toMatchObject({ to: "other", root: true });
    expect(movedMap(screen).get("lbl")).toMatchObject({ to: "other", root: false });
    expect(nodesMap(other).get("f2")!.get("name")).toBe("f2 verschoben");
    expect(nodesMap(other).get("f2")!.get("parentId")).toBe("o");
    expect(nodesMap(other).has("lbl")).toBe(true);
    expect(pathsMap(other).get("p4")).toBe("M4 4");
    expect(canon(joinPageDocs(p.head, p.pages))).toEqual(canon(fromYDoc(work)));
  });

  it("Rückgängig je Seite: UndoManager am Seiten-Doc erfasst die weitergeleiteten Änderungen", () => {
    const p = splitToPageDocs(sampleDoc());
    const work = new Y.Doc();
    const b = new PageDocBridge(work, p.head);
    const screen = pageDoc(p, "screen");
    b.addPage("screen", screen);
    const undo = new Y.UndoManager([nodesMap(screen), pathsMap(screen)], { trackedOrigins: new Set([LOCAL]) });
    setNodeFields(work, "f", { name: "eins" }, LOCAL);
    undo.stopCapturing();
    insertNodes(work, [node("x", "frame", "f", "z")], LOCAL);
    expect(undo.undoStack.length).toBe(2);
    undo.undo();
    expect(nodesMap(work).has("x")).toBe(false);
    undo.undo();
    expect(nodesMap(work).get("f")!.get("name")).toBe("f");
    undo.redo();
    expect(nodesMap(work).get("f")!.get("name")).toBe("eins");
    expect(nodesMap(screen).get("f")!.get("name")).toBe("eins");
  });

  it("Gesamtsicht (Server): beliebige Änderungen am Arbeits-Doc ergeben dasselbe Dokument wie Kopf + Seiten", () => {
    const { doc } = bigSample(3000, 3);
    const p = splitToPageDocs(doc);
    const { work } = fullBridge(p);
    const ids = Object.keys(doc.nodes).filter((id) => doc.nodes[id]!.type !== "page" && doc.nodes[id]!.type !== "document");
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
    for (let i = 0; i < 300; i++) {
      const id = ids[Math.floor(rnd() * ids.length)]!;
      const cur = fromYDoc(work);
      if (!cur.nodes[id]) continue;
      const r = rnd();
      if (r < 0.6) setNodeFields(work, id, { name: `n${i}`, opacity: Math.round(rnd() * 10) / 10 }, "agent");
      else if (r < 0.8) insertNodes(work, [node(`neu${i}`, "frame", id, `z${i}`)], "agent");
      else if (r < 0.9) deleteNodes(work, cur, [id], "agent");
      else {
        // umhängen (auch auf andere Seiten)
        const target = ids[Math.floor(rnd() * ids.length)]!;
        let ok = !!cur.nodes[target];
        for (let q: string | null = target, k = 0; ok && q && k < 500; q = cur.nodes[q]?.parentId ?? null, k++) if (q === id) ok = false;
        if (ok) setNodeFields(work, id, { parentId: target, position: `y${i}` }, "agent");
      }
    }
    expect(canon(joinPageDocs(p.head, p.pages))).toEqual(canon(fromYDoc(work)));
  });

  it("zwei Clients mit Brücke auf verschiedenen und derselben Seite konvergieren über den Server", () => {
    const server = splitToPageDocs(sampleDoc());
    const client = () => {
      const head = replica(server.head);
      const pages = new Map([...server.pages].map(([id, d]) => [id, replica(d)] as const));
      const work = new Y.Doc();
      const b = new PageDocBridge(work, head);
      b.addPage("screen", pages.get("screen")!);
      b.addPage("other", pages.get("other")!);
      return { head, pages, work, b };
    };
    const a = client(), c = client();
    setNodeFields(a.work, "f", { name: "A" }, LOCAL);
    setNodeFields(c.work, "f", { name: "C", opacity: 0.3 }, LOCAL);
    insertNodes(a.work, [node("ax", "frame", "o", "z")], LOCAL);
    setNodeFields(c.work, "o", { name: "O von C" }, LOCAL);
    setNodeFields(c.work, "screen", { name: "Seite C" }, LOCAL);
    // über den Server abgleichen
    for (const x of [a, c]) { syncPair(x.head, server.head); for (const [id, d] of x.pages) syncPair(d, server.pages.get(id)!); }
    for (const x of [a, c]) { syncPair(x.head, server.head); for (const [id, d] of x.pages) syncPair(d, server.pages.get(id)!); }
    const sa = canon(fromYDoc(a.work)), sc = canon(fromYDoc(c.work));
    expect(sa).toEqual(sc);
    expect(sa.nodes.f.opacity).toBe(0.3);
    expect(sa.nodes.ax.parentId).toBe("o");
    expect(sa.nodes.o.name).toBe("O von C");
    expect(sa.nodes.screen.name).toBe("Seite C");
    expect(canon(joinPageDocs(server.head, server.pages)).nodes.f).toEqual(sa.nodes.f);
  });

  it("gelöschte Seite (Seitenknoten aus dem Kopf entfernt) wird abgehängt", () => {
    const p = splitToPageDocs(sampleDoc());
    const work = new Y.Doc();
    const b = new PageDocBridge(work, p.head);
    b.addPage("other", pageDoc(p, "other"));
    expect(nodesMap(work).has("o")).toBe(true);
    p.head.transact(() => nodesMap(p.head).delete("other"), "crosspage");
    expect(b.loadedPages).toEqual([]);
    expect(nodesMap(work).has("o") || nodesMap(work).has("other")).toBe(false);
  });
});
