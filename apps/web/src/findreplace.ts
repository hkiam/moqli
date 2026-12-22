/**
 * Suchen und Ersetzen (Texte und Ebenennamen), Stapel-Umbenennen mit Mustern und „Gleiche auswählen“.
 * Reine Funktionen über dem Dokument; der Editor schreibt die Ergebnisse als Befehle (ein Rückgängig-Schritt).
 *
 * Muster beim Umbenennen: {name} bisheriger Name, {n} laufende Nummer (ab 1), {nn}/{nnn} mit führenden Nullen,
 * {parent} Name der Elternebene, {type} Ebenentyp, {w}/{h} Größe. So entstehen sprechende Namen, die der
 * Code-Export als Bezeichner nutzt (z. B. „Karte/{parent}/{nn}“).
 */
import { descendants, type MoqliDocument, type Node, type NodeId } from "@moqli/model";

// Suchen und Ersetzen liegen im Modell (gleiche Funktionen im Server für alle Seiten großer Dateien, docs/19)
export { applyNamePattern, descendants, findInPages, findMatches, findPattern, replaceOps, type FindHit, type FindOptions, type FindTarget, type ReplaceChange } from "@moqli/model";

// ---------- Gleiche auswählen ----------

export type SameBy = "fill" | "stroke" | "effect" | "font" | "component" | "type" | "all";
export const SAME_BY: [SameBy, string][] = [
  ["all", "Gleiche Eigenschaften"], ["fill", "Gleiche Füllung"], ["stroke", "Gleiche Kontur"], ["effect", "Gleiche Effekte"],
  ["font", "Gleiche Schrift"], ["component", "Gleiche Komponente"], ["type", "Gleicher Ebenentyp"],
];

const visibleFills = (n: Node) => JSON.stringify((n.fills ?? []).filter((p) => p.visible).map((p) => ({ ...p, opacity: Math.round(p.opacity * 1000) })));
const strokeKey = (n: Node) => (n.stroke ? JSON.stringify({ p: n.stroke.paints.filter((p) => p.visible), w: n.stroke.weight, a: n.stroke.align, d: n.stroke.dashes ?? null }) : "");
const fontKey = (n: Node) => {
  const s = n.text?.style;
  return s ? JSON.stringify([s.fontFamily, s.fontStyle, s.fontSize, s.lineHeight ?? null, s.letterSpacing ?? null]) : "";
};

function keyOf(n: Node, by: SameBy): string | undefined {
  switch (by) {
    case "fill": return n.fills?.some((p) => p.visible) ? (n.styleRefs?.fill ? `style:${n.styleRefs?.fill}` : visibleFills(n)) : undefined;
    case "stroke": return n.stroke ? (n.styleRefs?.stroke ? `style:${n.styleRefs?.stroke}` : strokeKey(n)) : undefined;
    case "effect": return n.effects?.length ? (n.styleRefs?.effect ? `style:${n.styleRefs?.effect}` : JSON.stringify(n.effects)) : undefined;
    case "font": return n.type === "text" ? (n.styleRefs?.text ? `style:${n.styleRefs?.text}` : fontKey(n)) : undefined;
    case "component": return n.type === "instance" ? n.component?.componentId : n.type === "component" ? n.id : undefined;
    case "type": return n.type;
    case "all": return JSON.stringify([n.type, visibleFills(n), strokeKey(n), JSON.stringify(n.effects ?? []), fontKey(n), n.cornerRadius ?? 0, n.type === "instance" ? n.component?.componentId : null]);
  }
}

/** Ebenen der Seite mit denselben Merkmalen wie die Vorlagen (ohne Inhalte von Instanzen) */
export function selectSame(doc: MoqliDocument, children: Map<NodeId, Node[]>, pageId: NodeId, seeds: NodeId[], by: SameBy): NodeId[] {
  const keys = new Set(seeds.map((id) => doc.nodes[id]).filter((n): n is Node => !!n).map((n) => keyOf(n, by)).filter((k): k is string => !!k));
  if (!keys.size) return [];
  return descendants(doc, children, [pageId]).filter((n) => { const k = keyOf(n, by); return !!k && keys.has(k); }).map((n) => n.id);
}
