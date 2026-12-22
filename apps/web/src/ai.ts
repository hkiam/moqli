/**
 * KI im Editor – Seite des Browsers: Befehle (vom Server oder lokal erzeugt) gegen den Live-Stand durchrechnen,
 * als Vorschau zeigen und beim Anwenden als ein Undo-Schritt ins Live-Dokument schreiben.
 */
import { addPaths, deleteNodes, inferAutoLayout, insertNodes, opFonts, planOps, planTables, setTableEntries, updateNodes, type MoqliDocument, type Node, type NodeId, type Op, type OpPlan, type TextLayouter } from "@moqli/model";
import { DEFAULT_TEXT_STYLE, layoutText } from "@moqli/text";
import type { ProposalPlan } from "./api.ts";
import type { FontService } from "./fonts.ts";
import { LOCAL, type LiveSession } from "./livesync.ts";

/** Schriften für alle Texte laden, die ein Plan setzt; danach synchron setzen */
export async function textLayouter(fonts: FontService, doc: MoqliDocument, ops: Op[]): Promise<TextLayouter> {
  const want = new Map<string, [string, string, number | undefined]>();
  const add = (family: string, style: string, weight?: number) => want.set(`${family}|${style}|${weight ?? ""}`, [family, style, weight]);
  for (const op of ops) {
    if (op.op === "create" && op.type === "text") add(op.props?.fontFamily ?? DEFAULT_TEXT_STYLE.fontFamily, op.props?.fontStyle ?? DEFAULT_TEXT_STYLE.fontStyle, op.props?.fontWeight);
    if (op.op === "update") {
      const t = doc.nodes[op.id]?.text;
      if (t) for (const s of [t.style, ...(t.runs ?? []).map((r) => r.style)]) if (s?.fontFamily) add(s.fontFamily, s.fontStyle ?? "Regular", s.fontWeight);
      if (op.props.fontFamily) add(op.props.fontFamily, op.props.fontStyle ?? t?.style.fontStyle ?? "Regular", op.props.fontWeight);
    }
  }
  for (const f of opFonts(doc, ops)) add(f.family, f.style, f.weight);
  await Promise.all([...want.values()].map(([f, s, w]) => fonts.ensure(f, s, w).catch(() => fonts.ensure(fonts.lib.fallbackFamily, "Regular"))));
  return (node) => {
    if (!node.text) return undefined;
    const r = layoutText(fonts.lib, node.text, node.size, doc.paths);
    return { size: r.size, derived: r.derived, paths: r.paths };
  };
}

let seq = 0;
const newId = () => `k${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Plan gegen ein Dokument (wirft OpError, wenn die Befehle nicht passen) */
export async function planLocal(fonts: FontService, doc: MoqliDocument, ops: Op[]): Promise<OpPlan> {
  return planOps(doc, ops, { newId, layoutText: await textLayouter(fonts, doc, ops) });
}

/** Plan für die Vorschau (entfernte Felder als null, wie bei Vorschlägen vom Server) */
export function previewPlan(plan: OpPlan): ProposalPlan {
  const updated: ProposalPlan["updated"] = {};
  for (const [id, p] of Object.entries(plan.updated)) updated[id] = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v === undefined ? null : v]));
  return { created: plan.created, updated, deleted: plan.deleted, paths: plan.paths, refs: plan.refs, direct: plan.direct };
}

/** Plan als einen Undo-Schritt ins Live-Dokument schreiben */
export function writePlan(session: LiveSession, plan: OpPlan) {
  const doc = session.mirror.doc;
  session.undo.stopCapturing();
  session.ydoc.transact(() => {
    addPaths(session.ydoc, plan.paths, LOCAL);
    insertNodes(session.ydoc, plan.created.filter((n) => !doc.nodes[n.id]), LOCAL);
    updateNodes(session.ydoc, Object.fromEntries(Object.entries(plan.updated).filter(([id]) => doc.nodes[id])), LOCAL);
    if (plan.deleted.length) deleteNodes(session.ydoc, doc, plan.deleted, LOCAL);
    // Variablen, Collections und Stile samt Löschungen (undefined = entfernen)
    for (const [table, entries] of Object.entries(planTables(plan))) setTableEntries(session.ydoc, table as "variables" | "variableCollections" | "styles", entries, LOCAL);
  }, LOCAL);
  session.undo.stopCapturing();
}

const CONTAINER = new Set<Node["type"]>(["frame", "component"]);

/** „Auto Layout anwenden“ für ausgewählte Frames: Richtung, Abstände und Reihenfolge aus der Anordnung */
export function autoLayoutOps(doc: MoqliDocument, children: Map<NodeId, Node[]>, ids: string[]): { ops: Op[]; skipped: number } {
  const ops: Op[] = [];
  let skipped = 0;
  for (const id of ids) {
    const n = doc.nodes[id];
    if (!n || !CONTAINER.has(n.type) || id.includes(";")) { skipped++; continue; }
    const kids = children.get(id) ?? [];
    const { autoLayout: inferred, order } = inferAutoLayout(n, kids);
    // wie in Figma: beide Achsen „Inhalt“ (Hug); Bildschirme mit Gerätefassung bleiben in Gerätegröße
    const parent = n.parentId ? doc.nodes[n.parentId] : undefined;
    const sizing = n.device && parent?.type === "page" ? "fixed" as const : "hug" as const;
    const autoLayout = { ...inferred, primarySizing: sizing, counterSizing: sizing };
    ops.push({ op: "update", id, props: { autoLayout } });
    // Reihenfolge im Fluss = Lage auf der Fläche
    const current = kids.filter((k) => order.includes(k.id)).map((k) => k.id);
    if (order.some((o, i) => current[i] !== o)) order.forEach((child, i) => ops.push({ op: "move", id: child, parent: id, index: i }));
  }
  return { ops, skipped };
}

/**
 * Leerer Frame für „Oberfläche aus Komponenten bauen …“ ohne Auswahl: rechts neben dem sichtbaren Inhalt der Seite
 * (120 px Abstand, oben bündig), weiß, mit vertikalem Auto Layout, damit das Modell nur noch befüllen muss.
 */
export function generateFrameOps(children: Map<NodeId, Node[]>, pageId: NodeId, prompt: string): Op[] {
  const top = (children.get(pageId) ?? []).filter((n) => n.visible);
  const x = top.length ? Math.round(Math.max(...top.map((n) => n.transform[4] + n.size.x)) + 120) : 0;
  const y = top.length ? Math.round(Math.min(...top.map((n) => n.transform[5]))) : 0;
  const words = prompt.trim().replace(/\s+/g, " ");
  const name = words.length > 40 ? `${words.slice(0, 39).trimEnd()}…` : words || "Oberfläche";
  return [{
    op: "create", ref: "frame", type: "frame", parent: pageId,
    props: {
      name, x, y, width: 400, height: 560, fill: "#ffffff", cornerRadius: 12, clipsContent: true,
      autoLayout: { direction: "vertical", spacing: 16, padding: 32, primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "fixed" },
    },
  }];
}
