/**
 * Teilbaum als echte Knoten (Instanzen aufgelöst wie „Instanz lösen“): Instanz-Inhalte werden zu gewöhnlichen
 * Ebenen mit allen Overrides und abgeleiteten Werten. Grundlage für Breakpoint-Ansicht und Smart Animate, die
 * Ebenen frei verändern müssen, ohne Instanzregeln zu beachten.
 */
import type { MoqliDocument, Node, NodeId } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { resolveTree, type ResolvedNode } from "./resolve.ts";

export interface MaterializeOptions {
  children?: Map<NodeId, Node[]>;
  /** vor jede ID (Adresse) gesetzt */
  prefix?: string;
  /** neuer Elternknoten des Ausgangsknotens (sonst der bisherige) */
  parentId?: NodeId;
  /** neue Lage des Ausgangsknotens; Layout-Angaben am Ausgangsknoten fallen dann weg */
  transform?: Node["transform"];
  /** Ausgangsknoten statt `doc.nodes[rootId]` (siehe resolveTree) */
  root?: Node;
}

/** IDs: `prefix + Adresse` (Adresse wie im Viewer, in Instanzen „instanz;key/key“) */
export function materializeTree(doc: MoqliDocument, rootId: NodeId, opts: MaterializeOptions = {}): Record<NodeId, Node> {
  const prefix = opts.prefix ?? "";
  const tree = resolveTree(doc, rootId, { children: opts.children ?? buildChildIndex(doc), includeHidden: true, ...(opts.root ? { root: opts.root } : {}) });
  const out: Record<NodeId, Node> = {};
  const walk = (r: ResolvedNode, parent: NodeId | null, top: boolean) => {
    const { component: _c, ...rest } = r.node;
    const n: Node = { ...rest, id: prefix + r.address, parentId: parent, type: r.node.type === "instance" ? "frame" : r.node.type };
    if (n.derived?.instance) { const { instance: _i, ...d } = n.derived; n.derived = Object.keys(d).length ? d : undefined; }
    if (top && opts.transform) { n.transform = opts.transform; n.layoutChild = undefined; n.constraints = undefined; }
    out[n.id] = n;
    for (const c of r.children) walk(c, n.id, false);
  };
  if (tree) walk(tree, opts.parentId ?? tree.node.parentId, true);
  return out;
}
