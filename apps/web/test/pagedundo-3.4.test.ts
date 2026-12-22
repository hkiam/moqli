/**
 * Rückgängig je Seite (docs/19a 3.4): PagedUndo über Kopf- und Seiten-Docs hinter der PageDocBridge – gemeinsame
 * Reihenfolge, Schritte über mehrere Docs, fremde Änderungen bleiben, seitenübergreifende Vorgänge als eigener Schritt.
 */
import { describe, expect, it } from "vitest";
import { insertNodes, nodesMap, PageDocBridge, setNodeFields, splitToPageDocs, Y, type MoqliDocument, type Node } from "@moqli/model";
import { PagedUndo } from "../src/pagedundo.ts";
import { beginEditStep } from "../src/textundo.ts";

const LOCAL = "local";
const node = (id: string, type: Node["type"], parentId: string | null, position: string): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false,
});
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "U", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: { d: node("d", "document", null, "!"), a: node("a", "page", "d", "a"), b: node("b", "page", "d", "b"), fa: node("fa", "frame", "a", "a"), fb: node("fb", "frame", "b", "a") },
});

function session() {
  const p = splitToPageDocs(doc());
  const work = new Y.Doc();
  const bridge = new PageDocBridge(work, p.head, { mode: "client" });
  const undo = new PagedUndo(LOCAL, 0);
  undo.add("head", p.head, ["nodes"]);
  for (const [id, d] of p.pages) { bridge.addPage(id, d); undo.add(`page:${id}`, d, ["nodes"]); }
  const name = (id: string) => nodesMap(work).get(id)!.get("name");
  return { p, work, undo, name };
}

describe("Rückgängig je Seite", () => {
  it("nimmt Schritte auf verschiedenen Seiten in der Reihenfolge zurück und wiederholt sie", async () => {
    const { work, undo, name } = session();
    const added: number[] = [];
    undo.on("stack-item-added", (e) => { e.stackItem.meta.set("n", added.length); added.push(1); });
    setNodeFields(work, "fa", { name: "A1" }, LOCAL);
    undo.stopCapturing();
    setNodeFields(work, "fb", { name: "B1" }, LOCAL);
    undo.stopCapturing();
    setNodeFields(work, "fa", { name: "A2" }, LOCAL);
    expect(undo.undoStack.length).toBe(3);
    const popped: unknown[] = [];
    undo.on("stack-item-popped", (e) => popped.push(e.stackItem.meta.get("n")));
    undo.undo();
    expect([name("fa"), name("fb")]).toEqual(["A1", "B1"]);
    undo.undo();
    expect([name("fa"), name("fb")]).toEqual(["A1", "fb"]);
    undo.redo();
    expect(name("fb")).toBe("B1");
    expect(popped).toEqual([2, 1, 1]);
    // neuer Schritt: Wiederholen verfällt
    setNodeFields(work, "fb", { name: "B2" }, LOCAL);
    expect(undo.redoStack.length).toBe(0);
    expect(undo.redo()).toBeNull();
  });

  it("ein Schritt über Kopf und Seite (Seitenname und Inhalt in einer Transaktion)", () => {
    const { work, undo, name } = session();
    work.transact(() => { setNodeFields(work, "a", { name: "Seite A" }, LOCAL); insertNodes(work, [node("neu", "frame", "a", "b")], LOCAL); }, LOCAL);
    expect(undo.undoStack.length).toBe(1);
    undo.undo();
    expect(name("a")).toBe("a");
    expect(nodesMap(work).has("neu")).toBe(false);
  });

  it("fremde Änderungen bleiben, Textbearbeitung ist ein Schritt", () => {
    const { p, work, undo, name } = session();
    const step = beginEditStep(undo);
    setNodeFields(work, "fa", { name: "T" }, LOCAL);
    setNodeFields(work, "fa", { name: "Te" }, LOCAL);
    step.end();
    // anderer Client ändert dieselbe Seite
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(p.pages.get("a")!));
    setNodeFields(other, "fa", { opacity: 0.5 });
    Y.applyUpdate(p.pages.get("a")!, Y.encodeStateAsUpdate(other, Y.encodeStateVector(p.pages.get("a")!)), "remote");
    expect(undo.undoStack.length).toBe(1);
    undo.undo();
    expect(name("fa")).toBe("fa");
    expect(nodesMap(work).get("fa")!.get("opacity")).toBe(0.5);
  });

  it("seitenübergreifender Vorgang ist ein eigener Schritt (Server, über Vorgangsnummer)", async () => {
    const { work, undo } = session();
    const calls: string[] = [];
    setNodeFields(work, "fa", { name: "vorher" }, LOCAL);
    undo.pushOp({ opId: "op1", label: "Verschieben", run: async (id) => { calls.push(id); return { opId: `${id}-gegen` }; } });
    expect(undo.undoStack.length).toBe(2);
    undo.undo();
    await Promise.resolve(); await Promise.resolve();
    expect(calls).toEqual(["op1"]);
    undo.redo();
    await Promise.resolve();
    expect(calls).toEqual(["op1", "op1-gegen"]);
    // fehlgeschlagen (z. B. inzwischen gespeichert): Schritt verfällt, Fehler wird gemeldet
    const errors: string[] = [];
    const u2 = new PagedUndo(LOCAL, 0, (e) => errors.push(e.message));
    u2.pushOp({ opId: "x", label: "x", run: () => Promise.reject(new Error("nicht mehr möglich")) });
    u2.undo();
    await new Promise((r) => setTimeout(r, 0));
    expect(errors).toEqual(["nicht mehr möglich"]);
    expect(u2.redoStack.length).toBe(0);
  });

  it("Seite entfernt: ihre Schritte verfallen", () => {
    const { work, undo } = session();
    setNodeFields(work, "fb", { name: "B" }, LOCAL);
    undo.remove("page:b");
    expect(undo.undoStack.length).toBe(0);
  });
});
