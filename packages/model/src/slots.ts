/**
 * Slots: Ein Rahmen in einer Komponente wird über eine Eigenschaft vom Typ „slot“ (`propRefs.slot`) zum freien
 * Bereich. Jede Instanz kann ihn mit eigenen Ebenen füllen, ohne abgelöst zu werden. Der Inhalt sind echte
 * Knoten unter der Instanz (`slotOf` = ID der Eigenschaft); die Auflösung legt sie anstelle des Standardinhalts
 * in den Slot-Rahmen. Positionen sind relativ zum Slot-Rahmen; Auto Layout des Slots legt sie mit `layoutSlot`.
 */
import type { ComponentPropDef, MoqliDocument, Node, NodeId } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { componentPropDefs, findByAddress, resolveTree, type ResolvedNode } from "./resolve.ts";
import { reflow } from "./layout.ts";
import { between } from "./order.ts";

/** Slot-Eigenschaften der Komponente einer Instanz */
export function slotDefs(doc: MoqliDocument, instanceId: NodeId): ComponentPropDef[] {
  const inst = doc.nodes[instanceId];
  const cid = inst?.component?.componentId;
  return cid ? componentPropDefs(doc, cid).filter((d) => d.type === "slot") : [];
}

/** Eigener Inhalt eines Slots der Instanz (in Reihenfolge) */
export function slotContent(doc: MoqliDocument, instanceId: NodeId, propId: string, children?: Map<NodeId, Node[]>): Node[] {
  const list = children?.get(instanceId) ?? Object.values(doc.nodes).filter((n) => n.parentId === instanceId).sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  return list.filter((n) => n.slotOf === propId);
}

/**
 * Slot einer verschachtelten Instanz: `slotOf` = „pfad|slot“ (Pfad der inneren Instanz wie in Adressen „instanz;pfad“).
 * Ohne „|“ ist es ein Slot der Instanz selbst.
 */
export function parseSlotKey(slotOf: string): { path: string; propId: string } {
  const i = slotOf.lastIndexOf("|");
  return i < 0 ? { path: "", propId: slotOf } : { path: slotOf.slice(0, i), propId: slotOf.slice(i + 1) };
}

/** Slot-Eigenschaften der Instanz bzw. der inneren Instanz unter `path` */
export function slotDefsAt(doc: MoqliDocument, instanceId: NodeId, path: string, children?: Map<NodeId, Node[]>): ComponentPropDef[] {
  if (!path) return slotDefs(doc, instanceId);
  const inner = findByAddress(doc, `${instanceId};${path}`, children);
  const cid = inner?.node.type === "instance" ? inner.node.component?.componentId : undefined;
  return cid ? componentPropDefs(doc, cid).filter((d) => d.type === "slot") : [];
}

/** Aufgelöster Slot-Rahmen der Instanz (der erste mit dieser Eigenschaft, nicht in verschachtelten Instanzen); `propId` auch als „pfad|slot“ */
export function findSlotFrame(doc: MoqliDocument, instanceId: NodeId, propId: string, children?: Map<NodeId, Node[]>): ResolvedNode | undefined {
  const key = parseSlotKey(propId);
  propId = key.propId;
  const tree = key.path ? findByAddress(doc, `${instanceId};${key.path}`, children, 64) : resolveTree(doc, instanceId, { includeHidden: true, ...(children ? { children } : {}) });
  const queue = [...(tree?.children ?? [])];
  while (queue.length) {
    const r = queue.shift()!;
    if (!r.address.includes(";")) continue; // Slot-Inhalt, nicht Teil der Komponente
    if (r.node.propRefs?.slot === propId) return r;
    if (r.node.type !== "instance") queue.push(...r.children);
  }
  return undefined;
}

const TMP = "\u0000slot";

/**
 * Inhalt eines Slots legen: mit Auto Layout (oder Grid) des Slot-Rahmens wie in einem normalen Rahmen, sonst
 * bleiben die Positionen. Der Slot-Rahmen behält seine Größe.
 */
export function layoutSlot(doc: MoqliDocument, instanceId: NodeId, propId: string, children?: Map<NodeId, Node[]>): Record<NodeId, Partial<Node>> {
  const index = children ?? buildChildIndex(doc);
  const slot = findSlotFrame(doc, instanceId, propId, index);
  if (!slot || (!slot.node.autoLayout && !slot.node.grid)) return {};
  const content = slotContent(doc, instanceId, propId, index);
  if (!content.length) return {};
  const frame: Node = { ...slot.node, id: TMP, type: "frame", parentId: null, component: undefined, autoLayout: slot.node.autoLayout ? { ...slot.node.autoLayout, primarySizing: "fixed", counterSizing: "fixed" } : undefined };
  const nodes: Record<NodeId, Node> = { [TMP]: frame };
  for (const c of content) nodes[c.id] = { ...c, parentId: TMP };
  const work = { ...doc, nodes } as MoqliDocument;
  const out = reflow(work, [TMP], new Map([[TMP, content.map((c) => nodes[c.id]!)]]));
  delete out[TMP];
  for (const id of Object.keys(out)) if (!nodes[id]) delete out[id];
  return out;
}

/**
 * Ebenen in einen Slot legen: neue Knoten (`nodes`, oberste Ebene ohne Eltern) werden Kinder der Instanz mit
 * `slotOf`; `replace` ersetzt den bisherigen Inhalt. Ohne Auto Layout im Slot rücken sie an dessen Ursprung.
 */
export function fillSlot(doc: MoqliDocument, instanceId: NodeId, propId: string, nodes: Node[], opts: { replace?: boolean; children?: Map<NodeId, Node[]> } = {}): { insert: Node[]; remove: NodeId[]; update: Record<NodeId, Partial<Node>> } | string {
  const inst = doc.nodes[instanceId];
  if (inst?.type !== "instance") return "Bitte eine Instanz auswählen.";
  const key = parseSlotKey(propId);
  if (!slotDefsAt(doc, instanceId, key.path, opts.children).some((d) => d.id === key.propId)) return "Die Komponente hat diesen Slot nicht.";
  const index = opts.children ?? buildChildIndex(doc);
  const old = slotContent(doc, instanceId, propId, index);
  const remove: NodeId[] = [];
  if (opts.replace) {
    // ganze Teilbäume entfernen
    const queue = old.map((n) => n.id);
    for (let i = 0; i < queue.length; i++) { remove.push(queue[i]!); for (const c of index.get(queue[i]!) ?? []) queue.push(c.id); }
  }
  const ids = new Set(nodes.map((n) => n.id));
  const tops = nodes.filter((n) => !n.parentId || !ids.has(n.parentId));
  // Versatz: oberste Ebenen gemeinsam an den Ursprung des Slots
  const minX = Math.min(...tops.map((n) => n.transform[4])), minY = Math.min(...tops.map((n) => n.transform[5]));
  const siblings = (index.get(instanceId) ?? []).filter((n) => !remove.includes(n.id));
  let pos: string | null = siblings.length ? siblings[siblings.length - 1]!.position : null;
  const insert = nodes.map((n) => {
    if (!tops.includes(n)) return n;
    pos = between(pos, null);
    const t = n.transform;
    return { ...n, parentId: instanceId, position: pos, slotOf: propId, transform: [t[0], t[1], t[2], t[3], t[4] - (Number.isFinite(minX) ? minX : 0), t[5] - (Number.isFinite(minY) ? minY : 0)] as Node["transform"] };
  });
  // Auto Layout des Slots auf dem künftigen Stand
  const next: Record<NodeId, Node> = { ...doc.nodes };
  for (const id of remove) delete next[id];
  for (const n of insert) next[n.id] = n;
  const work = { ...doc, nodes: next } as MoqliDocument;
  const update = layoutSlot(work, instanceId, propId);
  const placed = insert.map((n) => (update[n.id] ? { ...n, ...update[n.id] } : n));
  for (const n of insert) delete update[n.id];
  return { insert: placed, remove, update };
}

/** Slots, deren Inhalt sich durch Änderungen an diesen Knoten neu legen muss (Instanz-ID, Eigenschaft) */
export function touchedSlots(doc: MoqliDocument, changed: Iterable<NodeId>): { instanceId: NodeId; propId: string }[] {
  const out = new Map<string, { instanceId: NodeId; propId: string }>();
  for (const id of changed) {
    const n = doc.nodes[id];
    if (n?.slotOf && n.parentId && doc.nodes[n.parentId]?.type === "instance") out.set(`${n.parentId}\u0000${n.slotOf}`, { instanceId: n.parentId, propId: n.slotOf });
  }
  return [...out.values()];
}
