/**
 * Dateiweite Funktionen für seitenweise geöffnete große Dateien (docs/19, Strang M): dieselben reinen Funktionen
 * laufen im Browser (kleine Dateien, geladene Seiten) und im Server (alle Seiten, Live-Stand bzw. gespeicherter Stand).
 *
 * - **Ersetzen:** Befehle aus Suchtreffern (Texte, Ebenennamen mit Mustern {name}, {n}, {nn} …) – `replaceOps`.
 * - **Export:** markierte Ebenen (Export-Einstellungen, Slices) eines aufgelösten Teilbaums bzw. einer Seite –
 *   `markedAssets`, `pageExportMarks`.
 * - **Bildschirme (Strang Q):** oberste Frames einer Seite als Ziele für Prototyp-Navigation und Usability-Tests –
 *   `pageFrames`.
 * - **Musterquellen (Strang Q):** mögliche Quellen für Musterfüllungen und ihre Verwendung – `patternSourceList`,
 *   `pagePatternSources`, `patternUses`.
 */
import { multiply, type ExportSetting, type Matrix, type MoqliDocument, type Node, type NodeId, type OverlaySettings } from "./index.ts";
import { resolveTree, type ResolvedNode } from "./resolve.ts";
import type { Op } from "./ops.ts";
import { findMatches, findPattern, type FindOptions } from "./filequeries.ts";

// ---------- Ersetzen ----------

/** Muster einsetzen: {name}, {n}, {nn}, {nnn}, {parent}, {type}, {w}, {h} */
export function applyNamePattern(pattern: string, n: Node, index: number, doc: MoqliDocument): string {
  const parent = n.parentId ? doc.nodes[n.parentId] : undefined;
  return pattern.replace(/\{(name|n+|parent|type|w|h)\}/g, (_, k: string) => {
    if (k === "name") return n.name;
    if (k === "parent") return parent && parent.type !== "page" ? parent.name : "";
    if (k === "type") return n.type;
    if (k === "w") return String(Math.round(n.size.x));
    if (k === "h") return String(Math.round(n.size.y));
    return String(index + 1).padStart(k.length, "0");
  });
}

/** Eine Ersetzung: Ebene, Feld, alter und neuer Wert (für Rückgängig auf dem Server) */
export interface ReplaceChange { id: NodeId; field: "name" | "text"; from: string; to: string }

/**
 * Ersetzen als Befehle: Texte (`text`) bzw. Namen (`name`). Bei Namen gelten die Muster auch in der Ersetzung; mit
 * leerer Suche wird der ganze Name durch das Muster ersetzt (Stapel-Umbenennen der Auswahl). `changes` nennt je
 * Ebene alten und neuen Wert.
 */
export function replaceOps(doc: MoqliDocument, children: Map<NodeId, Node[]>, roots: NodeId[], o: FindOptions, replacement: string, onlyIds?: NodeId[]): { ops: Op[]; count: number; changes: ReplaceChange[] } {
  const ops: Op[] = [];
  const changes: ReplaceChange[] = [];
  let count = 0;
  if (o.target === "names" && !o.query) {
    const list = (onlyIds ?? roots).map((id) => doc.nodes[id]).filter((n): n is Node => !!n && n.type !== "page");
    list.forEach((n, i) => {
      const name = applyNamePattern(replacement, n, i, doc).trim();
      if (name && name !== n.name) { ops.push({ op: "update", id: n.id, props: { name } }); changes.push({ id: n.id, field: "name", from: n.name, to: name }); count++; }
    });
    return { ops, count, changes };
  }
  const re = findPattern(o);
  if (!re) return { ops, count, changes };
  const only = onlyIds ? new Set(onlyIds) : undefined;
  let i = 0;
  for (const h of findMatches(doc, children, roots, o)) {
    if (only && !only.has(h.id)) continue;
    const n = doc.nodes[h.id]!;
    const rep = o.target === "names" ? applyNamePattern(replacement, n, i, doc) : replacement;
    // Ersetzung wörtlich ($ nicht als Rückverweis), bei regulären Ausdrücken mit $1 …
    const next = o.regex ? h.value.replace(re, rep) : h.value.replace(re, () => rep);
    i++;
    if (next === h.value) continue;
    count += h.ranges.length;
    const field = o.target === "names" ? "name" : "text";
    ops.push({ op: "update", id: h.id, props: field === "name" ? { name: next } : { text: next } });
    changes.push({ id: h.id, field, from: h.value, to: next });
  }
  return { ops, count, changes };
}

/**
 * Gespeicherte Ersetzungen erneut anwenden (Rückgängig/Wiederholen): nur Ebenen, deren Feld noch den erwarteten Wert
 * hat (`from`) – was inzwischen jemand anders geändert hat, bleibt unberührt und wird gezählt.
 */
export function reapplyChanges(doc: MoqliDocument, changes: ReplaceChange[]): { ops: Op[]; applied: ReplaceChange[]; skipped: number } {
  const ops: Op[] = [];
  const applied: ReplaceChange[] = [];
  let skipped = 0;
  for (const c of changes) {
    const n = doc.nodes[c.id];
    const now = !n ? undefined : c.field === "name" ? n.name : n.type === "text" ? n.text?.characters : undefined;
    if (now !== c.from) { skipped++; continue; }
    ops.push({ op: "update", id: c.id, props: c.field === "name" ? { name: c.to } : { text: c.to } });
    applied.push(c);
  }
  return { ops, applied, skipped };
}

// ---------- Export ----------

export const DEFAULT_EXPORT: ExportSetting = { format: "png", constraint: { type: "scale", value: 1 }, suffix: "" };

export interface MarkedAsset { resolved: ResolvedNode; world: Matrix; settings: ExportSetting[] }

/** Alle Ebenen mit Export-Einstellungen unterhalb (inklusive) eines Knotens; Slices auch ohne (1x PNG) */
export function markedAssets(root: ResolvedNode, rootWorld: Matrix): MarkedAsset[] {
  const out: MarkedAsset[] = [];
  const walk = (r: ResolvedNode, world: Matrix) => {
    if (r.node.exportSettings?.length) out.push({ resolved: r, world, settings: r.node.exportSettings });
    else if (r.node.type === "slice") out.push({ resolved: r, world, settings: [{ ...DEFAULT_EXPORT }] });
    for (const c of r.children) walk(c, multiply(world, c.node.transform));
  };
  walk(root, rootWorld);
  return out;
}

/** Markierte Ebene einer Seite, schmal (Liste im Export-Dialog für nicht geladene Seiten) */
export interface ExportMark { address: string; name: string; type: Node["type"]; settings: ExportSetting[]; w: number; h: number }

/** Markierte Ebenen einer Seite in Ebenenreihenfolge (oberste unsichtbare Ebenen ausgenommen, wie im Export-Dialog) */
export function pageExportMarks(doc: MoqliDocument, children: Map<NodeId, Node[]>, pageId: NodeId): ExportMark[] {
  const out: ExportMark[] = [];
  for (const top of children.get(pageId) ?? []) {
    if (top.visible === false) continue;
    const tree = resolveTree(doc, top.id, { children });
    if (!tree) continue;
    for (const a of markedAssets(tree, top.transform)) {
      const n = a.resolved.node;
      out.push({ address: a.resolved.address, name: n.name, type: n.type, settings: a.settings, w: n.size.x, h: n.size.y });
    }
  }
  return out;
}

// ---------- Bildschirme (Ziele für Prototyp und Usability-Tests) ----------

/** Ebenenarten, die als Bildschirm (oberste Ebene einer Seite) Ziel einer Navigation sein können */
export const NAV_SCREEN_TYPES: readonly Node["type"][] = ["frame", "component", "instance", "section"];

/** Oberster Frame einer Seite, schmal (Auswahllisten für nicht geladene Seiten) */
export interface FrameEntry {
  id: NodeId; name: string; type: Node["type"];
  x: number; y: number; w: number; h: number;
  /** Overlay-Einstellungen des Bildschirms (gelten für „Overlay öffnen“ ohne eigene Angaben) */
  overlay?: OverlaySettings;
}

/** Oberste Bildschirme einer Seite in Ebenenreihenfolge (`top` = Kinder der Seite) */
export function pageFrames(top: Iterable<Node>): FrameEntry[] {
  const out: FrameEntry[] = [];
  for (const n of top) {
    if (!NAV_SCREEN_TYPES.includes(n.type)) continue;
    out.push({ id: n.id, name: n.name, type: n.type, x: n.transform[4], y: n.transform[5], w: n.size.x, h: n.size.y, ...(n.prototype?.overlay ? { overlay: n.prototype.overlay } : {}) });
  }
  return out;
}

// ---------- Musterquellen ----------

/** Mögliche Quelle einer Musterfüllung: Komponente (ohne Sets) oder kleinere Ebene direkt auf der Seite */
export interface PatternSourceEntry { id: NodeId; name: string }

/** größte Kantenlänge einer Ebene direkt auf der Seite, die als Musterquelle angeboten wird (keine Bildschirme) */
export const PATTERN_SOURCE_MAX = 400;

const isPatternSource = (n: Node, onPage: boolean) =>
  n.type === "component" || (onPage && n.type !== "component-set" && n.type !== "section" && n.type !== "page" && n.size.x <= PATTERN_SOURCE_MAX && n.size.y <= PATTERN_SOURCE_MAX);
const sourceName = (n: Node, get: (id: NodeId) => Node | undefined) => {
  const set = n.type === "component" && n.parentId ? get(n.parentId) : undefined;
  return set?.type === "component-set" ? `${set.name} / ${n.name}` : n.name;
};

/** Musterquellen einer Seite (`nodes`: Knoten der Seite, Varianten finden ihr Set darin) */
export function pagePatternSources(nodes: Record<NodeId, Node>, pageId: NodeId): PatternSourceEntry[] {
  const out: PatternSourceEntry[] = [];
  for (const n of Object.values(nodes)) if (n.id !== pageId && isPatternSource(n, n.parentId === pageId)) out.push({ id: n.id, name: sourceName(n, (id) => nodes[id]) });
  return out;
}

/** Musterquellen eines (Teil-)Dokuments mit Seitenname, nach Namen sortiert */
export function patternSourceList(doc: Pick<MoqliDocument, "nodes">): (PatternSourceEntry & { page: string; pageId?: NodeId })[] {
  const d = doc.nodes;
  const pageOf = (id: NodeId): Node | undefined => { let n = d[id]; for (let i = 0; n && i < 1000; i++) { if (n.type === "page") return n; n = n.parentId ? d[n.parentId] : undefined; } return undefined; };
  const out: (PatternSourceEntry & { page: string; pageId?: NodeId })[] = [];
  for (const n of Object.values(d)) {
    const parent = n.parentId ? d[n.parentId] : undefined;
    const onPage = parent?.type === "page";
    if (!isPatternSource(n, onPage)) continue;
    const page = onPage ? parent : pageOf(n.id);
    out.push({ id: n.id, name: sourceName(n, (id) => d[id]), page: page?.name ?? "", ...(page ? { pageId: page.id } : {}) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Wie viele Ebenen eine Quelle als Musterfüllung (Füllung oder Kontur) verwenden */
export function patternUses(nodes: Iterable<Node>): Record<NodeId, number> {
  const out: Record<NodeId, number> = {};
  for (const n of nodes) {
    const used = new Set<NodeId>();
    for (const p of n.fills) if (p.type === "pattern") used.add(p.sourceId);
    for (const p of n.stroke?.paints ?? []) if (p.type === "pattern") used.add(p.sourceId);
    for (const id of used) out[id] = (out[id] ?? 0) + 1;
  }
  return out;
}
