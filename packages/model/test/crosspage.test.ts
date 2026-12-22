import { describe, expect, it } from "vitest";
import {
  applyCrossPageOp, captureDocUpdates, collectNodeChanges, CROSS_PAGE_ORIGIN, deletePage, duplicatePage, forwardMovedChanges,
  insertNodes, joinPageDocs, moveComponentToPage, movedMap, moveNodesToPage, nodesMap, pathsMap, purgeMoved, readPageNodes,
  setNodeFields, splitToPageDocs, Y, type CrossPageOp, type NodeId, type PageDocs,
} from "../src/index.ts";
import { canon, joined, node, pageDoc, replica, sampleDoc } from "./pagedocs-fixtures.ts";

/** Server mit Kopf und Seiten-Docs; Clients schicken Updates, der Server leitet späte Änderungen weiter */
function server(p: PageDocs) {
  const docOf = (id: NodeId) => p.pages.get(id);
  return {
    docOf,
    /** Client-Stand einer Seite an den Server */
    push(pageId: NodeId, client: Y.Doc) {
      const s = docOf(pageId)!;
      const u = Y.encodeStateAsUpdate(client, Y.encodeStateVector(s));
      const ch = collectNodeChanges(s, () => Y.applyUpdate(s, u, "remote"));
      forwardMovedChanges(s, ch, docOf);
    },
    /** Server-Stand an den Client */
    pull(pageId: NodeId, client: Y.Doc) {
      const s = docOf(pageId)!;
      Y.applyUpdate(client, Y.encodeStateAsUpdate(s, Y.encodeStateVector(client)), "remote");
    },
  };
}

describe("Seitenübergreifend verschieben", () => {
  it("verschiebt einen Teilbaum samt Pfaden und blendet ihn in der Quelle aus", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const r = moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), ["f2"]);
    expect(r.moved.sort()).toEqual(["f2", "lbl"]);
    const d = joined(p);
    expect(d.nodes["f2"]!.parentId).toBe("other");
    expect(d.nodes["f2"]!.position > d.nodes["o"]!.position).toBe(true);
    expect(d.nodes["lbl"]!.parentId).toBe("f2");
    expect(pathsMap(pageDoc(p, "other")).get("p4")).toBe("M4 4");
    expect(readPageNodes(pageDoc(p, "screen"))["f2"]).toBeUndefined();
    expect(movedMap(pageDoc(p, "screen")).get("f2")).toMatchObject({ to: "other", root: true });
    // alles andere unverändert
    const { f2: _a, lbl: _b, ...rest } = d.nodes;
    const { f2: _c, lbl: _d, ...orig } = doc.nodes;
    expect(rest).toEqual(orig);
  });

  it("Umkehrung stellt den alten Stand wieder her (eigener Rückgängig-Eintrag)", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const r = moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), [{ id: "f2", parentId: "o" }]);
    expect(joined(p).nodes["f2"]!.parentId).toBe("o");
    const redo = applyCrossPageOp(r.inverse, { head: p.head, docOf: (id) => p.pages.get(id) });
    expect(canon(joined(p))).toEqual(canon(doc));
    applyCrossPageOp(redo, { head: p.head, docOf: (id) => p.pages.get(id) });
    expect(joined(p).nodes["f2"]!.parentId).toBe("o");
  });

  it("prüft Quelle und Ziel", () => {
    const p = splitToPageDocs(sampleDoc());
    expect(() => moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), ["gibtsnicht"])).toThrow();
    expect(() => moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), [{ id: "f", parentId: "f2" }])).toThrow();
    expect(() => moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "screen"), ["f"])).toThrow();
  });

  it("Komponente verschieben: Variante zieht ihr Set mit, Instanzen anderer Seiten lösen weiter auf", () => {
    const p = splitToPageDocs(sampleDoc());
    const r = moveComponentToPage(pageDoc(p, "lib"), pageDoc(p, "other"), "v1");
    expect(r.components.sort()).toEqual(["set", "v1", "v2"]);
    const d = joined(p);
    expect(d.nodes["set"]!.parentId).toBe("other");
    expect(d.nodes["btn"]!.component!.componentId).toBe("v1");
    expect(() => moveComponentToPage(pageDoc(p, "screen"), pageDoc(p, "other"), "f")).toThrow();
  });

  it("Updates beider Docs lassen sich atomar erfassen", () => {
    const p = splitToPageDocs(sampleDoc());
    const s = pageDoc(p, "screen"), o = pageDoc(p, "other");
    const cs = replica(s), co = replica(o);
    const { updates } = captureDocUpdates([s, o], () => moveNodesToPage(s, o, ["f2"]));
    expect(updates.size).toBe(2);
    Y.applyUpdate(cs, updates.get(s)!); Y.applyUpdate(co, updates.get(o)!);
    expect(joinPageDocs(p.head, [["screen", cs], ["other", co]])).toEqual(joinPageDocs(p.head, [["screen", s], ["other", o]]));
  });
});

describe("Verschieben bei gleichzeitigen Änderungen", () => {
  it("späte Feldänderung an der Quelle wird ans Ziel weitergeleitet, Lage der Wurzel bleibt", () => {
    const p = splitToPageDocs(sampleDoc());
    const srv = server(p);
    const client = replica(pageDoc(p, "screen"));
    // Server verschiebt, während der Client (noch ohne diesen Stand) f2 und lbl bearbeitet
    moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), ["f2"]);
    setNodeFields(client, "f2", { name: "spät", opacity: 0.4, position: "zz" });
    setNodeFields(client, "lbl", { name: "Beschriftung" });
    srv.push("screen", client);
    const d = joined(p);
    expect(d.nodes["f2"]).toMatchObject({ name: "spät", opacity: 0.4, parentId: "other" });
    expect(d.nodes["f2"]!.position).not.toBe("zz");
    expect(d.nodes["lbl"]!.name).toBe("Beschriftung");
    // Client bekommt den Server-Stand: f2 ist bei ihm ausgeblendet
    srv.pull("screen", client);
    expect(readPageNodes(client)["f2"]).toBeUndefined();
  });

  it("neues Kind unter einem verschobenen Knoten zieht mit", () => {
    const p = splitToPageDocs(sampleDoc());
    const srv = server(p);
    const client = replica(pageDoc(p, "screen"));
    moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), ["f2"]);
    insertNodes(client, [node("neu", "rectangle", "f2", "b"), node("neuKind", "rectangle", "neu", "a")]);
    // umgehängt unter den verschobenen Knoten
    setNodeFields(client, "f", { parentId: "f2", position: "c" });
    srv.push("screen", client);
    const d = joined(p);
    expect(d.nodes["neu"]!.parentId).toBe("f2");
    expect(d.nodes["neuKind"]!.parentId).toBe("neu");
    expect(d.nodes["f"]!.parentId).toBe("f2");
    // f samt Kind btn ist mitgezogen; nirgends doppelt: in der Quelle ausgeblendet
    expect(d.nodes["btn"]!.parentId).toBe("f");
    expect(readPageNodes(pageDoc(p, "other"))["btn"]).toBeDefined();
    expect(Object.keys(readPageNodes(pageDoc(p, "screen")))).toEqual([]);
  });

  it("Löschen eines verschobenen Knotens gewinnt", () => {
    const p = splitToPageDocs(sampleDoc());
    const srv = server(p);
    const client = replica(pageDoc(p, "screen"));
    moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), ["f2"]);
    nodesMap(client).delete("lbl");
    nodesMap(client).delete("f2");
    srv.push("screen", client);
    const d = joined(p);
    expect(d.nodes["f2"]).toBeUndefined();
    expect(d.nodes["lbl"]).toBeUndefined();
  });

  it("Umhängen innerer Knoten: übernommen, wenn der neue Elternknoten im Ziel liegt", () => {
    const p = splitToPageDocs(sampleDoc());
    const srv = server(p);
    const s = pageDoc(p, "screen");
    insertNodes(s, [node("g", "frame", "f2", "b")]);
    const client = replica(s);
    moveNodesToPage(s, pageDoc(p, "other"), ["f2"]);
    setNodeFields(client, "lbl", { parentId: "g", position: "a" }); // g zieht mit → übernommen
    setNodeFields(client, "g", { parentId: "f", position: "z" }); // f bleibt in der Quelle → nicht übernommen
    srv.push("screen", client);
    const d = joined(p);
    expect(d.nodes["lbl"]!.parentId).toBe("g");
    expect(d.nodes["g"]!.parentId).toBe("f2");
  });

  it("Ergebnis hängt nicht davon ab, ob die Änderung vor oder nach dem Verschieben ankommt", () => {
    const run = (editFirst: boolean) => {
      const p = splitToPageDocs(sampleDoc());
      const srv = server(p);
      const client = replica(pageDoc(p, "screen"));
      setNodeFields(client, "lbl", { name: "x", opacity: 0.2 });
      if (editFirst) srv.push("screen", client);
      moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), ["f2"], { op: "op1" });
      if (!editFirst) srv.push("screen", client);
      return joined(p);
    };
    expect(canon(run(false))).toEqual(canon(run(true)));
  });

  it("Clients beider Seiten konvergieren mit dem Server", () => {
    const p = splitToPageDocs(sampleDoc());
    const srv = server(p);
    const a = replica(pageDoc(p, "screen")), b = replica(pageDoc(p, "other")), a2 = replica(pageDoc(p, "screen"));
    moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), ["f2"]);
    setNodeFields(a, "f2", { name: "von A" });
    setNodeFields(a2, "f", { name: "von A2" });
    setNodeFields(b, "o", { name: "von B" });
    srv.push("screen", a); srv.push("screen", a2); srv.push("other", b);
    for (const c of [a, a2]) srv.pull("screen", c);
    srv.pull("other", b);
    expect(joinPageDocs(p.head, [["screen", a], ["other", b]])).toEqual(joinPageDocs(p.head, [["screen", pageDoc(p, "screen")], ["other", pageDoc(p, "other")]]));
    expect(nodesMap(a).toJSON()).toEqual(nodesMap(a2).toJSON());
    expect(readPageNodes(b)["f2"]!.name).toBe("von A");
  });

  it("Grabsteine räumen: danach gehen späte Änderungen verloren (wie bei gleichzeitigem Löschen)", () => {
    const p = splitToPageDocs(sampleDoc());
    const srv = server(p);
    const client = replica(pageDoc(p, "screen"));
    moveNodesToPage(pageDoc(p, "screen"), pageDoc(p, "other"), ["f2"], { op: "op1" });
    expect(purgeMoved(pageDoc(p, "screen"), ["andere"])).toBe(0);
    expect(purgeMoved(pageDoc(p, "screen"), ["op1"])).toBe(2);
    setNodeFields(client, "f2", { name: "zu spät" });
    srv.push("screen", client);
    expect(joined(p).nodes["f2"]!.name).toBe("f2");
    expect(nodesMap(pageDoc(p, "screen")).has("f2")).toBe(false);
  });
});

describe("Seiten duplizieren und löschen", () => {
  it("dupliziert eine Seite mit neuen IDs hinter die Vorlage; Prototyp-Ziele zeigen auf die Kopien", () => {
    const p = splitToPageDocs(sampleDoc());
    const r = duplicatePage(p.head, pageDoc(p, "screen"), { newPageId: "screen2", newId: (id) => `${id}~2` });
    p.pages.set("screen2", r.page);
    const d = joined(p);
    expect(d.nodes["screen2"]).toMatchObject({ type: "page", parentId: "d", name: "screen (Kopie)" });
    expect(d.nodes["screen2"]!.position > "b" && d.nodes["screen2"]!.position < "c").toBe(true);
    expect(d.nodes["f~2"]!.parentId).toBe("screen2");
    expect(d.nodes["btn~2"]!.component!.componentId).toBe("v1");
    expect((d.nodes["f2~2"]!.prototype as unknown as { interactions: { actions: { target: string }[] }[] }).interactions[0]!.actions[0]!.target).toBe("f~2");
    expect(pathsMap(r.page).toJSON()).toEqual({ p4: "M4 4" });
    // Umkehrung: Kopie wieder löschen
    let dropped: string | undefined;
    applyCrossPageOp(r.inverse, { head: p.head, docOf: (id) => p.pages.get(id), drop: (id) => { dropped = id; } });
    expect(dropped).toBe("screen2");
    expect(nodesMap(p.head).has("screen2")).toBe(false);
  });

  it("löscht eine Seite und stellt sie über die Umkehrung wieder her", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    const { inverse } = deletePage(p.head, pageDoc(p, "other"));
    p.pages.delete("other");
    expect(joined(p).nodes["other"]).toBeUndefined();
    const ctx = { head: p.head, docOf: (id: NodeId) => p.pages.get(id), adopt: (id: NodeId, d: Y.Doc) => { p.pages.set(id, d); } };
    applyCrossPageOp(inverse, ctx);
    expect(canon(joined(p))).toEqual(canon(doc));
  });

  it("die letzte Seite bleibt", () => {
    const doc = sampleDoc();
    for (const id of ["lib", "other", "f", "btn", "f2", "lbl", "o", "oVec", "icon", "iconVec", "star", "unused", "unusedVec", "set", "v1", "v1Icon", "v2"]) delete doc.nodes[id];
    const p = splitToPageDocs(doc);
    expect(() => deletePage(p.head, pageDoc(p, "screen"))).toThrow(/letzte Seite/);
  });
});

describe("Rückgängig je Seite", () => {
  it("UndoManager je Seiten-Doc und für den Kopf sind unabhängig; seitenübergreifende Ops haben einen eigenen Eintrag", () => {
    const p = splitToPageDocs(sampleDoc());
    const s = pageDoc(p, "screen"), o = pageDoc(p, "other");
    const um = (d: Y.Doc) => new Y.UndoManager([d.getMap("nodes")], { trackedOrigins: new Set(["local"]), captureTimeout: 0 });
    const us = um(s), uo = um(o), uh = new Y.UndoManager([p.head.getMap("nodes"), p.head.getMap("variables")], { trackedOrigins: new Set(["local"]), captureTimeout: 0 });
    setNodeFields(s, "f", { name: "S1" }, "local");
    setNodeFields(o, "o", { name: "O1" }, "local");
    setNodeFields(p.head, "screen", { name: "Seite neu" }, "local");
    // Server-Operation: nicht in den lokalen Stapeln
    const history: CrossPageOp[] = [];
    history.push(moveNodesToPage(s, o, ["f2"]).inverse);
    expect(us.undoStack.length).toBe(1);
    expect(uo.undoStack.length).toBe(1);
    // Rückgängig auf „screen“ betrifft nur „screen“
    us.undo();
    let d = joined(p);
    expect(d.nodes["f"]!.name).toBe("f");
    expect(d.nodes["o"]!.name).toBe("O1");
    expect(d.nodes["screen"]!.name).toBe("Seite neu");
    expect(d.nodes["f2"]!.parentId).toBe("other");
    uh.undo();
    expect(joined(p).nodes["screen"]!.name).toBe("screen");
    // eigener Eintrag der Server-Operation
    applyCrossPageOp(history.pop()!, { head: p.head, docOf: (id) => p.pages.get(id), origin: CROSS_PAGE_ORIGIN });
    d = joined(p);
    expect(d.nodes["f2"]!.parentId).toBe("screen");
    expect(d.nodes["lbl"]!.parentId).toBe("f2");
    expect(d.nodes["o"]!.name).toBe("O1");
    uo.undo();
    expect(joined(p).nodes["o"]!.name).toBe("o");
    // Wiederholen auf screen
    us.redo();
    expect(joined(p).nodes["f"]!.name).toBe("S1");
  });
});
