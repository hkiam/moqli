/**
 * Formoperationen im Editor: Ebenen boolesch verknüpfen (Vereinigen, Subtrahieren, Schnittmenge, Ausschließen),
 * zu einem Vektor verflachen und Konturen in Flächen umwandeln. Die Geometrie rechnet der Renderer (CanvasKit).
 */
import { between, childrenOf, pathHash, type BooleanOp, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { booleanPath, outlinePath, strokeOutlinePath, type RenderContext } from "@moqli/render";
import { newId } from "./editing.ts";

export const BOOLEAN_NAME: Record<BooleanOp, string> = { union: "Vereinigung", subtract: "Subtraktion", intersect: "Schnittmenge", exclude: "Ausschluss" };

/** Achsparallele Box eines Knotens in Elternkoordinaten */
function boxOf(n: Node) {
  const [a, b, c, d, e, f] = n.transform;
  const xs = [0, a * n.size.x, c * n.size.y, a * n.size.x + c * n.size.y].map((v) => v + e);
  const ys = [0, b * n.size.x, d * n.size.y, b * n.size.x + d * n.size.y].map((v) => v + f);
  return { x: Math.min(...xs), y: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
}

/** Ausgewählte Geschwister (unterste zuerst) samt gemeinsamer Box; sonst eine Meldung */
function siblings(doc: MoqliDocument, ids: NodeId[], min: number): { nodes: Node[]; parentId: NodeId; box: { x: number; y: number; w: number; h: number } } | string {
  const nodes = ids.map((id) => doc.nodes[id]).filter((n): n is Node => !!n && !n.locked);
  if (nodes.length < min) return min === 2 ? "Mindestens zwei Ebenen auswählen." : "Mindestens eine Ebene auswählen.";
  const parentId = nodes[0]!.parentId;
  if (!parentId || nodes.some((n) => n.parentId !== parentId)) return "Die Ebenen müssen im selben Rahmen bzw. in derselben Gruppe liegen.";
  nodes.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  const boxes = nodes.map(boxOf);
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { nodes, parentId, box: { x, y, w: Math.max(...boxes.map((b) => b.r)) - x, h: Math.max(...boxes.map((b) => b.b)) - y } };
}

/** Neue Hülle an der Stelle der obersten Ebene; die Ebenen ziehen hinein und behalten ihre Lage auf der Seite */
function wrap(doc: MoqliDocument, sel: Exclude<ReturnType<typeof siblings>, string>, children: Map<NodeId, Node[]>, props: Pick<Node, "type" | "name" | "fills" | "blendMode"> & Partial<Node>): { node: Node; updates: Record<NodeId, Partial<Node>> } {
  const { nodes, parentId, box: { x, y, w, h } } = sel;
  const top = nodes[nodes.length - 1]!;
  const sibs = childrenOf(doc, parentId, children);
  const next = sibs[sibs.findIndex((s) => s.id === top.id) + 1]?.position ?? null;
  const node: Node = {
    id: newId(), parentId, position: between(top.position, next),
    visible: true, locked: false, opacity: 1, transform: [1, 0, 0, 1, x, y],
    size: { x: Math.max(0.01, w), y: Math.max(0.01, h) },
    effects: [], clipsContent: false, isMask: false,
    ...(nodes[0]!.constraints ? { constraints: nodes[0]!.constraints } : {}),
    ...(top.layoutChild ? { layoutChild: top.layoutChild } : {}),
    ...props,
  };
  const updates: Record<NodeId, Partial<Node>> = {};
  for (const n of nodes) {
    const t = n.transform;
    updates[n.id] = { parentId: node.id, transform: [t[0], t[1], t[2], t[3], t[4] - x, t[5] - y] };
  }
  return { node, updates };
}

/**
 * Geschwister zu einer booleschen Verknüpfung zusammenfassen. Die neue Ebene liegt an der Stelle der obersten,
 * übernimmt Füllung und Kontur der untersten und umschließt alle; die Kinder behalten ihre Lage auf der Seite.
 */
export function makeBoolean(doc: MoqliDocument, ids: NodeId[], op: BooleanOp, children: Map<NodeId, Node[]>): { node: Node; updates: Record<NodeId, Partial<Node>> } | string {
  const sel = siblings(doc, ids, 2);
  if (typeof sel === "string") return sel;
  const bottom = sel.nodes[0]!;
  return wrap(doc, sel, children, {
    type: "boolean", name: BOOLEAN_NAME[op], blendMode: "pass-through", fills: structuredClone(bottom.fills),
    ...(bottom.stroke ? { stroke: structuredClone(bottom.stroke) } : {}), ...(op !== "union" ? { booleanOp: op } : {}),
  });
}

export const MASK_GROUP_NAME = "Maskengruppe";

/**
 * „Als Maske verwenden“ wie in Figma: Die Auswahl kommt in eine Maskengruppe, die unterste Ebene wird zur Maske
 * für die übrigen. Enthält die Auswahl schon Masken, werden sie aufgehoben (die Gruppe bleibt).
 */
export function toggleMask(doc: MoqliDocument, ids: NodeId[], children: Map<NodeId, Node[]>): { created: Node[]; updated: Record<NodeId, Partial<Node>>; select: NodeId[]; message: string } | string {
  const nodes = ids.map((id) => doc.nodes[id]).filter((n): n is Node => !!n && !n.locked);
  const masks = nodes.filter((n) => n.isMask);
  if (masks.length) {
    return { created: [], updated: Object.fromEntries(masks.map((n) => [n.id, { isMask: false }])), select: masks.map((n) => n.id), message: masks.length === 1 ? "Maske aufgehoben." : `${masks.length} Masken aufgehoben.` };
  }
  const sel = siblings(doc, ids, 1);
  if (typeof sel === "string") return sel;
  const bottom = sel.nodes[0]!;
  if (bottom.type === "page" || bottom.type === "document") return "Seiten können keine Maske sein.";
  const { node, updates } = wrap(doc, sel, children, { type: "group", name: MASK_GROUP_NAME, blendMode: "pass-through", fills: [] });
  updates[bottom.id] = { ...updates[bottom.id], isMask: true };
  return { created: [node], updated: updates, select: [node.id], message: "Maskengruppe angelegt." };
}

/** Box der neuen Verknüpfung auf das Ergebnis (statt aller Ausgangsformen) zuschneiden */
export function fitBoolean(ctx: RenderContext, made: { node: Node; updates: Record<NodeId, Partial<Node>> }): void {
  const kids = Object.entries(made.updates).map(([id, u]) => ({ ...ctx.doc.nodes[id]!, ...u } as Node))
    .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  const children = new Map(ctx.children);
  children.set(made.node.id, kids);
  const path = booleanPath({ ...ctx, children }, made.node);
  if (!path) return;
  const [l, t, r, b] = Array.from(path.computeTightBounds());
  path.delete();
  if (!(r! > l! && b! > t!)) return;
  const tr = made.node.transform;
  made.node.transform = [tr[0], tr[1], tr[2], tr[3], tr[4] + l!, tr[5] + t!];
  made.node.size = { x: r! - l!, y: b! - t! };
  for (const u of Object.values(made.updates)) {
    const m = u.transform!;
    u.transform = [m[0], m[1], m[2], m[3], m[4] - l!, m[5] - t!];
  }
}

type SkPath = NonNullable<ReturnType<typeof outlinePath>>;
const ruleOf = (ctx: RenderContext, p: SkPath) => (p.getFillType() === ctx.ck.FillType.EvenOdd ? "evenodd" as const : "nonzero" as const);

/** Pfad als Dokumentpfad ablegen (Inhalts-Hash als Kennung) */
function storePath(svg: string, prefix: string, paths: Record<string, string>): string {
  const id = `${prefix}:${pathHash(svg)}`;
  paths[id] = svg;
  return id;
}

export interface ShapeEdit {
  /** neue Knoten */
  created: Node[];
  updated: Record<NodeId, Partial<Node>>;
  /** zu löschende Knoten (samt Nachfahren) */
  deleted: NodeId[];
  paths: Record<string, string>;
  /** danach auswählen */
  select: NodeId[];
}

const emptyEdit = (): ShapeEdit => ({ created: [], updated: {}, deleted: [], paths: {}, select: [] });

/** Ebenen zu Vektoren verflachen: Form (inkl. Kinder bei Gruppen und Verknüpfungen) wird zu fester Geometrie */
export function flatten(ctx: RenderContext, ids: NodeId[]): ShapeEdit {
  const out = emptyEdit();
  for (const id of ids) {
    const n = ctx.doc.nodes[id];
    if (!n || n.locked || n.type === "text" && !n.derived?.text) continue;
    const path = outlinePath(ctx, n);
    if (!path) continue;
    const fillId = storePath(path.toSVGString(), "f", out.paths);
    const rule = ruleOf(ctx, path);
    const strokePath = n.stroke ? strokeOutlinePath(ctx, n, path) : null;
    path.delete();
    const strokeId = strokePath ? storePath(strokePath.toSVGString(), "f", out.paths) : undefined;
    const strokeRule = strokePath ? ruleOf(ctx, strokePath) : "nonzero";
    strokePath?.delete();
    // Fills einer Gruppe: die der untersten Ebene darin
    const kids = ctx.children.get(id) ?? [];
    const fills = n.type === "group" ? structuredClone(kids.find((k) => k.fills.length)?.fills ?? []) : n.fills;
    out.updated[id] = {
      type: "vector", fills,
      derived: { fillGeometry: [{ pathId: fillId, windingRule: rule }], ...(strokeId ? { strokeGeometry: [{ pathId: strokeId, windingRule: strokeRule }] } : {}) },
      vector: undefined, booleanOp: undefined, cornerRadius: undefined, text: undefined, autoLayout: undefined, clipsContent: false,
      ...(n.type === "group" || n.type === "boolean" ? { blendMode: "normal" as const } : {}),
    };
    out.deleted.push(...kids.map((k) => k.id));
    out.select.push(id);
  }
  return out;
}

/** Konturen in Flächen umwandeln: neue Vektorebene über der Ebene, Kontur dort entfernt (ohne Füllung entfällt die Ebene) */
export function outlineStrokes(ctx: RenderContext, ids: NodeId[]): ShapeEdit {
  const out = emptyEdit();
  for (const id of ids) {
    const n = ctx.doc.nodes[id];
    if (!n || n.locked || !n.stroke || !n.stroke.paints.some((p) => p.visible) || !n.parentId) continue;
    const shape = outlinePath(ctx, n);
    const stroke = shape ? strokeOutlinePath(ctx, n, shape) : null;
    shape?.delete();
    if (!stroke) continue;
    const pathId = storePath(stroke.toSVGString(), "f", out.paths);
    const rule = ruleOf(ctx, stroke);
    stroke.delete();
    const sibs = ctx.children.get(n.parentId) ?? [];
    const next = sibs[sibs.findIndex((s) => s.id === id) + 1]?.position ?? null;
    const v: Node = {
      id: newId(), type: "vector", name: n.name, parentId: n.parentId, position: between(n.position, next),
      visible: n.visible, locked: false, opacity: n.opacity, blendMode: n.blendMode, transform: n.transform, size: n.size,
      fills: n.stroke.paints, effects: [], clipsContent: false, isMask: false,
      derived: { fillGeometry: [{ pathId, windingRule: rule }] },
      ...(n.constraints ? { constraints: n.constraints } : {}), ...(n.layoutChild ? { layoutChild: n.layoutChild } : {}),
    };
    out.created.push(v);
    const keep = n.fills.some((p) => p.visible) || (ctx.children.get(id)?.length ?? 0) > 0;
    if (keep) {
      const { strokeGeometry: _s, ...rest } = n.derived ?? {};
      out.updated[id] = { stroke: undefined, ...(n.derived ? { derived: Object.keys(rest).length ? rest : undefined } : {}) };
      out.select.push(id, v.id);
    } else {
      out.deleted.push(id);
      out.select.push(v.id);
    }
  }
  return out;
}
