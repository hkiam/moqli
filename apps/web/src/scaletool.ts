/**
 * Skalieren-Werkzeug (Figma K, Welle 8.3): Griffe ziehen proportional, und alles wächst mit – Konturen, Radien,
 * Effekte, Schrift, Kinder. Rechnet immer vom Stand vor der Geste (`doc`), damit jede Mausbewegung denselben
 * Ausgangspunkt hat und das Ziehen ein einziger Rückgängig-Schritt bleibt.
 */
import type { Matrix, MoqliDocument, Node, NodeId } from "@moqli/model";
import { invert } from "./editing.ts";
import { scaleNodes } from "./layerops.ts";

export type ScaleResult = ReturnType<typeof scaleNodes>;

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Faktor aus alter und neuer Größe (die größere Achse zählt, damit dünne Linien nicht springen) */
export function scaleFactor(from: { x: number; y: number }, to: { x: number; y: number }): number {
  const f = from.x >= from.y ? (from.x > 0 ? to.x / from.x : 1) : (from.y > 0 ? to.y / from.y : 1);
  return Math.max(0.01, Math.min(100, Math.abs(f)));
}

/** Einzelne Ebene: neue Größe/Lage kommt vom Griff (proportional), der Inhalt wird mit `scaleNodes` mitskaliert */
export function scaleOne(doc: MoqliDocument, id: NodeId, next: { transform: Matrix; size: { x: number; y: number } }, children?: Map<NodeId, Node[]>): ScaleResult & { factor: number } {
  const n = doc.nodes[id];
  if (!n) return { updated: {}, texts: [], factor: 1 };
  const factor = scaleFactor(n.size, next.size);
  const res = scaleNodes(doc, [id], factor, children);
  const own = res.updated[id] ?? {};
  // Lage vom Griff; Vektoren behalten ihre (mitskalierte) Matrix, nur die Verschiebung kommt vom Griff
  const T = own.transform ?? n.transform;
  res.updated[id] = { ...own, transform: [T[0], T[1], T[2], T[3], r2(next.transform[4]), r2(next.transform[5])] };
  return { ...res, factor };
}

/**
 * Mehrfachauswahl: alle Ebenen um die feste Ecke des Auswahlrahmens skalieren. `items` tragen ihre Weltmatrix vom
 * Start, `box` ist der Rahmen vom Start, `next` der neue (gleiches Seitenverhältnis).
 */
export function scaleGroup(doc: MoqliDocument, items: { id: NodeId; world: Matrix }[], box: { x: number; y: number; w: number; h: number }, next: { x: number; y: number; w: number; h: number }, children?: Map<NodeId, Node[]>): ScaleResult & { factor: number } {
  const factor = scaleFactor({ x: box.w, y: box.h }, { x: next.w, y: next.h });
  const ids = items.map((i) => i.id).filter((id) => doc.nodes[id]);
  const res = scaleNodes(doc, ids, factor, children);
  for (const it of items) {
    const n = doc.nodes[it.id];
    if (!n) continue;
    const W = it.world;
    // Ursprung der Ebene (oben links) relativ zum Rahmen mitskalieren
    const nx = next.x + (W[4] - box.x) * factor, ny = next.y + (W[5] - box.y) * factor;
    const dx = nx - W[4], dy = ny - W[5];
    // Verschiebung in Elternkoordinaten: Elternwelt = Welt · Transform⁻¹
    const Ti = invert(n.transform);
    const P: Matrix = [W[0] * Ti[0] + W[2] * Ti[1], W[1] * Ti[0] + W[3] * Ti[1], W[0] * Ti[2] + W[2] * Ti[3], W[1] * Ti[2] + W[3] * Ti[3], 0, 0];
    const Pi = invert(P);
    const lx = Pi[0] * dx + Pi[2] * dy, ly = Pi[1] * dx + Pi[3] * dy;
    const own = res.updated[it.id] ?? {};
    const T = own.transform ?? n.transform;
    res.updated[it.id] = { ...own, transform: [T[0], T[1], T[2], T[3], r2(n.transform[4] + lx), r2(n.transform[5] + ly)] };
  }
  return { ...res, factor };
}
