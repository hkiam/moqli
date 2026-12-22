/**
 * Player-Wirkung der neuen Aktionsoptionen (Welle 12.3) – reine Logik: Scrollposition beim Navigieren beibehalten,
 * Versatz bei „Scrollen zu“, Video-Füllung einer Ebene.
 */
import type { MoqliDocument, Node, NodeId, PaintMedia } from "@moqli/model";
import { scrollRange } from "./prototype.ts";

interface DocView { doc: MoqliDocument; children: Map<NodeId, Node[]> }
type Offset = { x: number; y: number };

/**
 * „Scrollposition beibehalten“ (wie Figma): Der neue Bildschirm übernimmt den Scrollstand des alten – für den Bildschirm
 * selbst und für gleichnamige scrollende Rahmen direkt darin –, begrenzt auf das, was er scrollen kann.
 */
export function preservedScroll(view: DocView, scroll: Map<NodeId, Offset>, from: NodeId, to: NodeId): Map<NodeId, Offset> {
  const out = new Map<NodeId, Offset>();
  const take = (src: NodeId, dst: Node) => {
    const off = scroll.get(src);
    const dir = dst.prototype?.scroll;
    if (!off || !dir || (!off.x && !off.y)) return;
    const r = scrollRange(view, dst.id, dir);
    const next = { x: Math.min(r.x, Math.max(0, off.x)), y: Math.min(r.y, Math.max(0, off.y)) };
    if (next.x || next.y) out.set(dst.id, next);
  };
  const target = view.doc.nodes[to];
  if (!target) return out;
  take(from, target);
  const olds = new Map((view.children.get(from) ?? []).filter((n) => n.prototype?.scroll).map((n) => [n.name, n.id] as const));
  for (const c of view.children.get(to) ?? []) {
    const src = olds.get(c.name);
    if (src) take(src, c);
  }
  return out;
}

/**
 * Scrollstand für „Scrollen zu“: Ziel an der oberen linken Ecke des scrollenden Rahmens, verschoben um `offset`
 * (positiv = Ziel steht weiter innen), begrenzt auf den Scrollbereich. `dx`/`dy`: Lage des Ziels im Inhalt.
 */
export function scrollTarget(dx: number, dy: number, current: Offset, range: Offset, offset?: Offset): Offset {
  return {
    x: Math.min(range.x, Math.max(0, dx + current.x - (offset?.x ?? 0))),
    y: Math.min(range.y, Math.max(0, dy + current.y - (offset?.y ?? 0))),
  };
}

/** Erste sichtbare Video-Füllung einer Ebene (Ziel der Aktion „Video steuern“) */
export function videoMediaOf(n: Node | undefined): PaintMedia | undefined {
  for (const p of n?.fills ?? []) if (p.type === "image" && p.visible !== false && p.media?.kind === "video") return p.media;
  return undefined;
}
