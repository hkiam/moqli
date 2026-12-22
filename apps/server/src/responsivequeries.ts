/**
 * Responsives Design über REST (/api/q/<name>) und MCP: Breakpoints als Mode „Breite“ anlegen, Werte einer Ebene je
 * Breakpoint setzen (als Variablen dieser Collection, gebunden an die Ebene) und einen Frame in mehreren Breiten
 * prüfen. Arbeitet auf dem Live-Stand (auch ungespeicherte Änderungen aus dem Editor).
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  addPaths, affectedFilter, booleanBindingChanges, changedVariableEntries, breakpointCollections, breakpointDocument, breakpointList, clearBreakpointValue, createBreakpointCollection,
  numberBindingChanges, RESPONSIVE_FIELDS, responsiveValues, setBreakpointValue, setNodeFields, setTableEntries, updateNodes, withNodeFields, withTableEntries,
  type BreakpointEdit, type MoqliDocument, type Node, type NodeId, type ResponsiveField, type VariableCollection,
} from "@moqli/model";
import { loadLiveDocument } from "./livedocument.ts";
import { numberOrVisibilityBound } from "./bindingscope.ts";
import type { Query, QueryContext } from "./queries.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.uuid().describe("Datei-ID");
const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });
const bad = (msg: string) => Object.assign(new Error(msg), { statusCode: 400 });
const live = (ctx: QueryContext, id: string) => loadLiveDocument(ctx.docs, ctx.live, id);
const newId = () => randomUUID().slice(0, 13);
const field = z.enum(RESPONSIVE_FIELDS as [ResponsiveField, ...ResponsiveField[]]);

const describeCollection = (c: VariableCollection) => ({ id: c.id, name: c.name, defaultMode: c.modes.find((m) => m.id === (c.defaultModeId ?? c.modes[0]?.id))?.name, breakpoints: breakpointList(c) });

/** Collection „Breite“ wählen: per ID oder Name, sonst die erste */
function pick(doc: MoqliDocument, collection?: string): VariableCollection {
  const all = breakpointCollections(doc);
  const c = collection ? all.find((x) => x.id === collection || x.name === collection) : all[0];
  if (!c) throw notFound(collection ? `Breakpoint-Collection „${collection}“` : "Breakpoint-Collection (zuerst set_breakpoints)");
  return c;
}

/**
 * Änderung planen: Stand danach samt der gebundenen Werte des Standard-Modes, die nachziehen – auch auf anderen
 * Seiten, aber nur an Knoten, die an tatsächlich geänderte Variablen gebunden sind (Strang Y, `affectedFilter`).
 * `nodes` = geschriebene Knoten (seitenweise: welche Seiten geladen werden).
 */
function planEdit(doc: MoqliDocument, nodeId: string | undefined, e: BreakpointEdit): { next: MoqliDocument; changes: Record<NodeId, Partial<Node>>; nodes: NodeId[] } {
  const next: MoqliDocument = { ...doc };
  if (e.collections) next.variableCollections = withTableEntries(doc.variableCollections, e.collections);
  if (e.variables) next.variables = withTableEntries(doc.variables, e.variables);
  if (nodeId && e.node) next.nodes = { ...doc.nodes, [nodeId]: withNodeFields(doc.nodes[nodeId]!, e.node) };
  const vars = affectedFilter(next, changedVariableEntries(doc, next, { variables: Object.keys(e.variables ?? {}), collections: Object.keys(e.collections ?? {}) }));
  const changes = numberBindingChanges(next, undefined, vars);
  for (const [id, p] of Object.entries(booleanBindingChanges(next, undefined, vars))) changes[id] = { ...changes[id], ...p };
  const own = nodeId && e.node ? [nodeId] : [];
  if (!Object.keys(changes).length) return { next, changes, nodes: own };
  const nodes = { ...next.nodes };
  for (const [id, p] of Object.entries(changes)) if (nodes[id]) nodes[id] = withNodeFields(nodes[id]!, p);
  return { next: { ...next, nodes }, changes, nodes: [...own, ...Object.keys(changes)] };
}

/** Geplante Änderung schreiben (eine Transaktion) */
function writeEdit(ydoc: Parameters<typeof setTableEntries>[0], nodeId: string | undefined, e: BreakpointEdit, changes: Record<NodeId, Partial<Node>>) {
  ydoc.transact(() => {
    if (e.collections) setTableEntries(ydoc, "variableCollections", e.collections, "server");
    if (e.variables) setTableEntries(ydoc, "variables", e.variables, "server");
    if (nodeId && e.node) setNodeFields(ydoc, nodeId, e.node, "server");
    if (Object.keys(changes).length) updateNodes(ydoc, changes, "server");
  }, "server");
}

export const responsiveQueries = [
  define({
    name: "list_breakpoints",
    title: "Breakpoints einer Datei",
    description: "Collections mit Breakpoints (Mode „Breite“): Name und Mindestbreite je Breakpoint, Standard-Mode. Mit nodeId zusätzlich die Werte dieser Ebene, die sich je Breakpoint unterscheiden.",
    input: { fileId, nodeId: z.string().optional() },
    async run(ctx, { fileId, nodeId }) {
      // große Dateien: mit nodeId nur dessen Seite, sonst nur der Kopf (Collections) – docs/19 Phase 4, Strang S
      const doc = nodeId ? (await ctx.loadDocFor(fileId, [nodeId])).document : await ctx.live.filteredDocument(fileId, () => false, "none");
      const cols = breakpointCollections(doc);
      const out: Record<string, unknown> = { collections: cols.map(describeCollection) };
      if (nodeId) {
        const n = doc.nodes[nodeId];
        if (!n) throw notFound(`Knoten ${nodeId}`);
        out["values"] = cols.map((c) => ({ collection: c.name, fields: responsiveValues(doc, n, c.id).map((f) => ({ field: f.field, variableId: f.variableId, values: Object.fromEntries(c.modes.map((m) => [m.name, f.values[m.id]])) })) }));
      }
      return { json: out };
    },
  }),

  define({
    name: "set_breakpoints",
    title: "Breakpoints festlegen",
    description: "Legt eine Collection „Breite“ mit Breakpoints an oder ändert die vorhandene (bzw. die per collection oder name gewählte): Mindestbreiten und Namen. points: [{ name, minWidth }], der kleinste gilt ab 0. Vorhandene Breakpoints werden über den Namen zugeordnet; neue bekommen die Werte des Standard-Modes. designWidth wählt den Standard-Mode (Breite, in der der Entwurf gezeichnet ist). Braucht Scope write.",
    input: {
      fileId, collection: z.string().optional().describe("ID oder Name einer vorhandenen Breakpoint-Collection"),
      name: z.string().min(1).max(100).optional().describe("Name einer neuen Collection (Standard „Breite“)"),
      points: z.array(z.object({ name: z.string().min(1).max(60), minWidth: z.number().min(0).max(10000) })).min(1).max(12),
      designWidth: z.number().min(1).max(10000).optional(),
    },
    action: "write",
    async run(ctx, { fileId, collection, name, points, designWidth }) {
      if (new Set(points.map((p) => p.name)).size !== points.length) throw bad("Breakpoint-Namen müssen eindeutig sein");
      // seitenweise: planen gegen das ganze Dokument, schreiben nur Kopf und die Seiten nachgezogener Ebenen
      return { json: await ctx.live.changeScoped(ctx.principal, fileId, (doc) => {
        // ohne Angabe: die vorhandene Collection (gleichen Namens) ändern, sonst neu anlegen
        const existing = collection ? pick(doc, collection) : breakpointCollections(doc).find((c) => !name || c.name === name);
        let c: VariableCollection;
        let e: BreakpointEdit;
        if (!existing) {
          c = createBreakpointCollection(points, newId, { ...(name ? { name } : {}), ...(designWidth !== undefined ? { designWidth } : {}) });
          e = { collections: { [c.id]: c } };
        } else {
          const sorted = [...points].sort((a, b) => a.minWidth - b.minWidth);
          const modes = sorted.map((p) => existing.modes.find((m) => m.name === p.name) ?? { id: newId(), name: p.name });
          const breakpoints = Object.fromEntries(modes.map((m, i) => [m.id, i === 0 ? 0 : Math.round(sorted[i]!.minWidth)]));
          c = { ...existing, ...(name ? { name } : {}), modes, breakpoints };
          const def = existing.defaultModeId && modes.some((m) => m.id === existing.defaultModeId) ? existing.defaultModeId : modes[0]!.id;
          c.defaultModeId = designWidth !== undefined ? modes.reduce((best, m) => (breakpoints[m.id]! <= designWidth ? m.id : best), modes[0]!.id) : def;
          // neue Modes: Werte des bisherigen Standard-Modes; entfernte Modes: Werte entfernen
          const variables: Record<string, NonNullable<BreakpointEdit["variables"]>[string]> = {};
          const oldDef = existing.defaultModeId ?? existing.modes[0]?.id;
          for (const v of Object.values(doc.variables)) {
            if (v.collectionId !== c.id) continue;
            const vals = Object.fromEntries(modes.map((m) => [m.id, v.valuesByMode[m.id] ?? (oldDef ? v.valuesByMode[oldDef] : undefined)]));
            variables[v.id] = { ...v, valuesByMode: vals };
          }
          e = { collections: { [c.id]: c }, variables };
        }
        const pl = planEdit(doc, undefined, e);
        return { state: { e, changes: pl.changes, out: { collection: describeCollection(c) } }, nodes: pl.nodes };
      }, (ydoc, _doc, { e, changes, out }) => { writeEdit(ydoc, undefined, e, changes); return out; }, { read: { keep: numberOrVisibilityBound } }) };
    },
  }),

  define({
    name: "set_breakpoint_value",
    title: "Wert je Breakpoint setzen",
    description: "Setzt ein Feld einer Ebene für einen Breakpoint: visible (true/false), fontSize, lineHeight, letterSpacing, spacing, counterSpacing, padding*, width, height, radius, opacity (Prozent). Beim ersten Mal entsteht eine Variable „<ebene>/<feld>“ in der Breakpoint-Collection, die den bisherigen Wert in allen Breakpoints hat; gebunden an die Ebene. value null löst die Bindung (wieder für alle Breiten gleich). Nur Ebenen außerhalb von Instanzen (Komponenten selbst bearbeiten). Braucht Scope write.",
    input: {
      fileId, nodeId: z.string(), field,
      breakpoint: z.string().optional().describe("Name des Breakpoints (bei value null nicht nötig)"),
      value: z.union([z.number(), z.boolean(), z.null()]),
      collection: z.string().optional(),
    },
    action: "write",
    async run(ctx, { fileId, nodeId, field, breakpoint, value, collection }) {
      if (nodeId.includes(";")) throw bad("Ebene in einer Instanz – Werte je Breakpoint in der Komponente setzen");
      // Text am Standard-Breakpoint neu setzen (Schriften vorher laden)
      const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "read");
      // Schriften nur für die Seite der Ebene (gesetzt wird nur sie), große Dateien ohne das ganze Dokument
      const layouter = await ctx.fonts.checkLayouter(orgId, (await ctx.loadDocFor(fileId, [nodeId])).document);
      return { json: await ctx.live.changeScoped(ctx.principal, fileId, (doc) => {
        const c = pick(doc, collection);
        if (!doc.nodes[nodeId]) throw notFound(`Knoten ${nodeId}`);
        let e: BreakpointEdit | string;
        if (value === null) e = clearBreakpointValue(doc, nodeId, field, c.id);
        else {
          const m = c.modes.find((x) => x.name === breakpoint || x.id === breakpoint);
          if (!m) throw bad(`Breakpoint „${breakpoint ?? ""}“ gibt es nicht (${c.modes.map((x) => x.name).join(", ")})`);
          e = setBreakpointValue(doc, nodeId, field, c.id, m.id, value, newId);
        }
        if (typeof e === "string") throw bad(e);
        const n = doc.nodes[nodeId]!;
        let paths: Record<string, string> | undefined;
        if (e.node?.text) {
          const r = layouter({ ...n, ...e.node } as typeof n);
          if (r) { paths = r.paths; e.node = { ...e.node, size: r.size, derived: { ...n.derived, text: r.derived } }; }
        }
        const pl = planEdit(doc, nodeId, e);
        const after = pl.next;
        const vals = responsiveValues(after, after.nodes[nodeId]!, c.id).find((f) => f.field === field);
        const out = { field, ...(vals ? { variableId: vals.variableId, values: Object.fromEntries(c.modes.map((m) => [m.name, vals.values[m.id]])) } : { values: null }) };
        return { state: { e, paths, changes: pl.changes, out }, nodes: [nodeId, ...pl.nodes] };
      }, (ydoc, _doc, { e, paths, changes, out }) => {
        if (paths) addPaths(ydoc, paths, "server");
        writeEdit(ydoc, nodeId, e, changes);
        return out;
      }, { read: { pagesOf: [nodeId], keep: numberOrVisibilityBound } }) };
    },
  }),

  define({
    name: "check_breakpoints",
    title: "Frame in mehreren Breiten prüfen",
    description: "Rechnet einen Frame in mehreren Breiten nach (Constraints, Auto Layout, Textsatz, Werte des passenden Breakpoints) und meldet Überläufe, abgeschnittene Texte und fehlende Zeichen, die es in der Ausgangsbreite nicht gibt. Ohne widths: die Breakpoints der Datei (bzw. 375, 768, 1280).",
    input: { fileId, nodeId: z.string(), widths: z.array(z.number().min(40).max(10000)).max(8).optional(), limit: z.number().int().min(1).max(1000).default(200) },
    async run(ctx, { fileId, nodeId, widths, limit }) {
      if (nodeId.includes(";")) throw bad("Nur Frames außerhalb von Instanzen");
      const d = await live(ctx, fileId);
      const doc = d.document;
      const frame = doc.nodes[nodeId];
      if (!frame) throw notFound(`Knoten ${nodeId}`);
      const c = breakpointCollections(doc)[0];
      const list = widths ?? (c ? breakpointList(c).map((b, i, a) => (b.minWidth > 0 ? b.minWidth : Math.min(375, (a[i + 1]?.minWidth ?? 376) - 1))) : [375, 768, 1280]);
      const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "read");
      const layouter = await ctx.fonts.checkLayouter(orgId, doc);
      const own = Math.round(frame.size.x);
      const bp = breakpointDocument(doc, nodeId, [own, ...list.map(Math.round).filter((w) => w !== own)], layouter, d.children);
      return {
        json: {
          frames: bp?.frames.map((f) => ({
            width: f.width, height: Math.round(f.height), ...(f.modes ? { breakpoints: f.modes.map((m) => m.name) } : {}),
            issues: f.issues.slice(0, limit).map((i) => ({ kind: i.kind, address: i.address, name: i.name, box: i.box })), issueCount: f.issues.length,
          })),
        },
      };
    },
  }),
];
