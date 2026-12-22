/**
 * Section-Werkzeug (⇧S, Welle 8.3): eine aufgezogene Section nimmt wie in Figma die Ebenen auf, die vollständig in
 * ihr liegen und denselben Elternknoten haben (Seite oder umgebende Section).
 */
import { betweenN, childrenOf, multiply, type Matrix, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { invert } from "./editing.ts";

export interface Bounds { x: number; y: number; w: number; h: number }

const inside = (b: Bounds, r: Bounds) => b.x >= r.x - 1e-6 && b.y >= r.y - 1e-6 && b.x + b.w <= r.x + r.w + 1e-6 && b.y + b.h <= r.y + r.h + 1e-6;

/**
 * Änderungen, die Geschwister der neuen Section (gleicher Elternknoten) in die Section verschieben, wenn sie ganz
 * in `rect` liegen. `worldOf` liefert Weltmatrix und Seitenrahmen einer Ebene; `parentWorld` ist die Welt des Elternknotens.
 */
export function adoptIntoSection(doc: MoqliDocument, section: Node, parentWorld: Matrix, rect: Bounds, worldOf: (id: NodeId) => { world: Matrix; bounds: Bounds } | undefined, children?: Map<NodeId, Node[]>): Record<NodeId, Partial<Node>> {
  if (!section.parentId) return {};
  const inv = invert(multiply(parentWorld, section.transform));
  const sibs = childrenOf(doc, section.parentId, children).filter((n) => n.id !== section.id && !n.locked && n.visible !== false);
  const picked = sibs.flatMap((n) => { const w = worldOf(n.id); return w && inside(w.bounds, rect) ? [{ n, w }] : []; });
  if (!picked.length) return {};
  const keys = betweenN(null, null, picked.length);
  const out: Record<NodeId, Partial<Node>> = {};
  picked.forEach(({ n, w }, i) => {
    const t = multiply(inv, w.world);
    out[n.id] = { parentId: section.id, position: keys[i]!, transform: t.map((v) => Math.round(v * 1e6) / 1e6) as Matrix };
  });
  return out;
}
