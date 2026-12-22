/**
 * Hinweis auf neue Überlappungen auf oberster Ebene (W9): Wächst oder landet ein oberster Rahmen durch eine eigene
 * Änderung auf einem Nachbarn, meldet der Editor das einmal dezent – nicht je Zieh-Bild, sondern wenn die Fläche zur
 * Ruhe gekommen ist (kurz nach der letzten Änderung, keine Maustaste gedrückt). Gemeldet werden nur Paare mit einer
 * obersten Ebene, die zur Auswahl gehört (eigene Änderung, nicht die eines anderen).
 */
import { useEffect, useRef } from "react";
import { canvasOverlaps, overlapKey, type CanvasOverlap, type MoqliDocument, type Node, type NodeId } from "@moqli/model";

/** Oberste Ebene (direkt auf der Seite) zu einer Adresse */
export function topOf(doc: MoqliDocument, address: string): NodeId | undefined {
  let n = doc.nodes[address.split(";")[0]!];
  for (let i = 0; n?.parentId && doc.nodes[n.parentId]?.type !== "page" && i < 200; i++) n = doc.nodes[n.parentId];
  return n?.parentId && doc.nodes[n.parentId]?.type === "page" ? n.id : undefined;
}

/** Neue Überlappungen gegenüber `before` (Paarschlüssel), nur an Ebenen aus `focus` */
export function freshOverlaps(before: ReadonlySet<string>, list: readonly Node[], focus: ReadonlySet<NodeId>): { keys: Set<string>; fresh: CanvasOverlap[] } {
  const all = canvasOverlaps(list);
  const keys = new Set(all.map((o) => overlapKey(o.below.id, o.above.id)));
  return { keys, fresh: all.filter((o) => !before.has(overlapKey(o.below.id, o.above.id)) && (focus.has(o.above.id) || focus.has(o.below.id))) };
}

export function overlapMessage(fresh: readonly CanvasOverlap[], focus: ReadonlySet<NodeId>): string {
  const o = fresh[0]!;
  const [mine, other] = focus.has(o.above.id) ? [o.above, o.below] : [o.below, o.above];
  const more = fresh.length > 1 ? ` (und ${fresh.length - 1} weitere)` : "";
  return `„${mine.name}“ überdeckt jetzt „${other.name}“ um ${o.w} × ${o.h} px${more} – verschieben oder in eine eigene Section legen.`;
}

export function useOverlapNotice(o: { live: { doc: MoqliDocument; children: Map<NodeId, Node[]> } | undefined; pageId: string | undefined; selection: readonly string[]; enabled: boolean; notify(text: string): void; delay?: number }) {
  const { live, pageId, enabled } = o;
  const prev = useRef<{ pageId?: string; keys: Set<string> }>({ keys: new Set() });
  const pressed = useRef(false);
  const args = useRef(o); args.current = o;
  useEffect(() => {
    const down = () => { pressed.current = true; }, up = () => { pressed.current = false; };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => { window.removeEventListener("pointerdown", down, true); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", up, true); };
  }, []);
  useEffect(() => {
    if (!enabled || !live || !pageId) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      if (pressed.current) { timer = setTimeout(check, 300); return; }
      const { doc, children } = live;
      const list = (children.get(pageId) ?? []).map((n) => doc.nodes[n.id] ?? n);
      const focus = new Set(args.current.selection.flatMap((a) => topOf(doc, a) ?? []));
      const { keys, fresh } = freshOverlaps(prev.current.keys, list, focus);
      const samePage = prev.current.pageId === pageId;
      prev.current = { pageId, keys };
      if (samePage && fresh.length) args.current.notify(overlapMessage(fresh, focus));
    };
    // Seitenwechsel: Ausgangsstand sofort merken, ohne zu melden
    if (prev.current.pageId !== pageId) { check(); return () => clearTimeout(timer); }
    timer = setTimeout(check, o.delay ?? 600);
    return () => clearTimeout(timer);
  }, [live, pageId, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
}
