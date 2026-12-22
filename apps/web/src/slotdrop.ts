/**
 * Slot durch Ziehen befüllen (Welle 9.5): Ebenen bzw. Komponenten aus den Assets auf den Slot-Rahmen einer Instanz
 * ziehen legt sie in den Slot. Hier steht die reine Logik: welcher Slot liegt unter dem Punkt, und wohin kommen
 * gezogene Ebenen (Eltern, Schlüssel `slotOf`, Lage relativ zum Slot-Rahmen).
 */
import { findSlotFrame, slotDefsAt, type Matrix, type MoqliDocument, type Node, type NodeId } from "@moqli/model";

/** Ausschnitt eines Treffers der Szene, den die Suche braucht */
export interface SlotHit { address: string; node: Node; world: Matrix; bounds: { x: number; y: number; w: number; h: number }; depth: number }

export interface SlotTarget {
  /** äußerste Instanz (Eltern der Slot-Inhalte) */
  instanceId: NodeId;
  /** Schlüssel für `slotOf`: ID der Eigenschaft bzw. „pfad|ID“ bei verschachtelten Instanzen */
  key: string;
  /** Name der Slot-Eigenschaft */
  name: string;
  /** Adresse, Lage und Rahmen des Slot-Rahmens auf der Seite */
  address: string;
  world: Matrix;
  bounds: SlotHit["bounds"];
}

const inside = (b: SlotHit["bounds"], x: number, y: number) => x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h;

/**
 * Innerster Slot-Rahmen unter dem Punkt (Seitenkoordinaten). Slots verschachtelter Instanzen zählen auch („pfad|slot“).
 * `exclude`: Ebenen, die gezogen werden – eine Instanz lässt sich nicht in ihren eigenen Slot legen.
 */
export function slotTargetAt(doc: MoqliDocument, hits: readonly SlotHit[], x: number, y: number, children?: Map<NodeId, Node[]>, exclude?: ReadonlySet<NodeId>): SlotTarget | undefined {
  let best: SlotHit | undefined;
  for (const h of hits) {
    const prop = h.node.propRefs?.slot;
    if (!prop || !h.address.includes(";") || !inside(h.bounds, x, y)) continue;
    if (exclude?.has(h.address.split(";")[0]!)) continue;
    if (!best || h.depth >= best.depth) best = h;
  }
  if (!best) return undefined;
  const instanceId = best.address.slice(0, best.address.indexOf(";"));
  const path = best.address.slice(instanceId.length + 1).split("/");
  const prop = best.node.propRefs!.slot!;
  // vom innersten Besitzer nach außen: Slot der Instanz, zu deren Komponente der Rahmen gehört
  for (let i = path.length - 1; i >= 0; i--) {
    const pre = path.slice(0, i).join("/");
    const def = slotDefsAt(doc, instanceId, pre, children).find((d) => d.id === prop);
    if (!def) continue;
    const key = pre ? `${pre}|${prop}` : prop;
    if (findSlotFrame(doc, instanceId, key, children)?.address !== best.address) continue;
    return { instanceId, key, name: def.name, address: best.address, world: best.world, bounds: best.bounds };
  }
  return undefined;
}

/** Gehört `id` zu `anc` (selbst oder darunter)? */
export function within(doc: MoqliDocument, id: NodeId, anc: NodeId): boolean {
  for (let n: Node | undefined = doc.nodes[id], k = 0; n && k < 500; n = n.parentId ? doc.nodes[n.parentId] : undefined, k++) if (n.id === anc) return true;
  return false;
}

/**
 * Würde eine Instanz von `componentId` im Slot sich selbst enthalten? (Komponente der Ziel-Instanz, ihr Set, oder
 * die Ziel-Instanz liegt in der Komponente)
 */
export function slotWouldRecurse(doc: MoqliDocument, target: SlotTarget, componentId: NodeId): boolean {
  const inst = doc.nodes[target.instanceId];
  const own = inst?.component?.componentId;
  if (!own) return false;
  const set = doc.nodes[own]?.parentId;
  if (componentId === own || (set && doc.nodes[set]?.type === "component-set" && doc.nodes[componentId]?.parentId === set)) return true;
  return within(doc, target.instanceId, componentId);
}

const invert = (m: Matrix): Matrix => {
  const det = m[0] * m[3] - m[1] * m[2] || 1;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
};
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

/**
 * Lage einer Ebene im Slot: aus ihrer Lage auf der Seite (`world`) relativ zum Slot-Rahmen. Slot-Inhalte sind Kinder
 * der Instanz, ihre Lage zählt aber vom Slot-Rahmen aus (siehe slots.ts).
 */
export function slotLocal(target: Pick<SlotTarget, "world">, world: Matrix): Matrix {
  return multiply(invert(target.world), world);
}
