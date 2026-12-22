/**
 * Spec-Ebenen im Editor (Welle 10.1): anlegen (Befehl „Spec einfügen“, Werkzeugleiste), .md-Dateien importieren
 * (ablegen oder öffnen), bearbeiten (Doppelklick → Markdown-Editor) und Verweise anspringen. Jede Änderung ist
 * genau ein Rückgängig-Schritt.
 */
import { useCallback, useMemo, useState } from "react";
import { between, insertNodes, isMarkdownFile, setNodeFields, specTitle, SPEC_SIZE, newSpecNode, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import type { ViewStore } from "./CanvasView.tsx";
import { lastPosition, newId } from "./editing.ts";
import type { LiveSession } from "./livesync.ts";
import { LOCAL } from "./livesync.ts";
import type { PageScene } from "./scene.ts";
import { liveSpecs, pickMarkdownFile, readMarkdownFile, SpecEditorDialog, SpecOverlay } from "./SpecLayer.tsx";
import { notify } from "./ui.tsx";
import { specNameAfter } from "./spec-edit.ts";


/** Freie Stelle rechts neben den sichtbaren obersten Ebenen (100 Abstand, oben bündig); leere Seite: keine */
export function freeSpot(kids: Node[]): { x: number; y: number } | undefined {
  const list = kids.filter((k) => k.visible);
  if (!list.length) return undefined;
  let right = -Infinity, top = Infinity;
  for (const k of list) { right = Math.max(right, k.transform[4] + k.size.x); top = Math.min(top, k.transform[5]); }
  return { x: Math.round(right + 100), y: Math.round(top) };
}

export function useSpecs(o: {
  session: LiveSession | undefined; live: { doc: MoqliDocument; children: Map<NodeId, Node[]> } | undefined; pageId: string | undefined; scene: PageScene | undefined;
  viewStore: ViewStore; editing: boolean; select(id: string | undefined): void; jump(id: NodeId): void;
  /** neue Ebene ins Bild holen, sobald die Szene sie kennt */
  reveal(id: NodeId): void;
}) {
  const { session, live, pageId, scene, viewStore, editing, select, jump, reveal } = o;
  const [editId, setEditId] = useState<string>();
  const specs = useMemo(() => (scene ? liveSpecs(scene.hits) : []), [scene]);

  /** Mitte des sichtbaren Ausschnitts in Seitenkoordinaten */
  const viewCenter = useCallback(() => {
    const v = viewStore.get();
    const wrap = document.querySelector(".canvas-wrap");
    return { x: v.x + (wrap?.clientWidth ?? 800) / v.zoom / 2, y: v.y + (wrap?.clientHeight ?? 600) / v.zoom / 2 };
  }, [viewStore]);

  /** Specs auf der Seite anlegen (immer direkt auf der Seite – Specs gehören nicht in Rahmen); ein Rückgängig-Schritt */
  const create = useCallback((items: { name?: string; markdown?: string }[], at?: { x: number; y: number }, open = false) => {
    if (!session || !live || !pageId || !items.length) return;
    // ohne Zielpunkt rechts neben den Inhalt der Seite (oben bündig, wie Frame-Vorlagen), sonst Mitte des Ausschnitts
    const spot = at ? undefined : freeSpot(live.children.get(pageId) ?? []);
    const c = at ?? (spot ? { x: spot.x + SPEC_SIZE.x / 2, y: spot.y + SPEC_SIZE.y / 2 } : viewCenter());
    let pos = lastPosition(session.mirror.doc, pageId, live.children);
    const nodes: Node[] = items.map((it, i) => {
      const n = newSpecNode({ id: newId(), parentId: pageId, position: pos, x: c.x - SPEC_SIZE.x / 2 + i * 40, y: c.y - SPEC_SIZE.y / 2 + i * 40, ...(it.markdown !== undefined ? { markdown: it.markdown } : {}) });
      if (it.name && !specTitle(it.markdown ?? "")) n.name = it.name;
      pos = between(pos, null);
      return n;
    });
    session.undo.stopCapturing();
    insertNodes(session.ydoc, nodes, LOCAL);
    session.undo.stopCapturing();
    select(nodes[nodes.length - 1]!.id);
    if (!at) reveal(nodes[nodes.length - 1]!.id);
    if (open && nodes.length === 1) setEditId(nodes[0]!.id);
  }, [session, live, pageId, viewCenter, select, reveal]);

  /** Markdown-Dateien als Specs einfügen; gibt die übrigen Dateien zurück */
  const importFiles = useCallback(async (files: File[], at?: { x: number; y: number }): Promise<File[]> => {
    const md = files.filter(isMarkdownFile);
    if (!md.length) return files;
    const items: { name: string; markdown: string }[] = [];
    for (const f of md) {
      try { items.push(await readMarkdownFile(f)); } catch (e) { notify((e as Error).message, "error"); }
    }
    if (items.length) { create(items, at); notify(items.length === 1 ? `Spec „${items[0]!.name}“ importiert` : `${items.length} Specs importiert`); }
    return files.filter((f) => !isMarkdownFile(f));
  }, [create]);

  const pickAndImport = useCallback(async () => {
    const f = await pickMarkdownFile();
    if (f) await importFiles([f]);
  }, [importFiles]);

  /** Markdown einer Spec setzen (ein Rückgängig-Schritt); der Name folgt der ersten Überschrift */
  const save = useCallback((id: string, markdown: string) => {
    const n = session?.mirror.doc.nodes[id];
    if (!session || !n || n.type !== "spec") return;
    session.undo.stopCapturing();
    setNodeFields(session.ydoc, id, { spec: { markdown }, name: specNameAfter(n, markdown) }, LOCAL);
    session.undo.stopCapturing();
  }, [session]);

  /** Doppelklick bzw. „Bearbeiten“: Editor öffnen, wenn die Ebene eine Spec ist */
  const open = useCallback((id: string): boolean => {
    const n = session?.mirror.doc.nodes[id];
    if (!editing || !n || n.type !== "spec") return false;
    if (n.locked) { notify("Die Spec ist gesperrt.", "info"); return true; }
    setEditId(id);
    return true;
  }, [session, editing]);

  const nameOf = useCallback((id: NodeId) => (live?.doc ?? session?.mirror.doc)?.nodes[id]?.name, [live, session]);
  const jumpChecked = useCallback((id: NodeId) => { if (nameOf(id) === undefined) notify("Die verlinkte Ebene gibt es nicht mehr.", "info"); else jump(id); }, [jump, nameOf]);

  const editNode = editId ? live?.doc.nodes[editId] : undefined;
  const overlay = <SpecOverlay store={viewStore} specs={specs} onJump={jumpChecked} nameOf={nameOf} hidden={undefined} />;
  const dialog = editNode && live && editNode.type === "spec"
    ? <SpecEditorDialog key={editNode.id} doc={live.doc} children={live.children} node={editNode} onSave={(md) => save(editNode.id, md)} onClose={() => setEditId(undefined)} onJump={jumpChecked} />
    : null;
  return { overlay, dialog, create, importFiles, pickAndImport, save, open, jump: jumpChecked };
}
