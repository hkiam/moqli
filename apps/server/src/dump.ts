/**
 * Rohdump und Feldvergleich (für Agenten, die einen Stand sichern und später vergleichen):
 *
 *   - `buildDump` – Knoten eines Teilbaums (oder der ganzen Datei) in Vorordnung als flache Liste, dazu Variablen,
 *     Collections, Stile und (Live-Stand) Annotationen. Optional mit aufgelösten Instanz-Kindern (Adresse als `id`).
 *   - `diffSides` – zwei Stände (Version, Live-Stand, gespeicherter Schnappschuss oder ein Dump des Agenten)
 *     Feld für Feld: neue, entfallene und geänderte Knoten mit Aspekten, Variablen, Stile, Annotationen.
 *
 * Weitere Aspekte (z. B. Prototyp-Details) hängen sich über `registerDiffAspect` ein.
 */
import { buildChildIndex, resolveTree, type MoqliDocument, type Node, type NodeId, type ResolvedNode } from "@moqli/model";
import { CLIENT_EXT } from "./documents.ts";

export const DUMP_FORMAT = "moqli-dump";
export const DUMP_FORMAT_VERSION = 1;
/** Höchstzahl Einträge beim Auflösen von Instanzen (sonst Umfang mit nodeId eingrenzen) */
export const MAX_RESOLVED = 400_000;

export type DumpEntry = Record<string, unknown> & { id: string; parentId: string | null; type: string; name: string };

export interface DumpOptions {
  /** Kinder von Instanzen aufgelöst mitliefern (id = Adresse „instanz;pfad“, `_resolved: true`, `_sourceId`) */
  resolveInstances?: boolean;
  /** abgeleitete Caches (`derived`: Geometrie, Glyphen) mitliefern */
  derived?: boolean;
  /** alle Rohdaten: volle `ext.figma`, dazu Pfadtabelle, Assets und weitere Dokumenttabellen */
  raw?: boolean;
  /** nur diese Felder je Knoten (id, parentId, type und name sind immer dabei) */
  fields?: string[];
}

export interface DumpAnnotation { id: string; kind: string; address: string; name: string | null; text: string; properties: Record<string, string>; measureTo: string | null; category: string | null }

export interface Dump {
  format: typeof DUMP_FORMAT;
  formatVersion: number;
  fileId: string;
  fileName: string;
  source: { kind: "live" | "version" | "snapshot"; version: number; dirty: boolean; stamp: string };
  createdAt: string;
  /** Wurzel des Umfangs (Knoten, Seite oder Dokument) */
  rootId: string;
  documentRootId: string;
  options: { resolveInstances: boolean; derived: boolean; raw: boolean; fields: string[] | null };
  nodeCount: number;
  nodes: DumpEntry[];
  variables: MoqliDocument["variables"];
  variableCollections: MoqliDocument["variableCollections"];
  styles: NonNullable<MoqliDocument["styles"]>;
  /** Annotationen (nicht versioniert: immer der aktuelle Stand) */
  annotations?: DumpAnnotation[];
  /** nur mit raw */
  tables?: Partial<Pick<MoqliDocument, "paths" | "assets" | "languages" | "translations" | "dataSources" | "annotationCategories" | "colorProfile" | "source">>;
  /** Schnappschuss-ID, wenn gespeichert */
  snapshotId?: string;
}

export interface Collected { address: string; parent: string | null; node: Node; resolved: boolean }

const collectCache = new WeakMap<MoqliDocument, Map<string, Collected[]>>();

/** Knoten des Umfangs in Vorordnung (zwischengespeichert je Dokumentobjekt) */
export function collectEntries(doc: MoqliDocument, children: Map<NodeId, Node[]>, rootId: string, resolveInstances: boolean): Collected[] {
  let byDoc = collectCache.get(doc);
  if (!byDoc) { byDoc = new Map(); collectCache.set(doc, byDoc); }
  const key = `${rootId}|${resolveInstances ? 1 : 0}`;
  const hit = byDoc.get(key);
  if (hit) return hit;
  const out: Collected[] = [];
  const root = doc.nodes[rootId];
  if (resolveInstances) {
    // Seitenweise, damit sehr große Dateien nicht in einem Stück aufgelöst werden müssen
    const visit = (r: ResolvedNode, parent: string | null) => {
      if (out.length >= MAX_RESOLVED) throw Object.assign(new Error(`Mit aufgelösten Instanzen mehr als ${MAX_RESOLVED} Einträge – Umfang mit nodeId bzw. pageId eingrenzen`), { statusCode: 413 });
      out.push({ address: r.address, parent, node: r.node, resolved: r.address.includes(";") });
      for (const c of r.children) visit(c, r.address);
    };
    if (root) {
      const tops = root.type === "document" ? [root, ...(children.get(root.id) ?? [])] : [root];
      for (const t of tops) {
        if (t.type === "document") { out.push({ address: t.id, parent: null, node: t, resolved: false }); continue; }
        const r = resolveTree(doc, t.id, { children, includeHidden: true, maxDepth: 256 });
        if (r) visit(r, t.parentId);
      }
    }
  } else if (root) {
    const stack: Node[] = [root];
    while (stack.length) {
      const n = stack.pop()!;
      out.push({ address: n.id, parent: n.parentId, node: n, resolved: false });
      const kids = children.get(n.id);
      if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
    }
  }
  byDoc.set(key, out);
  while (byDoc.size > 6) byDoc.delete(byDoc.keys().next().value!);
  return out;
}

/** Knoten für den Dump: ohne Caches, `ext.figma` auf die Schlüssel reduziert, die auch der Browser bekommt */
export function dumpNode(c: Collected, o: DumpOptions): DumpEntry {
  const n = c.node;
  const { derived, ext, ...rest } = n;
  let e: Record<string, unknown> = { ...rest, id: c.address, parentId: c.parent };
  if (c.resolved) { e["_resolved"] = true; e["_sourceId"] = n.id; }
  if (o.derived && derived) e["derived"] = derived;
  if (ext) {
    if (o.raw) e["ext"] = ext;
    else {
      const f = ext.figma;
      const keep = f ? Object.fromEntries(CLIENT_EXT.filter((k) => f[k] !== undefined).map((k) => [k, f[k]])) : {};
      const others = Object.fromEntries(Object.entries(ext).filter(([k]) => k !== "figma"));
      const x = { ...others, ...(Object.keys(keep).length ? { figma: keep } : {}) };
      if (Object.keys(x).length) e["ext"] = x;
    }
  }
  if (o.fields?.length) {
    const want = new Set(["id", "parentId", "type", "name", "_resolved", "_sourceId", ...o.fields]);
    e = Object.fromEntries(Object.entries(e).filter(([k]) => want.has(k)));
  }
  return e as DumpEntry;
}

export function buildDump(args: {
  fileId: string; fileName: string; doc: MoqliDocument; children: Map<NodeId, Node[]>; rootId?: string | undefined;
  source: Dump["source"]; options: DumpOptions; annotations?: DumpAnnotation[] | undefined;
}): Dump {
  const { doc, options: o } = args;
  const rootId = args.rootId ?? doc.rootId;
  const nodes = collectEntries(doc, args.children, rootId, !!o.resolveInstances).map((c) => dumpNode(c, o));
  return {
    format: DUMP_FORMAT, formatVersion: DUMP_FORMAT_VERSION,
    fileId: args.fileId, fileName: args.fileName, source: args.source, createdAt: new Date().toISOString(),
    rootId, documentRootId: doc.rootId,
    options: { resolveInstances: !!o.resolveInstances, derived: !!o.derived, raw: !!o.raw, fields: o.fields?.length ? o.fields : null },
    nodeCount: nodes.length, nodes,
    variables: doc.variables, variableCollections: doc.variableCollections, styles: doc.styles ?? {},
    ...(args.annotations ? { annotations: args.annotations } : {}),
    ...(o.raw ? { tables: rawTables(doc) } : {}),
  };
}

/** Dokumenttabellen außer Knoten, Variablen und Stilen (für raw) */
export const rawTables = (doc: MoqliDocument): NonNullable<Dump["tables"]> => ({ paths: doc.paths, assets: doc.assets, ...pick(doc, ["languages", "translations", "dataSources", "annotationCategories", "colorProfile", "source"]) });

const pick = <T extends object, K extends keyof T>(o: T, keys: K[]): Partial<Pick<T, K>> => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) as Partial<Pick<T, K>>;

/** Prüft grob, ob ein Objekt ein Moqli-Dump ist, und liefert eine Fehlermeldung sonst */
export function checkDump(x: unknown): string | undefined {
  if (!x || typeof x !== "object") return "Dump fehlt oder ist kein Objekt";
  const d = x as Partial<Dump>;
  if (d.format !== DUMP_FORMAT) return `Kein Moqli-Dump (format muss „${DUMP_FORMAT}“ sein – aus get_dump bzw. GET /api/files/<id>/dump)`;
  if (!Array.isArray(d.nodes)) return "Dump ohne nodes-Liste";
  if (d.nodes.length < (d.nodeCount ?? 0)) return `Dump unvollständig: ${d.nodes.length} von ${d.nodeCount} Knoten – alle Abschnitte zusammenfügen oder den Schnappschuss (keep) nutzen`;
  return undefined;
}

// ---------------------------------------------------------------- Vergleich

/** Aspekt eines Vergleichs: welche Felder dazugehören, optional ein Detail je geändertem Knoten */
export interface DiffAspect {
  name: string;
  fields: string[];
  /** Zusatzangaben je geändertem Knoten (z. B. Prototyp: welche Interaktion) */
  detail?(before: DumpEntry, after: DumpEntry): unknown;
}

/** Einhängepunkt: eingebaute Aspekte; weitere mit registerDiffAspect */
export const diffAspects: DiffAspect[] = [
  { name: "geometry", fields: ["transform", "size", "cornerRadius", "cornerSmoothing", "layoutChild", "sizeLimits", "editPath", "constraints"] },
  { name: "style", fields: ["fills", "stroke", "effects", "opacity", "blendMode", "styleRefs", "bindings", "layoutGrids", "clipsContent", "isMask", "background", "visibleVariable"] },
  { name: "text", fields: ["text"] },
  { name: "structure", fields: ["parentId", "position", "visible", "locked", "autoLayout", "type"] },
  { name: "component", fields: ["component", "componentProps", "propRefs", "library", "detachedFrom"] },
  { name: "prototype", fields: ["prototype"] },
  { name: "name", fields: ["name"] },
];

/** Aspekt ergänzen oder gleichnamigen ersetzen (z. B. Prototyp-Vergleich mit Details) */
export function registerDiffAspect(a: DiffAspect) {
  const i = diffAspects.findIndex((x) => x.name === a.name);
  if (i >= 0) diffAspects[i] = a; else diffAspects.push(a);
}

const aspectOf = (field: string) => diffAspects.find((a) => a.fields.includes(field.split(".")[0]!))?.name ?? "other";

/** Tiefer Vergleich ohne Rücksicht auf die Reihenfolge von Objektschlüsseln; undefined = fehlt */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    if (a.length !== bb.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], bb[i])) return false;
    return true;
  }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>;
  for (const k in ao) if (ao[k] !== undefined && !deepEqual(ao[k], bo[k])) return false;
  for (const k in bo) if (bo[k] !== undefined && ao[k] === undefined) return false;
  return true;
}

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Felder, die eine Ebene tiefer aufgeschlüsselt werden (text.characters statt text) */
const SPLIT = new Set(["text", "autoLayout", "layoutChild", "component", "stroke", "bindings", "ext", "sizeLimits", "size"]);

const VALUE_LIMIT = 2000;
/** Wert für die Antwort: lange Werte gekürzt */
export function shortValue(v: unknown): unknown {
  if (v === undefined) return null;
  const s = JSON.stringify(v);
  if (s === undefined || s.length <= VALUE_LIMIT) return v;
  return { gekuerzt: true, laenge: s.length, json: `${s.slice(0, VALUE_LIMIT)}…` };
}

export interface FieldChange { field: string; before?: unknown; after?: unknown }

/** Geänderte Felder zweier Einträge (Pfadnamen wie „text.characters“) */
export function fieldChanges(a: Record<string, unknown>, b: Record<string, unknown>, o: { values?: boolean; only?: Set<string> | undefined; ignore?: Set<string> | undefined }): FieldChange[] {
  const out: FieldChange[] = [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (k === "id" || k === "_resolved" || k === "_sourceId") continue;
    if (o.only && !o.only.has(k)) continue;
    if (o.ignore?.has(k)) continue;
    const va = a[k], vb = b[k];
    if (deepEqual(va, vb)) continue;
    if (SPLIT.has(k) && isPlain(va) && isPlain(vb)) {
      for (const s of new Set([...Object.keys(va), ...Object.keys(vb)])) {
        if (o.ignore?.has(`${k}.${s}`) || deepEqual(va[s], vb[s])) continue;
        out.push(o.values ? { field: `${k}.${s}`, before: shortValue(va[s]), after: shortValue(vb[s]) } : { field: `${k}.${s}` });
      }
    } else out.push(o.values ? { field: k, before: shortValue(va), after: shortValue(vb) } : { field: k });
  }
  return out;
}

/** Komponenten-Eigenschaftsdefinitionen nach Prop-ID */
export function diffPropDefs(a: unknown, b: unknown, values: boolean) {
  const list = (x: unknown) => new Map((Array.isArray(x) ? x as { id: string; name?: string; type?: string }[] : []).map((p) => [p.id, p]));
  const pa = list(a), pb = list(b);
  const brief = (p: { id: string; name?: string; type?: string }) => ({ id: p.id, name: p.name, type: p.type });
  const added = [...pb.values()].filter((p) => !pa.has(p.id)).map((p) => (values ? p : brief(p)));
  const removed = [...pa.values()].filter((p) => !pb.has(p.id)).map((p) => (values ? p : brief(p)));
  const changed = [...pb.values()].filter((p) => pa.has(p.id) && !deepEqual(pa.get(p.id), p))
    .map((p) => ({ id: p.id, name: p.name, changes: fieldChanges(pa.get(p.id) as Record<string, unknown>, p as Record<string, unknown>, { values }) }));
  return { added, removed, changed };
}

export interface DiffSide {
  label: string;
  /** Einträge nach id (bei aufgelösten Instanzen: Adresse) */
  entries: Map<string, DumpEntry>;
  variables: Record<string, unknown>;
  variableCollections: Record<string, unknown>;
  styles: Record<string, unknown>;
  annotations?: DumpAnnotation[] | undefined;
  /** Seite je Knoten (für die Ausgabe) */
  pageOf?(id: string): string | undefined;
}

export function sideFromDump(d: Dump, label: string): DiffSide {
  const entries = new Map(d.nodes.map((n) => [n.id, n]));
  const page = new Map<string, string>();
  for (const n of d.nodes) if (n.type === "page") page.set(n.id, n.id);
  const pageOf = (id: string) => {
    let cur: DumpEntry | undefined = entries.get(id);
    for (let i = 0; cur && i < 512; i++) { if (cur.type === "page") return cur.id; cur = cur.parentId ? entries.get(cur.parentId) : undefined; }
    return undefined;
  };
  return { label, entries, variables: d.variables ?? {}, variableCollections: d.variableCollections ?? {}, styles: d.styles ?? {}, annotations: d.annotations, pageOf };
}

export function sideFromDoc(doc: MoqliDocument, children: Map<NodeId, Node[]> | undefined, rootId: string | undefined, o: DumpOptions, label: string, annotations?: DumpAnnotation[]): DiffSide {
  const idx = children ?? buildChildIndex(doc);
  const list = collectEntries(doc, idx, rootId ?? doc.rootId, !!o.resolveInstances);
  const entries = new Map<string, DumpEntry>();
  for (const c of list) entries.set(c.address, dumpNode(c, o));
  return {
    label, entries, variables: doc.variables, variableCollections: doc.variableCollections, styles: doc.styles ?? {}, annotations,
    pageOf: (id) => { let cur = entries.get(id); for (let i = 0; cur && i < 512; i++) { if (cur.type === "page") return cur.id; cur = cur.parentId ? entries.get(cur.parentId) : undefined; } return undefined; },
  };
}

/** Teilbaum einer Seite: Einträge ab `rootId` (für einen Umfang innerhalb eines Dumps) */
export function restrictSide(s: DiffSide, rootId: string): DiffSide {
  const kids = new Map<string, string[]>();
  for (const e of s.entries.values()) if (e.parentId) { const l = kids.get(e.parentId); if (l) l.push(e.id); else kids.set(e.parentId, [e.id]); }
  const keep = new Map<string, DumpEntry>();
  const stack = [rootId];
  while (stack.length) { const id = stack.pop()!; const e = s.entries.get(id); if (!e) continue; keep.set(id, e); for (const k of kids.get(id) ?? []) stack.push(k); }
  return { ...s, entries: keep };
}

export interface NodeDiffItem { id: string; name: string; type: string; parentId: string | null; pageId?: string | undefined }
export interface ChangedItem extends NodeDiffItem {
  aspects: string[];
  changes: FieldChange[];
  propDefs?: ReturnType<typeof diffPropDefs>;
  details?: Record<string, unknown>;
}
export interface RecordDiff { added: { id: string; name?: unknown }[]; removed: { id: string; name?: unknown }[]; changed: { id: string; name?: unknown; changes: FieldChange[] }[] }

export interface DiffResult {
  from: string; to: string;
  counts: { added: number; removed: number; changed: number; byAspect: Record<string, number> };
  added: NodeDiffItem[]; removed: NodeDiffItem[]; changed: ChangedItem[];
  variables: RecordDiff; variableCollections: RecordDiff; styles: RecordDiff;
  annotations: RecordDiff | { hinweis: string };
}

function diffRecords(a: Record<string, unknown>, b: Record<string, unknown>, values: boolean): RecordDiff {
  const name = (x: unknown) => (isPlain(x) ? x["name"] : undefined);
  const added = Object.keys(b).filter((k) => !(k in a)).map((id) => ({ id, name: name(b[id]) }));
  const removed = Object.keys(a).filter((k) => !(k in b)).map((id) => ({ id, name: name(a[id]) }));
  const changed = Object.keys(b).filter((k) => k in a && !deepEqual(a[k], b[k]))
    .map((id) => ({ id, name: name(b[id]), changes: fieldChanges(a[id] as Record<string, unknown>, b[id] as Record<string, unknown>, { values }) }));
  return { added, removed, changed };
}

const annKey = (x: DumpAnnotation) => ({ kind: x.kind, address: x.address, text: x.text, properties: Object.keys(x.properties ?? {}).sort(), measureTo: x.measureTo, category: x.category });

export function diffSides(a: DiffSide, b: DiffSide, o: { values?: boolean; fields?: string[] | undefined; ignoreFields?: string[] | undefined }): DiffResult {
  const only = o.fields?.length ? new Set(o.fields) : undefined;
  const ignore = o.ignoreFields?.length ? new Set(o.ignoreFields) : undefined;
  const values = !!o.values;
  const item = (e: DumpEntry, s: DiffSide): NodeDiffItem => ({ id: e.id, name: e.name, type: e.type, parentId: e.parentId, ...(s.pageOf ? { pageId: s.pageOf(e.id) } : {}) });
  const added: NodeDiffItem[] = [], removed: NodeDiffItem[] = [], changed: ChangedItem[] = [];
  const byAspect: Record<string, number> = {};
  for (const [id, e] of b.entries) if (!a.entries.has(id)) added.push(item(e, b));
  for (const [id, e] of a.entries) {
    const f = b.entries.get(id);
    if (!f) { removed.push(item(e, a)); continue; }
    const changes = fieldChanges(e, f, { values, only, ignore });
    if (!changes.length) continue;
    const aspects = [...new Set(changes.map((c) => aspectOf(c.field)))];
    for (const x of aspects) byAspect[x] = (byAspect[x] ?? 0) + 1;
    const ci: ChangedItem = { ...item(f, b), aspects, changes };
    if (changes.some((c) => c.field === "componentProps")) {
      ci.propDefs = diffPropDefs(e["componentProps"], f["componentProps"], values);
      ci.changes = changes.filter((c) => c.field !== "componentProps").concat({ field: "componentProps" });
    }
    for (const asp of diffAspects) if (asp.detail && aspects.includes(asp.name)) (ci.details ??= {})[asp.name] = asp.detail(e, f);
    changed.push(ci);
  }
  let annotations: DiffResult["annotations"];
  if (a.annotations && b.annotations) {
    const am = Object.fromEntries(a.annotations.map((x) => [x.id, { name: x.name, ...annKey(x) }]));
    const bm = Object.fromEntries(b.annotations.map((x) => [x.id, { name: x.name, ...annKey(x) }]));
    annotations = diffRecords(am, bm, values);
  } else annotations = { hinweis: "Annotationen sind nicht versioniert – sie lassen sich nur zwischen einem Dump bzw. Schnappschuss (mit Annotationen) und dem Live-Stand vergleichen." };
  return {
    from: a.label, to: b.label,
    counts: { added: added.length, removed: removed.length, changed: changed.length, byAspect },
    added, removed, changed,
    variables: diffRecords(a.variables, b.variables, values),
    variableCollections: diffRecords(a.variableCollections, b.variableCollections, values),
    styles: diffRecords(a.styles, b.styles, values),
    annotations,
  };
}

// ---------------------------------------------------------------- Seitenweise Ausgabe

/** Abschnitt: Versatz, Standmarke, Schnappschuss; ganze Datei dazu Gesamtzahl, Seite und Versatz darin (Strang V) */
export interface Cursor { o: number; s: string; snap?: string; n?: number; p?: number; q?: number; pg?: string }
export const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString("base64url");
export function decodeCursor(s: string): Cursor {
  try {
    const c = JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as Cursor;
    if (typeof c.o !== "number" || c.o < 0 || typeof c.s !== "string") throw new Error();
    return c;
  } catch { throw Object.assign(new Error("Ungültiger cursor – den Wert aus nextCursor unverändert übergeben"), { statusCode: 400 }); }
}

/** Schnappschuss-IDs: zeitlich sortierbar */
export const newSnapshotId = () => `d${Date.now().toString(36).padStart(9, "0")}-${Math.random().toString(36).slice(2, 8)}`;
export const SNAPSHOT_ID = /^d[0-9a-z]{9}-[0-9a-z]{1,8}$/;
