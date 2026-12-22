/**
 * Text auf Pfad im Viewer (Welle 17.4): Ziel für das Textwerkzeug, Anlegen auf einer Form, Startpunkt-Griff des
 * gewählten Texts und „Text vom Pfad lösen“. Eigene Datei, damit der Viewer nur die Anschlüsse trägt.
 */
import { useCallback, useMemo, useRef } from "react";
import { between, childrenOf, insertNodes, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { DEFAULT_TEXT_STYLE } from "@moqli/text";
import { newId } from "./editing.ts";
import { LOCAL, type LiveSession } from "./livesync.ts";
import type { PageScene } from "./scene.ts";
import type { TextChange } from "./textedit.ts";
import { textPathTarget, type TextPathTarget } from "./textpath-tool.ts";
import { beginEditStep, type EditStep } from "./textundo.ts";

const BLACK = { type: "solid" as const, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const };

/** Neuer, leerer Text auf dem Pfad einer Form: gleiche Lage wie die Form, direkt darüber im selben Elternknoten */
export function textOnPathNode(target: TextPathTarget, position: string, style = DEFAULT_TEXT_STYLE): Node {
  const s = target.node;
  return {
    id: newId(), type: "text", name: "", parentId: s.parentId, position,
    visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [...s.transform], size: { x: Math.max(1, s.size.x), y: Math.max(1, s.size.y) },
    fills: [BLACK], effects: [], clipsContent: false, isMask: false,
    text: { characters: "", autoResize: "width-and-height", style, path: target.textPath },
  };
}

export function useTextOnPath(opts: {
  session: LiveSession | undefined;
  /** aktueller Stand des Dokuments (für den Griff) */
  doc: MoqliDocument | undefined;
  scene: PageScene | undefined;
  children: Map<NodeId, Node[]> | undefined;
  selected: string | undefined;
  multi: boolean;
  /** Bearbeiten erlaubt und keine Textbearbeitung läuft */
  active: boolean;
  applyText(id: string, change: TextChange): Promise<void>;
  /** neuen Text auswählen und bearbeiten */
  created(id: string): void;
}) {
  const { session, doc: viewDoc, scene, children, selected, multi, active, applyText, created } = opts;

  const textPathAt = useCallback((x: number, y: number, zoom: number) => (scene && session ? textPathTarget(scene.hits, x, y, zoom, session.mirror.doc.paths) : undefined), [scene, session]);

  const onTextOnPath = useCallback((target: TextPathTarget) => {
    if (!session || !target.node.parentId) return;
    const doc = session.mirror.doc;
    const sibs = childrenOf(doc, target.node.parentId, children);
    const i = sibs.findIndex((n) => n.id === target.node.id);
    const node = textOnPathNode(target, between(target.node.position, sibs[i + 1]?.position ?? null));
    session.undo.stopCapturing();
    insertNodes(session.ydoc, [node], LOCAL);
    created(node.id);
  }, [session, children, created]);

  const textPathEdit = useMemo(() => {
    if (!active || !selected || multi || selected.includes(";") || !viewDoc) return undefined;
    const n = viewDoc.nodes[selected], h = scene?.byAddress.get(selected);
    return n?.type === "text" && n.text?.path && h && !n.locked ? { world: h.world, textPath: n.text.path } : undefined;
  }, [active, selected, multi, viewDoc, scene]);

  const step = useRef<EditStep | undefined>(undefined);
  const onTextPathOffset = useCallback((offset: number, phase: "start" | "move" | "end") => {
    if (!session || !selected) return;
    if (phase === "start") { step.current?.end(); step.current = beginEditStep(session.undo); return; }
    const p = applyText(selected, { textPath: { offset } });
    if (phase === "end") void p.finally(() => { step.current?.end(); step.current = undefined; });
  }, [session, selected, applyText]);

  return { textPathAt, onTextOnPath, textPathEdit, onTextPathOffset };
}
