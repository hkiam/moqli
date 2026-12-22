/**
 * Branches: semantischer Diff und Drei-Wege-Merge je Knoten und Eigenschaft.
 *
 * Ein Branch beginnt als Kopie der Hauptdatei (Basis). Beim Zusammenführen werden beide Seiten gegen die Basis
 * verglichen: Was nur eine Seite geändert hat, wird übernommen; ändern beide dieselbe Eigenschaft unterschiedlich,
 * ist das ein Konflikt, den die Person (oder der Agent) für eine Seite entscheidet. Tabellen (Variablen, Stile, …)
 * werden je Eintrag verglichen. `derived` (Geometrie-Caches) ist nie ein Konflikt: es folgt der Seite, deren
 * Änderung am Knoten übernommen wird.
 */
import * as Y from "yjs";
import type { MoqliDocument, Node, NodeId } from "./index.ts";
import { addPaths, deleteNodes, insertNodes, setNodeFields, setTableEntries } from "./crdt.ts";

export const MERGE_TABLES = ["variables", "variableCollections", "styles", "assets", "languages", "translations", "dataSources", "annotationCategories"] as const;
export type MergeTable = (typeof MERGE_TABLES)[number];

/** Felder, die beim Vergleich nur mitlaufen (Caches, Import-Rohdaten) */
const PASSIVE = new Set(["derived", "ext"]);
/** Felder, aus denen die Caches berechnet werden */
const GEOMETRY = new Set(["size", "vector", "cornerRadius", "cornerSmoothing", "text", "stroke", "type", "component", "autoLayout"]);

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const keysOf = (...objs: (object | undefined)[]) => [...new Set(objs.flatMap((o) => (o ? Object.keys(o) : [])))];
const tableOf = (doc: MoqliDocument, t: MergeTable) => ((doc as unknown as Record<string, Record<string, unknown> | undefined>)[t] ?? {});

/** Lesbare Bezeichnung einer Eigenschaft */
export const PROPERTY_LABEL: Record<string, string> = {
  name: "Name", parentId: "Ebene (Eltern)", position: "Reihenfolge", visible: "Sichtbarkeit", locked: "Sperre", opacity: "Deckkraft",
  blendMode: "Mischmodus", transform: "Position/Drehung", size: "Größe", fills: "Füllung", stroke: "Kontur", effects: "Effekte",
  cornerRadius: "Eckenradius", text: "Text", autoLayout: "Auto Layout", layoutChild: "Layout im Eltern", component: "Komponente/Instanz",
  prototype: "Prototyp", clipsContent: "Beschneiden", isMask: "Maske", bindings: "Variablen-Bindungen", constraints: "Constraints",
  vector: "Vektor", a11y: "Barrierefreiheit", dataBinding: "Datenbindung", textVariable: "Text aus Variable",
  docs: "Komponentenbeschreibung", guides: "Hilfslinien", exposed: "Verschachtelte Eigenschaften zeigen", cornerSmoothing: "Eckenglättung", layoutGrids: "Layout-Raster", constrainProportions: "Seitenverhältnis", adaptive: "Varianten je Größenklasse", motion: "Animation", versionGroup: "Gerätefassungen", sizeLimits: "Mindest- und Höchstmaße", detachedFrom: "Abgelöst von",
};

// ---------- Diff ----------

export interface NodeDiff {
  id: NodeId; name: string; type: Node["type"];
  change: "added" | "removed" | "changed";
  /** geänderte Eigenschaften (bei „changed“) */
  fields?: string[];
  /** oberster Frame und Seite (für die Übersicht) */
  frame: { id: NodeId; name: string } | null; page: { id: NodeId; name: string } | null;
}
export interface TableDiff { table: MergeTable; id: string; name: string; change: "added" | "removed" | "changed" }
export interface DocDiff { nodes: NodeDiff[]; tables: TableDiff[]; counts: { added: number; removed: number; changed: number; tables: number } }

function placeOf(doc: MoqliDocument, id: NodeId) {
  let frame: Node | undefined, page: Node | undefined;
  for (let n = doc.nodes[id], i = 0; n && i < 500; n = n.parentId ? doc.nodes[n.parentId] : undefined, i++) {
    const p = n.parentId ? doc.nodes[n.parentId] : undefined;
    if (p?.type === "page") { frame = n; page = p; break; }
    if (n.type === "page") { page = n; break; }
  }
  return { frame: frame ? { id: frame.id, name: frame.name } : null, page: page ? { id: page.id, name: page.name } : null };
}

/** Geänderte Felder eines Knotens (ohne Caches) */
export function changedFields(a: Node, b: Node): string[] {
  return keysOf(a, b).filter((k) => !PASSIVE.has(k) && !same((a as unknown as Record<string, unknown>)[k], (b as unknown as Record<string, unknown>)[k]));
}

const entryName = (t: MergeTable, id: string, v: unknown) => {
  const o = v as { name?: unknown } | undefined;
  return typeof o?.name === "string" ? o.name : t === "translations" ? id : id;
};

/** Was hat sich von `from` nach `to` geändert? */
export function diffDocuments(from: MoqliDocument, to: MoqliDocument): DocDiff {
  const nodes: NodeDiff[] = [];
  for (const id of keysOf(from.nodes, to.nodes)) {
    const a = from.nodes[id], b = to.nodes[id];
    if (a && b) {
      const fields = changedFields(a, b);
      if (fields.length) nodes.push({ id, name: b.name, type: b.type, change: "changed", fields, ...placeOf(to, id) });
    } else if (b) nodes.push({ id, name: b.name, type: b.type, change: "added", ...placeOf(to, id) });
    else if (a) nodes.push({ id, name: a.name, type: a.type, change: "removed", ...placeOf(from, id) });
  }
  const tables: TableDiff[] = [];
  for (const t of MERGE_TABLES) {
    const ta = tableOf(from, t), tb = tableOf(to, t);
    for (const id of keysOf(ta, tb)) {
      if (same(ta[id], tb[id])) continue;
      tables.push({ table: t, id, name: entryName(t, id, tb[id] ?? ta[id]), change: ta[id] === undefined ? "added" : tb[id] === undefined ? "removed" : "changed" });
    }
  }
  const count = (c: NodeDiff["change"]) => nodes.filter((n) => n.change === c).length;
  return { nodes, tables, counts: { added: count("added"), removed: count("removed"), changed: count("changed"), tables: tables.length } };
}

// ---------- Merge ----------

export type Side = "main" | "branch";

export interface MergeConflict {
  /** Schlüssel für die Entscheidung: node:<id>:<feld>, node:<id> (gelöscht ↔ geändert), table:<tabelle>:<id> */
  key: string;
  kind: "field" | "delete" | "table";
  nodeId?: NodeId; field?: string; table?: MergeTable; entryId?: string;
  name: string; label: string;
  main: unknown; branch: unknown;
  frame?: { id: NodeId; name: string } | null; page?: { id: NodeId; name: string } | null;
}

export interface MergeResult {
  doc: MoqliDocument;
  conflicts: MergeConflict[];
  /** Was aus dem Branch übernommen wurde */
  taken: { added: number; removed: number; changed: number; tables: number };
  /** nicht offene Konflikte (ohne Entscheidung) */
  unresolved: string[];
  /** Ebenen, die verworfen wurden, weil ihr Eltern-Knoten fehlt */
  dropped: NodeId[];
}

/**
 * Drei-Wege-Merge: `base` → `main` und `base` → `branch`. Konflikte werden nach `resolve` entschieden; ohne
 * Entscheidung gilt `fallback` (Standard: Hauptdatei) und der Konflikt steht in `unresolved`.
 */
export function mergeDocuments(base: MoqliDocument, main: MoqliDocument, branch: MoqliDocument, resolve: Record<string, Side> = {}, fallback: Side = "main"): MergeResult {
  const conflicts: MergeConflict[] = [];
  const unresolved: string[] = [];
  const pick = (key: string): Side => { const r = resolve[key]; if (!r) unresolved.push(key); return r ?? fallback; };
  const nodes: Record<NodeId, Node> = {};
  const taken = { added: 0, removed: 0, changed: 0, tables: 0 };

  for (const id of keysOf(base.nodes, main.nodes, branch.nodes)) {
    const o = base.nodes[id], m = main.nodes[id], b = branch.nodes[id];
    if (!o) {
      // neu: nur auf einer Seite (IDs sind eindeutig); auf beiden gleich → einmal
      if (m && b && !same(m, b)) {
        const key = `node:${id}`;
        conflicts.push({ key, kind: "delete", nodeId: id, name: b.name, label: "auf beiden Seiten neu angelegt", main: m, branch: b, ...placeOf(branch, id) });
        nodes[id] = pick(key) === "branch" ? b : m;
      } else if (m) nodes[id] = m;
      else if (b) { nodes[id] = b; taken.added++; }
      continue;
    }
    if (!m && !b) continue; // beidseitig gelöscht
    if (!m || !b) {
      // eine Seite hat gelöscht – Konflikt, wenn die andere geändert hat
      const kept = (m ?? b)!;
      const changed = changedFields(o, kept).length > 0;
      if (!changed) { if (!b) { taken.removed++; continue; } continue; }
      const key = `node:${id}`;
      conflicts.push({
        key, kind: "delete", nodeId: id, name: kept.name,
        label: !b ? "im Branch gelöscht, in der Hauptdatei geändert" : "in der Hauptdatei gelöscht, im Branch geändert",
        main: m ?? null, branch: b ?? null, ...placeOf(m ? main : branch, id),
      });
      const side = pick(key);
      const n = side === "main" ? m : b;
      if (n) { nodes[id] = n; if (side === "branch") taken.changed++; } else if (side === "branch") taken.removed++;
      continue;
    }
    // auf beiden Seiten vorhanden: je Feld
    const out: Record<string, unknown> = { ...m };
    let tookBranch = false, keepMainDerived = false;
    for (const k of keysOf(o, m, b)) {
      if (PASSIVE.has(k)) continue;
      const ov = (o as unknown as Record<string, unknown>)[k], mv = (m as unknown as Record<string, unknown>)[k], bv = (b as unknown as Record<string, unknown>)[k];
      const mChanged = !same(ov, mv), bChanged = !same(ov, bv);
      if (!bChanged) { if (mChanged && GEOMETRY.has(k)) keepMainDerived = true; continue; }
      if (!mChanged || same(mv, bv)) { if (bv === undefined) delete out[k]; else out[k] = bv; tookBranch = true; continue; }
      const key = `node:${id}:${k}`;
      conflicts.push({ key, kind: "field", nodeId: id, field: k, name: b.name, label: PROPERTY_LABEL[k] ?? k, main: mv, branch: bv, ...placeOf(branch, id) });
      if (pick(key) === "branch") { if (bv === undefined) delete out[k]; else out[k] = bv; tookBranch = true; } else if (GEOMETRY.has(k)) keepMainDerived = true;
    }
    // Caches folgen dem Branch, wenn von ihm etwas übernommen wurde und die Hauptdatei sie nicht selbst geändert hat
    for (const k of PASSIVE) {
      const ov = (o as unknown as Record<string, unknown>)[k], mv = (m as unknown as Record<string, unknown>)[k];
      const v = tookBranch && !keepMainDerived && same(ov, mv) ? (b as unknown as Record<string, unknown>)[k] : mv;
      if (v === undefined) delete out[k]; else out[k] = v;
    }
    if (tookBranch) taken.changed++;
    nodes[id] = out as unknown as Node;
  }

  // Verwaiste Ebenen (Eltern gelöscht) samt Nachfahren verwerfen
  const dropped: NodeId[] = [];
  const ok = new Map<NodeId, boolean>();
  const alive = (id: NodeId, depth = 0): boolean => {
    const known = ok.get(id);
    if (known !== undefined) return known;
    const n = nodes[id];
    const r = !!n && (n.parentId === null || (depth < 1000 && alive(n.parentId, depth + 1)));
    ok.set(id, r);
    return r;
  };
  for (const id of Object.keys(nodes)) if (!alive(id)) { dropped.push(id); delete nodes[id]; }

  // Tabellen je Eintrag
  const tables: Record<string, Record<string, unknown>> = {};
  for (const t of MERGE_TABLES) {
    const to = tableOf(base, t), tm = tableOf(main, t), tb = tableOf(branch, t);
    const out: Record<string, unknown> = { ...tm };
    for (const id of keysOf(to, tm, tb)) {
      const ov = to[id], mv = tm[id], bv = tb[id];
      const bChanged = !same(ov, bv), mChanged = !same(ov, mv);
      if (!bChanged || same(mv, bv)) continue;
      let take = !mChanged;
      if (mChanged) {
        const key = `table:${t}:${id}`;
        conflicts.push({ key, kind: "table", table: t, entryId: id, name: entryName(t, id, bv ?? mv ?? ov), label: TABLE_LABEL[t], main: mv ?? null, branch: bv ?? null });
        take = pick(key) === "branch";
      }
      if (take) { if (bv === undefined) delete out[id]; else out[id] = bv; taken.tables++; }
    }
    tables[t] = out;
  }

  const doc: MoqliDocument = { ...main, nodes, paths: { ...main.paths, ...branch.paths }, ...(tables as unknown as Partial<MoqliDocument>) };
  if (!Object.keys(tables.styles ?? {}).length && !main.styles) delete (doc as { styles?: unknown }).styles;
  return { doc, conflicts, taken, unresolved, dropped };
}

export const TABLE_LABEL: Record<MergeTable, string> = {
  variables: "Variable", variableCollections: "Variablen-Collection", styles: "Stil", assets: "Bild",
  languages: "Sprache", translations: "Übersetzung", dataSources: "Datenquelle", annotationCategories: "Annotationskategorie",
};

/**
 * Live-Dokument (Y.Doc mit Stand `current`) auf den Stand `target` bringen – als normale Änderungen, damit
 * verbundene Bearbeitende sie per Sync erhalten. Liefert die Zahl geänderter Knoten und Einträge.
 */
export function applyDocument(yd: Y.Doc, current: MoqliDocument, target: MoqliDocument, origin: unknown = "server"): { nodes: number; tables: number } {
  let nodes = 0, tables = 0;
  yd.transact(() => {
    const fresh = Object.keys(target.paths).filter((k) => current.paths[k] === undefined);
    if (fresh.length) addPaths(yd, Object.fromEntries(fresh.map((k) => [k, target.paths[k]!])), origin);
    const added: Node[] = [];
    for (const [id, n] of Object.entries(target.nodes)) {
      const c = current.nodes[id];
      if (!c) { added.push(n); continue; }
      const patch: Record<string, unknown> = {};
      for (const k of keysOf(c, n)) {
        const v = (n as unknown as Record<string, unknown>)[k];
        if (!same((c as unknown as Record<string, unknown>)[k], v)) patch[k] = v;
      }
      if (Object.keys(patch).length) { setNodeFields(yd, id, patch as Partial<Node>, origin); nodes++; }
    }
    if (added.length) { insertNodes(yd, added, origin); nodes += added.length; }
    const removed = Object.keys(current.nodes).filter((id) => !target.nodes[id]);
    if (removed.length) { deleteNodes(yd, current, removed, origin); nodes += removed.length; }
    for (const t of MERGE_TABLES) {
      const a = tableOf(current, t), b = tableOf(target, t);
      const patch: Record<string, unknown> = {};
      for (const id of keysOf(a, b)) if (!same(a[id], b[id])) patch[id] = b[id];
      if (Object.keys(patch).length) { setTableEntries(yd, t, patch, origin); tables += Object.keys(patch).length; }
    }
  }, origin);
  return { nodes, tables };
}
