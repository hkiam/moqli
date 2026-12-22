/**
 * Strang AD: Eine angesehene Seite (Strang W) in Portionen anhängen (`PageDocBridge.addPageSliced`). Bisher übernahm
 * `addPage` alle Knoten in einer Transaktion (21k Ebenen ≈ 0,5 s am Stück, erstes Umbenennen in T381). Geprüft wird:
 * gleiches Ergebnis wie am Stück, Zwischenstände zeigen den vollen Inhalt, die auslösende Änderung steht vor der ersten
 * Pause im Seiten-Doc, Schreiben und fremde Änderungen während der Portionen, Abhängen bricht ab.
 */
import { describe, expect, it } from "vitest";
import {
  DocMirror, nodesMap, PageDocBridge, readPageNodes, setMissingNodeSource, splitToPageDocs, updateNodes, Y, type Node, type NodeId,
} from "../src/index.ts";
import { pageDoc, replica, sampleDoc } from "./pagedocs-fixtures.ts";

const LOCAL = "local";

function browser() {
  const p = splitToPageDocs(sampleDoc());
  const work = new Y.Doc();
  const deferred: NodeId[] = [];
  let mirror: DocMirror | undefined;
  const b = new PageDocBridge(work, p.head, {
    closureOverlay: (up, rm) => mirror?.setOverlay(up, rm),
    onDeferred: (pg) => deferred.push(pg),
  });
  setMissingNodeSource(work, (id) => b.readOnlyNode(id));
  const server = pageDoc(p, "screen");
  b.setView("screen", Object.values(JSON.parse(JSON.stringify(readPageNodes(server))) as Record<string, Node>));
  mirror = new DocMirror(work);
  mirror.setOverlay(b.overlayNodes());
  const ids = [...nodesMap(server).keys()];
  /** in Portionen anhängen; `onPause` läuft bei jeder Pause (ein Knoten je Portion: Zeit läuft je Aufruf weiter) */
  const attach = async (onPause?: (n: number, doc: Y.Doc) => void, onForwarded?: () => void) => {
    const doc = replica(server);
    const undo = new Y.UndoManager(doc.getMap("nodes"), { trackedOrigins: new Set([LOCAL]) });
    let clock = 0, pauses = 0;
    await b.addPageSliced("screen", doc, {
      budgetMs: 0, now: () => clock++,
      pause: async () => { pauses++; onPause?.(pauses, doc); },
      ...(onForwarded ? { onForwarded } : {}),
    });
    return { doc, undo, pauses };
  };
  return { work, b, mirror, server, deferred, ids, attach };
}

describe("Strang AD: angesehene Seite in Portionen anhängen", () => {
  it("Ergebnis wie am Stück: alle Knoten lebendig, keine gemeldeten Änderungen, Ansicht aufgelöst", async () => {
    const { work, b, mirror, ids, attach } = browser();
    const changed: Set<NodeId>[] = [];
    mirror.subscribe((_d, c) => changed.push(c));
    const { pauses } = await attach();
    expect(pauses).toBeGreaterThan(1);
    for (const id of ids) expect(nodesMap(work).has(id)).toBe(true);
    expect(changed.every((c) => c.size === 0)).toBe(true);
    expect(b.viewedPages).toEqual([]);
    expect(b.loadedPages).toEqual(["screen"]);
    expect(b.pageOf("f")).toBe("screen");
  });

  it("Zwischenstände zeigen die ganze Seite mit gleichem Inhalt", async () => {
    const { mirror, ids, attach } = browser();
    const before = Object.fromEntries(ids.map((id) => [id, JSON.parse(JSON.stringify(mirror.doc.nodes[id]))]));
    let checked = 0;
    await attach(() => {
      for (const id of ids) expect(JSON.parse(JSON.stringify(mirror.doc.nodes[id]))).toEqual(before[id]);
      checked++;
    });
    expect(checked).toBeGreaterThan(0);
  });

  it("zurückgehaltene Änderung steht vor der ersten Pause im Seiten-Doc (ein Rückgängig-Schritt), Meldung zum Senden", async () => {
    const { work, b, mirror, attach } = browser();
    work.transact(() => updateNodes(work, { f: { opacity: 0.5 } }, LOCAL), LOCAL);
    expect(b.hasDeferred("screen")).toBe(true);
    let atFirstPause: unknown, forwardedAt = -1, pausesSeen = 0;
    const { doc, undo } = await attach((n, d) => { pausesSeen = n; if (n === 1) atFirstPause = nodesMap(d).get("f")!.get("opacity"); }, () => { forwardedAt = pausesSeen; });
    expect(forwardedAt).toBe(0);
    expect(atFirstPause).toBe(0.5);
    expect(nodesMap(doc).get("f")!.get("opacity")).toBe(0.5);
    expect(b.hasDeferred()).toBe(false);
    expect(undo.undoStack.length).toBe(1);
    undo.undo();
    expect(mirror.doc.nodes["f"]?.opacity).toBe(1);
  });

  it("Schreiben auf einen noch nicht übernommenen Knoten: zurückgehalten, am Ende nur das geänderte Feld weitergeleitet", async () => {
    const { work, b, mirror, ids, attach } = browser();
    const last = ids[ids.length - 1]!;
    let wrote = false;
    const { doc } = await attach((n, d) => {
      if (n !== 1) return;
      expect(nodesMap(work).has(last)).toBe(false);
      // eigene Änderung über den Editor, danach eine fremde eines anderen Felds im Seiten-Doc
      work.transact(() => updateNodes(work, { [last]: { opacity: 0.3 } }, LOCAL), LOCAL);
      expect(b.hasDeferred("screen")).toBe(true);
      d.transact(() => nodesMap(d).get(last)!.set("name", "Von anderen"), "remote");
      // die zurückgehaltene Änderung bleibt sichtbar (die fremde überschreibt sie nicht)
      expect(mirror.doc.nodes[last]?.opacity).toBe(0.3);
      expect(nodesMap(d).get(last)!.get("opacity") ?? 1).toBe(1);
      wrote = true;
    });
    expect(wrote).toBe(true);
    expect(nodesMap(doc).get(last)!.get("opacity")).toBe(0.3);
    expect(nodesMap(doc).get(last)!.get("name")).toBe("Von anderen");
    expect(mirror.doc.nodes[last]?.opacity).toBe(0.3);
    expect(mirror.doc.nodes[last]?.name).toBe("Von anderen");
    expect(b.hasDeferred()).toBe(false);
  });

  it("fremde Änderung an einem noch nicht übernommenen Knoten erscheint sofort (danach gilt Schreiben direkt)", async () => {
    const { mirror, ids, attach } = browser();
    const last = ids[ids.length - 1]!;
    await attach((n, d) => {
      if (n !== 1) return;
      d.transact(() => nodesMap(d).get(last)!.set("name", "Sofort"), "remote");
      expect(mirror.doc.nodes[last]?.name).toBe("Sofort");
    });
    expect(mirror.doc.nodes[last]?.name).toBe("Sofort");
  });

  it("Abhängen während der Portionen beendet das Anhängen", async () => {
    const { work, b, ids, attach } = browser();
    const { pauses } = await attach((n) => { if (n === 1) b.removePage("screen"); });
    expect(pauses).toBe(1);
    expect(b.loadedPages).toEqual([]);
    expect(ids.filter((id) => nodesMap(work).has(id))).toEqual([]);
  });
});
