/**
 * Gemeinsamer Rahmen einer Mehrfachauswahl (wie in Figma): Griffe skalieren alle gewählten Ebenen zusammen – Lage und
 * Größe anteilig zum Rahmen, Kinder folgen ihren Constraints –, Drehen dreht alle um die Mitte des Rahmens.
 */
import { constrain, multiply, type ConstraintResult, type Matrix, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { invert } from "./editing.ts";
import type { Hit } from "./scene.ts";

type Rect = { x: number; y: number; w: number; h: number };

/** Adresse des künstlichen Treffers für den gemeinsamen Rahmen */
export const SELECTION_BOX = "\u0001auswahl";

/** Künstlicher Treffer: eine ungedrehte Gruppe in Rahmengröße (Griffe, Ecken, Drehzone rechnen damit wie sonst) */
export function selectionBoxHit(box: Rect, sample: Hit): Hit {
  const node: Node = {
    ...sample.node, id: SELECTION_BOX, type: "group", name: "Auswahl", parentId: null, locked: false, vector: undefined,
    transform: [1, 0, 0, 1, box.x, box.y], size: { x: box.w, y: box.h },
  };
  return { address: SELECTION_BOX, node, parent: undefined, resolved: sample.resolved, world: node.transform, bounds: box, depth: 0, topAddress: SELECTION_BOX };
}

export interface BoxItem { id: NodeId; world: Matrix }

const same = (a: Matrix, b: Matrix) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-6);
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
/** Matrix des Elternknotens in Seitenkoordinaten: Welt = P × T */
const parentWorld = (world: Matrix, t: Matrix) => multiply(world, invert(t));

/**
 * Alle Ebenen von `box` auf `next` bringen. Die Ebenen hängen dafür in einer gedachten Gruppe in Rahmengröße
 * (Kinder einer Gruppe skalieren mit); die Lagen gehen danach zurück in den jeweiligen Elternknoten.
 */
export function resizeGroup(doc: MoqliDocument, items: BoxItem[], box: Rect, next: Rect, children: Map<NodeId, Node[]>): ConstraintResult {
  const nodes = { ...doc.nodes };
  const kids: Node[] = [];
  const parents = new Map<NodeId, Matrix>();
  for (const it of items) {
    const n = doc.nodes[it.id];
    if (!n) continue;
    parents.set(it.id, parentWorld(it.world, n.transform));
    const rel: Matrix = [it.world[0], it.world[1], it.world[2], it.world[3], it.world[4] - box.x, it.world[5] - box.y];
    const c = { ...n, parentId: SELECTION_BOX, transform: rel };
    nodes[it.id] = c;
    kids.push(c);
  }
  nodes[SELECTION_BOX] = { ...kids[0]!, id: SELECTION_BOX, type: "group", parentId: null, transform: [1, 0, 0, 1, 0, 0], size: { x: box.w, y: box.h }, autoLayout: undefined, layoutChild: undefined };
  const index = new Map(children);
  index.set(SELECTION_BOX, kids);
  const r = constrain({ ...doc, nodes }, SELECTION_BOX, { x: box.w, y: box.h }, { x: next.w, y: next.h }, index);
  for (const it of items) {
    const n = doc.nodes[it.id], P = parents.get(it.id);
    if (!n || !P) continue;
    const rel = r.updated[it.id]?.transform ?? nodes[it.id]!.transform;
    const world: Matrix = [rel[0], rel[1], rel[2], rel[3], rel[4] + next.x, rel[5] + next.y];
    const t = multiply(invert(P), world);
    const local: Matrix = [t[0], t[1], t[2], t[3], r2(t[4]), r2(t[5])];
    const { transform: _t, ...rest } = r.updated[it.id] ?? {};
    r.updated[it.id] = same(local, n.transform) ? rest : { ...rest, transform: local };
    if (!Object.keys(r.updated[it.id]!).length) delete r.updated[it.id];
  }
  return r;
}

/** Alle Ebenen um den Punkt `c` drehen (`deg` im Uhrzeigersinn auf dem Bildschirm); neue Lagen im Elternknoten */
export function rotateGroup(doc: MoqliDocument, items: BoxItem[], c: { x: number; y: number }, deg: number): Record<NodeId, Partial<Node>> {
  const a = (deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const R: Matrix = [cos, sin, -sin, cos, c.x - cos * c.x + sin * c.y, c.y - sin * c.x - cos * c.y];
  const out: Record<NodeId, Partial<Node>> = {};
  for (const it of items) {
    const n = doc.nodes[it.id];
    if (!n) continue;
    const P = parentWorld(it.world, n.transform);
    const t = multiply(invert(P), multiply(R, it.world));
    // fast gerade Winkel glätten (Rundungsrauschen aus der Matrixrechnung)
    const snap = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-9 ? Math.sign(v) : v);
    out[it.id] = { transform: [snap(t[0]), snap(t[1]), snap(t[2]), snap(t[3]), r2(t[4]), r2(t[5])] };
  }
  return out;
}
