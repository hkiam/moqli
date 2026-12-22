/**
 * Geometrie für Messungen: Weltbox einer Adresse (auch in Instanzen) und Abstände zwischen Boxen
 * wie in Figma mit ⌥. Gemeinsam für Viewer (Overlay) und Server (MCP, Annotationen).
 */
import { multiply, type Matrix, type MoqliDocument, type Node, type NodeId } from "./index.ts";
import { resolveTree, worldTransform, type ResolvedNode } from "./resolve.ts";

export interface Rect { x: number; y: number; w: number; h: number }
export interface Measure { x1: number; y1: number; x2: number; y2: number; value: number; axis: "x" | "y" }

export function aabb(m: Matrix, w: number, h: number): Rect {
  const xs = [m[4], m[0] * w + m[4], m[2] * h + m[4], m[0] * w + m[2] * h + m[4]];
  const ys = [m[5], m[1] * w + m[5], m[3] * h + m[5], m[1] * w + m[3] * h + m[5]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Box einer Ebene in Seitenkoordinaten; Adressen in Instanzen („70:78;59:5042“) werden aufgelöst. */
export function boundsOfAddress(doc: MoqliDocument, address: string, children?: Map<NodeId, Node[]>): Rect | undefined {
  const [anchor, sub] = address.split(";");
  const node = anchor ? doc.nodes[anchor] : undefined;
  if (!node) return undefined;
  const base = worldTransform(doc, node.id);
  if (!sub) return aabb(base, node.size.x, node.size.y);
  const tree = resolveTree(doc, node.id, { includeHidden: true, ...(children ? { children } : {}), maxDepth: 64 });
  if (!tree) return undefined;
  const stack: { r: ResolvedNode; m: Matrix }[] = tree.children.map((r) => ({ r, m: multiply(base, r.node.transform) }));
  while (stack.length) {
    const { r, m } = stack.pop()!;
    if (r.address === address) return aabb(m, r.node.size.x, r.node.size.y);
    for (const c of r.children) stack.push({ r: c, m: multiply(m, c.node.transform) });
  }
  return undefined;
}

/**
 * Abstände wie in Figma mit ⌥: Liegt eine Box in der anderen, die vier Innenabstände;
 * sonst die Lücken in x- und y-Richtung zwischen den Kanten.
 */
export function measure(a: Rect, b: Rect): Measure[] {
  const out: Measure[] = [];
  const inside = (p: Rect, q: Rect) => p.x >= q.x && p.y >= q.y && p.x + p.w <= q.x + q.w && p.y + p.h <= q.y + q.h;
  const [inner, outer] = inside(a, b) ? [a, b] : inside(b, a) ? [b, a] : [undefined, undefined];
  if (inner && outer) {
    const cy = inner.y + inner.h / 2, cx = inner.x + inner.w / 2;
    if (inner.x > outer.x) out.push({ x1: outer.x, y1: cy, x2: inner.x, y2: cy, value: inner.x - outer.x, axis: "x" });
    if (outer.x + outer.w > inner.x + inner.w) out.push({ x1: inner.x + inner.w, y1: cy, x2: outer.x + outer.w, y2: cy, value: outer.x + outer.w - inner.x - inner.w, axis: "x" });
    if (inner.y > outer.y) out.push({ x1: cx, y1: outer.y, x2: cx, y2: inner.y, value: inner.y - outer.y, axis: "y" });
    if (outer.y + outer.h > inner.y + inner.h) out.push({ x1: cx, y1: inner.y + inner.h, x2: cx, y2: outer.y + outer.h, value: outer.y + outer.h - inner.y - inner.h, axis: "y" });
    return out;
  }
  // Waagerechte Lücke: auf Höhe der gemeinsamen Spanne, sonst Mitte von a
  const oy0 = Math.max(a.y, b.y), oy1 = Math.min(a.y + a.h, b.y + b.h);
  const y = oy1 > oy0 ? (oy0 + oy1) / 2 : a.y + a.h / 2;
  if (a.x + a.w <= b.x) out.push({ x1: a.x + a.w, y1: y, x2: b.x, y2: y, value: b.x - a.x - a.w, axis: "x" });
  else if (b.x + b.w <= a.x) out.push({ x1: b.x + b.w, y1: y, x2: a.x, y2: y, value: a.x - b.x - b.w, axis: "x" });
  const ox0 = Math.max(a.x, b.x), ox1 = Math.min(a.x + a.w, b.x + b.w);
  const x = ox1 > ox0 ? (ox0 + ox1) / 2 : a.x + a.w / 2;
  if (a.y + a.h <= b.y) out.push({ x1: x, y1: a.y + a.h, x2: x, y2: b.y, value: b.y - a.y - a.h, axis: "y" });
  else if (b.y + b.h <= a.y) out.push({ x1: x, y1: b.y + b.h, x2: x, y2: a.y, value: a.y - b.y - b.h, axis: "y" });
  return out;
}

/**
 * Gilt die Ausdehnung (spread) eines Schattens? Wie Figma: nur bei Rechtecken und Ellipsen sowie bei Rahmen,
 * Komponenten und Instanzen mit sichtbarer Füllung und „Clip content“; sonst wird der Wert ignoriert.
 */
export function shadowSpreadApplies(node: Node): boolean {
  if (node.type === "rectangle" || node.type === "ellipse") return true;
  if (node.type !== "frame" && node.type !== "component" && node.type !== "component-set" && node.type !== "instance") return false;
  return !!node.clipsContent && node.fills.some((p) => p.visible && p.opacity >= 0.01);
}

/**
 * Rechteck mit geglätteten Ecken (Figma „Corner smoothing“) als SVG-Pfad. Jede Ecke besteht aus einer Kurve, einem
 * Kreisbogen und einer Kurve; die Glättung verlängert den Übergang auf bis zu (1 + s) × Radius, begrenzt durch die
 * halbe kürzere Seite (dann wird die Glättung zurückgenommen, wie in Figma).
 */
export function smoothRectPath(w: number, h: number, radii: [number, number, number, number], smoothing: number): string {
  const budget = Math.min(w, h) / 2;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const corner = (r0: number) => {
    const r = Math.max(0, Math.min(r0, budget));
    let s = Math.max(0, Math.min(1, smoothing));
    let p = (1 + s) * r;
    if (r > 0 && p > budget) { s = Math.max(0, Math.min(s, budget / r - 1)); p = Math.min(p, budget); }
    const arc = 90 * (1 - s);
    const arcLen = Math.sin(rad(arc / 2)) * r * Math.SQRT2;
    const alpha = (90 - arc) / 2;
    const p3p4 = r * Math.tan(rad(alpha / 2));
    const beta = 45 * s;
    const c = p3p4 * Math.cos(rad(beta));
    const d = c * Math.tan(rad(beta));
    const b = (p - arcLen - c - d) / 3;
    const a = 2 * b;
    return { a, b, c, d, p, arcLen, r };
  };
  const f = (v: number) => String(Math.round(v * 1000) / 1000);
  const [tl, tr, br, bl] = radii.map(corner) as [ReturnType<typeof corner>, ReturnType<typeof corner>, ReturnType<typeof corner>, ReturnType<typeof corner>];
  // relative Befehle je Ecke im Uhrzeigersinn; (dx, dy) dreht die Richtung
  const seg = (k: ReturnType<typeof corner>, ux: number, uy: number, vx: number, vy: number) => {
    if (!k.r) return "";
    const P = (u: number, v: number) => `${f(u * ux + v * vx)} ${f(u * uy + v * vy)}`;
    return `c${P(k.a, 0)} ${P(k.a + k.b, 0)} ${P(k.a + k.b + k.c, k.d)}`
      + `a${f(k.r)} ${f(k.r)} 0 0 1 ${P(k.arcLen, k.arcLen)}`
      + `c${P(k.d, k.c)} ${P(k.d, k.b + k.c)} ${P(k.d, k.a + k.b + k.c)}`;
  };
  return `M${f(w - tr.p)} 0` + seg(tr, 1, 0, 0, 1)
    + `L${f(w)} ${f(h - br.p)}` + seg(br, 0, 1, -1, 0)
    + `L${f(bl.p)} ${f(h)}` + seg(bl, -1, 0, 0, -1)
    + `L0 ${f(tl.p)}` + seg(tl, 0, -1, 1, 0)
    + `L${f(w - tr.p)} 0Z`;
}
