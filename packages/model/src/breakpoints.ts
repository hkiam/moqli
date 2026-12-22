/**
 * Breakpoint-Ansicht: einen Frame in anderen Breiten nachrechnen – Instanzen werden dafür aufgelöst (ihr Inneres
 * soll mitwandern), dann folgen Kinder ihren Constraints, Texte werden neu gesetzt und Auto Layout zieht nach, bis
 * sich nichts mehr ändert. Danach werden Überläufe gesucht, die es in der Ausgangsbreite noch nicht gab.
 *
 * Arbeitet auf einer Kopie; das Dokument bleibt unverändert.
 */
import { adaptiveDocument } from "./adaptive.ts";
import type { MoqliDocument, Node, NodeId, Vec2 } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { constrain } from "./constraints.ts";
import { reflow } from "./layout.ts";
import { materializeTree } from "./materialize.ts";
import { breakpointCollections, breakpointModes, modeForWidth, responsivePatch } from "./responsive.ts";

/** Textsatz durch den Aufrufer; `contentHeight` = Höhe, die der Text bei dieser Breite bräuchte */
export type BreakpointTextLayouter = (node: Node) => { size: Vec2; derived: NonNullable<Node["derived"]>["text"]; paths: Record<string, string>; contentHeight?: number; missing?: number } | undefined;

export interface BreakpointIssue {
  /** Adresse im Original (wie im Viewer, auch in Instanzen) */
  address: string;
  name: string;
  kind: "overflow-x" | "overflow-y" | "text-clipped" | "missing-glyphs";
  /** Lage relativ zum Frame der jeweiligen Breite */
  box: { x: number; y: number; w: number; h: number };
}

export interface BreakpointFrame {
  width: number;
  height: number;
  /** ID der Kopie im Breakpoint-Dokument */
  rootId: NodeId;
  /** Kopie liegt so weit rechts auf der Hilfsseite */
  x: number;
  issues: BreakpointIssue[];
  /** gewählter Breakpoint je Collection „Breite“ (Mode-ID und Name) */
  modes?: { collectionId: string; modeId: string; name: string }[];
}

export interface BreakpointDocument {
  doc: MoqliDocument;
  pageId: NodeId;
  frames: BreakpointFrame[];
  /** ID im Breakpoint-Dokument → Adresse im Original */
  original(id: NodeId): string;
}

export const BREAKPOINT_PAGE = "bp:page";
const GAP = 120;
const EPS = 0.5;
type M = [number, number, number, number, number, number];
const mul = (p: M, c: M): M => [p[0] * c[0] + p[2] * c[1], p[1] * c[0] + p[3] * c[1], p[0] * c[2] + p[2] * c[3], p[1] * c[2] + p[3] * c[3], p[0] * c[4] + p[2] * c[5] + p[4], p[1] * c[4] + p[3] * c[5] + p[5]];
const box = (m: M, s: Vec2) => {
  const xs = [m[4], m[0] * s.x + m[4], m[2] * s.y + m[4], m[0] * s.x + m[2] * s.y + m[4]];
  const ys = [m[5], m[1] * s.x + m[5], m[3] * s.y + m[5], m[1] * s.x + m[3] * s.y + m[5]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

export const materializeCopy = (doc: MoqliDocument, rootId: NodeId, children: Map<NodeId, Node[]>, prefix: string, parentId: NodeId, x: number) =>
  materializeTree(doc, rootId, { children, prefix, parentId, transform: [1, 0, 0, 1, x, 0] });

/** Kinderindex, der immer den aktuellen Stand der Knoten liefert (constrain liest die Kinder aus dem Index) */
class LiveIndex extends Map<NodeId, Node[]> {
  constructor(private ids: Map<NodeId, NodeId[]>, private nodes: Record<NodeId, Node>) { super(); }
  override get(id: NodeId) { return this.ids.get(id)?.map((k) => this.nodes[k]!); }
  override has(id: NodeId) { return this.ids.has(id); }
}

/** Textsatz eines (kopierten) Knotens übernehmen; `heights` merkt sich die Höhe, die ein fester Text bräuchte */
function setCopyText(work: MoqliDocument, id: NodeId, layoutText: BreakpointTextLayouter | undefined, heights: Map<NodeId, number>, missing?: Map<NodeId, number>) {
  const n = work.nodes[id];
  if (!n?.text || !layoutText) return;
  const r = layoutText(n);
  if (!r) return;
  Object.assign(work.paths, r.paths);
  work.nodes[id] = { ...n, size: r.size, derived: { ...n.derived, text: r.derived } };
  if (r.contentHeight !== undefined) heights.set(id, r.contentHeight);
  if (missing) { if (r.missing) missing.set(id, r.missing); else missing.delete(id); }
}

/**
 * Kopie nachziehen, bis sie stabil ist: Constraints für Kinder geänderter Rahmen ohne Auto Layout (`queue`),
 * Auto Layout ab den Knoten in `flow`, Texte neu setzen, wenn sich ihre Breite ändert.
 */
export function settleCopy(work: MoqliDocument, index: Map<NodeId, Node[]>, queue: { id: NodeId; from: Vec2; to: Vec2 }[], flow: Set<NodeId>, layoutText: BreakpointTextLayouter | undefined, heights: Map<NodeId, number>, missing?: Map<NodeId, number>) {
  const nodes = work.nodes;
  const put = (id: NodeId, p: Partial<Node>) => { nodes[id] = { ...nodes[id]!, ...p }; };
  const setText = (id: NodeId) => setCopyText(work, id, layoutText, heights, missing);
  for (let round = 0; round < 12 && (queue.length || flow.size); round++) {
    while (queue.length) {
      const q = queue.shift()!;
      const c = constrain(work, q.id, q.from, q.to, index);
      Object.assign(work.paths, c.paths);
      for (const [id, p] of Object.entries(c.updated)) {
        put(id, p);
        if (p.size) flow.add(id);
      }
      for (const t of c.texts) setText(t);
    }
    const changes = reflow(work, flow, index);
    flow = new Set();
    for (const [id, p] of Object.entries(changes)) {
      const before = nodes[id]!;
      put(id, p);
      if (!p.size) continue;
      const n = nodes[id]!;
      if (n.type === "text") {
        setText(id);
        if (Math.abs(nodes[id]!.size.y - p.size.y) > 0.01) flow.add(id);
      } else if (!n.autoLayout && !n.grid) queue.push({ id, from: before.size, to: p.size });
    }
  }
}

/** Kinderindex über IDs, der immer den aktuellen Stand der Knoten liefert */
export function liveIndex(work: MoqliDocument, order?: (parent: NodeId, ids: NodeId[]) => NodeId[]): Map<NodeId, Node[]> {
  return new LiveIndex(new Map([...buildChildIndex(work)].map(([k, v]) => { const ids = v.map((n) => n.id); return [k, order ? order(k, ids) : ids]; })), work.nodes);
}

/**
 * Kopie auf eine Breite bringen: Werte der passenden Breakpoints (Mode „Breite“) übernehmen, Breite ändern und
 * alles nachziehen, bis es stabil ist.
 */
/** Textstil skalieren (Schriftgröße, feste Zeilenhöhe, Laufweite in px) – für größere Systemschrift */
export function scaleText(t: NonNullable<Node["text"]>, f: number): NonNullable<Node["text"]> {
  const st = <T extends Partial<NonNullable<Node["text"]>["style"]>>(x: T): T => ({
    ...x,
    ...(x.fontSize ? { fontSize: Math.round(x.fontSize * f * 100) / 100 } : {}),
    ...(x.lineHeight && x.lineHeight.unit === "px" ? { lineHeight: { ...x.lineHeight, value: Math.round(x.lineHeight.value * f * 100) / 100 } } : {}),
    ...(x.letterSpacing && x.letterSpacing.unit === "px" ? { letterSpacing: { ...x.letterSpacing, value: x.letterSpacing.value * f } } : {}),
  });
  return { ...t, style: st(t.style), ...(t.runs ? { runs: t.runs.map((r) => (r.style ? { ...r, style: st(r.style) } : r)) } : {}) };
}

function resizeCopy(doc: MoqliDocument, work: MoqliDocument, copy: Record<NodeId, Node>, rootId: NodeId, width: number, layoutText: BreakpointTextLayouter | undefined, heights: Map<NodeId, number>, textScale = 1) {
  const flow = new Set<NodeId>();
  if (textScale !== 1) {
    for (const id of Object.keys(copy)) {
      const n = work.nodes[id]!;
      if (!n.text) continue;
      // Texte mit fester Breite behalten sie, alle anderen wachsen mit
      work.nodes[id] = { ...n, text: scaleText(n.text, textScale) };
      setCopyText(work, id, layoutText, heights);
      flow.add(id);
      if (n.parentId) flow.add(n.parentId);
    }
  }
  if (breakpointCollections(doc).length) {
    const modes = breakpointModes(doc, width);
    for (const id of Object.keys(copy)) {
      const n = work.nodes[id]!;
      const r = responsivePatch(doc, n, modes);
      if (!r) continue;
      work.nodes[id] = { ...n, ...r.patch };
      if (r.text && work.nodes[id]!.text) { setCopyText(work, id, layoutText, heights); flow.add(id); }
      if (r.layout || r.text) { flow.add(id); if (n.parentId) flow.add(n.parentId); }
    }
  }
  const root = work.nodes[rootId]!;
  const queue = Math.abs(root.size.x - width) > 0.01 ? [{ id: rootId, from: root.size, to: { x: width, y: root.size.y } }] : [];
  work.nodes[rootId] = { ...root, size: { x: width, y: root.size.y } };
  if (queue.length) flow.add(rootId);
  if (queue.length || flow.size) settleCopy(work, liveIndex(work), queue, flow, layoutText, heights);
}

/** Überläufe: Ebenen, die über ihren nächsten beschneidenden Rahmen (oder den Frame) hinausragen, und abgeschnittene Texte */
export function findIssues(work: MoqliDocument, rootId: NodeId, prefix: string, heights: Map<NodeId, number>, index: Map<NodeId, Node[]>, missing?: Map<NodeId, number>): BreakpointIssue[] {
  const out: BreakpointIssue[] = [];
  const root = work.nodes[rootId]!;
  const rel = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x - root.transform[4], y: b.y - root.transform[5], w: b.w, h: b.h });
  const walk = (n: Node, m: M, clip: { x: number; y: number; w: number; h: number }) => {
    for (const k of index.get(n.id) ?? []) {
      if (!k.visible) continue;
      const km = mul(m, k.transform as M);
      const b = box(km, k.size);
      const address = k.id.slice(prefix.length);
      let reported = false;
      if (b.w > 0.01 || b.h > 0.01) {
        if (b.x < clip.x - EPS || b.x + b.w > clip.x + clip.w + EPS) { out.push({ address, name: k.name, kind: "overflow-x", box: rel(b) }); reported = true; }
        else if (b.y + b.h > clip.y + clip.h + EPS) { out.push({ address, name: k.name, kind: "overflow-y", box: rel(b) }); reported = true; }
      }
      const need = heights.get(k.id);
      if (!reported && k.text && k.text.autoResize === "none" && need !== undefined && need > k.size.y + 1) { out.push({ address, name: k.name, kind: "text-clipped", box: rel(b) }); reported = true; }
      if (!reported && missing?.get(k.id)) { out.push({ address, name: k.name, kind: "missing-glyphs", box: rel(b) }); reported = true; }
      // Unter einer gemeldeten Ebene nichts doppelt melden
      if (!reported) walk(k, km, k.clipsContent && k.type !== "text" ? b : clip);
    }
  };
  const rm = root.transform as M;
  walk(root, rm, box(rm, root.size));
  return out;
}

/**
 * Frame `frameId` in mehreren Breiten nebeneinander: ein eigenes Dokument mit einer Hilfsseite (Bilder, Pfade,
 * Variablen wie im Original). Gemeldet werden nur Überläufe, die es in der Ausgangsbreite nicht gibt.
 */
export function breakpointDocument(doc: MoqliDocument, frameId: NodeId, widths: number[], layoutText?: BreakpointTextLayouter, children?: Map<NodeId, Node[]>, opts: { textScale?: number } = {}): BreakpointDocument | undefined {
  const frame = doc.nodes[frameId];
  const docNode = doc.nodes[doc.rootId];
  if (!frame || !docNode) return undefined;
  const index = children ?? buildChildIndex(doc);
  const pageNode = Object.values(doc.nodes).find((n) => n.type === "page")!;
  const nodes: Record<NodeId, Node> = {
    [doc.rootId]: docNode,
    [BREAKPOINT_PAGE]: { ...pageNode, id: BREAKPOINT_PAGE, name: "Breakpoints", parentId: doc.rootId, position: "a" },
  };
  const work: MoqliDocument = { ...doc, nodes, paths: { ...doc.paths } };

  // Ausgangsbreite: Überläufe, die schon da sind (gewollte Anschnitte), später nicht melden
  const basePrefix = "bp0:";
  const baseNodes = materializeCopy(doc, frameId, index, basePrefix, BREAKPOINT_PAGE, 0);
  const baseDoc: MoqliDocument = { ...work, nodes: { ...nodes, ...baseNodes }, paths: { ...doc.paths } };
  const baseHeights = new Map<NodeId, number>();
  if (layoutText) for (const n of Object.values(baseNodes)) if (n.text?.autoResize === "none") { const h = layoutText(n)?.contentHeight; if (h !== undefined) baseHeights.set(n.id, h); }
  // Ausgangsbreite mit ihrem Breakpoint (der Standard-Mode kann ein anderer sein)
  if (breakpointCollections(doc).length) resizeCopy(doc, baseDoc, baseNodes, basePrefix + frameId, frame.size.x, layoutText, baseHeights);
  const baseIssues = new Set(findIssues(baseDoc, basePrefix + frameId, basePrefix, baseHeights, buildChildIndex(baseDoc)).map((i) => `${i.kind}|${i.address}`));

  const frames: BreakpointFrame[] = [];
  let x = 0;
  widths.forEach((w, i) => {
    const prefix = `bp${i + 1}:`;
    // adaptive Instanzen: Variante der Größenklasse dieser Breite
    const copy = materializeCopy(adaptiveDocument(doc, frameId, w, index), frameId, index, prefix, BREAKPOINT_PAGE, x);
    Object.assign(nodes, copy);
    const rootId = prefix + frameId;
    const heights = new Map<NodeId, number>();
    resizeCopy(doc, work, copy, rootId, w, layoutText, heights, opts.textScale ?? 1);
    const issues = findIssues(work, rootId, prefix, heights, buildChildIndex(work)).filter((is) => !baseIssues.has(`${is.kind}|${is.address}`));
    const r = nodes[rootId]!;
    const modes = breakpointCollections(doc).map((c) => { const m = modeForWidth(c, w)!; return { collectionId: c.id, modeId: m, name: c.modes.find((x) => x.id === m)?.name ?? m }; });
    frames.push({ width: w, height: r.size.y, rootId, x, issues, ...(modes.length ? { modes } : {}) });
    x += r.size.x + GAP;
  });
  return {
    doc: work, pageId: BREAKPOINT_PAGE, frames,
    original: (id) => id.replace(/^bp\d+:/, ""),
  };
}
