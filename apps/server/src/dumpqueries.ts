/**
 * Rohdump, Vergleich, Deep-Links und Katalog-Export für Agenten (REST /api/q/<name> und MCP):
 *
 *   get_dump                  Roh-JSON eines Knotens, einer Seite oder der Datei – seitenweise, als Schnappschuss oder Download
 *   compare_versions          Feldvergleich Version/Live/Schnappschuss/Dump: neue, entfallene, geänderte Knoten
 *   get_link                  Moqli-Deep-Link auf Datei, Seite oder Ebene
 *   export_catalog_structure  figma-achsen.json, figma-seiten.json und beschreibungen/* für den Patternkatalog
 *
 * Dazu die REST-Routen GET /api/files/:id/dump (ganzer Dump, gzip) und POST /api/files/:id/compare (große Dumps).
 */
import { gunzipSync, gzipSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { buildChildIndex, findByAddress, pageOf, pagePackage, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { exportAllowed, httpError, type Principal } from "./access.ts";
import type { LoadedDocument } from "./documents.ts";
import {
  buildDump, checkDump, rawTables, collectEntries, type Collected, decodeCursor, diffSides, dumpNode, encodeCursor, newSnapshotId, restrictSide, sideFromDoc, sideFromDump,
  SNAPSHOT_ID, DUMP_FORMAT, DUMP_FORMAT_VERSION, type DiffResult, type DiffSide, type Dump, type DumpAnnotation, type DumpOptions,
} from "./dump.ts";
import { catalogFiles, exportCatalog, seitenSchluessel, verwaistBefund, verwaisteBeschreibungen, type CatalogTemplate } from "./katalog.ts";
import type { Query, QueryContext } from "./queries.ts";
import type { Annotation } from "./roundtrip.ts";
import { idParam, parse, type Services } from "./services.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.string().describe("Datei-ID aus list_files");
const bad = (msg: string) => Object.assign(new Error(msg), { statusCode: 400 });
const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });

/** Höchstens so viele Schnappschüsse je Datei (die ältesten fallen weg) */
export const MAX_SNAPSHOTS = 20;

// ---------------------------------------------------------------- Deep-Links

/** Moqli-Adresse einer Datei, Seite oder Ebene (Ebene auch als Adresse in einer Instanz) */
export function fileLink(base: string | undefined, fileId: string, pageId?: string, nodeId?: string) {
  const q = new URLSearchParams();
  if (pageId) q.set("page", pageId);
  if (nodeId && nodeId !== pageId) q.set("node", nodeId);
  const s = q.toString();
  return `${base ?? ""}/file/${fileId}${s ? `?${s}` : ""}`;
}

/** Seite eines Knotens oder einer Adresse („instanz;pfad“) */
export function pageOfAddress(doc: MoqliDocument, address: string) {
  const top = address.split(";")[0]!;
  return doc.nodes[top]?.type === "page" ? top : pageOf(doc, top);
}

// ---------------------------------------------------------------- Stand laden

const ydocTokens = new WeakMap<object, string>();
const tokenOf = (o: object) => { let t = ydocTokens.get(o); if (!t) { t = Math.random().toString(36).slice(2, 10); ydocTokens.set(o, t); } return t; };

/** Standmarke des Live-Stands bzw. einer Version – ohne das Dokument zu laden (gemerkte Abschnitte, Strang O1) */
async function sourceOf(ctx: QueryContext, id: string, version?: number): Promise<{ name: string; source: Dump["source"] }> {
  const meta = await ctx.files.get(id);
  if (!meta) throw notFound("Datei");
  if (version !== undefined) {
    if (version < 1 || version > meta.version) throw bad(`Version ${version} gibt es nicht (aktuell: ${meta.version})`);
    return { name: meta.name, source: { kind: "version", version, dirty: false, stamp: `v${version}` } };
  }
  const dirty = await ctx.live.dirty(id);
  let stamp = `v${meta.version}`;
  // Marke je Live-Stand und Änderungszähler (ohne Gesamtsicht und ohne das Dokument zusammenzusetzen)
  if (dirty) { const s = await ctx.live.revision(id); stamp = `L${tokenOf(s.key)}:${s.rev}`; }
  return { name: meta.name, source: { kind: "live", version: meta.version, dirty, stamp } };
}

/** Live-Stand oder Version mit Standmarke (erkennt Änderungen zwischen zwei Abschnitten) */
async function loadSource(ctx: QueryContext, id: string, version?: number, nodeId?: string): Promise<{ d: LoadedDocument; source: Dump["source"] }> {
  const meta = await ctx.files.get(id);
  if (!meta) throw notFound("Datei");
  if (version !== undefined) {
    if (version < 1 || version > meta.version) throw bad(`Version ${version} gibt es nicht (aktuell: ${meta.version})`);
    return { d: await ctx.docs.loadVersion(id, version), source: { kind: "version", version, dirty: false, stamp: `v${version}` } };
  }
  // Marke VOR dem Laden: Ändert sich der Stand währenddessen, ist der Inhalt höchstens neuer als die Marke. Eine Marke
  // erst nach dem Laden konnte neuer sein als der Inhalt – die gemerkte Eintragsliste (bzw. der Vergleich) mit dem
  // älteren Inhalt galt dann bis zur nächsten Änderung als aktuell (E2E T325, docs/00 Fallstricke).
  const { source } = await sourceOf(ctx, id);
  // Umfang Knoten bzw. Seite: große Dateien nur das Seitenpaket (Seite ganz samt Hülle, Tabellen; Strang V). Nicht
  // mit raw: dessen Tabellen nennen alle Pfade der Datei, das Paket nur die seiner Knoten.
  const d = nodeId && !nodeId.includes(";") ? await ctx.loadDocFor(id, [nodeId]) : await ctx.loadDoc(id);
  return { d, source };
}

/**
 * Eintragslisten je Stand, Umfang und Optionen kurz gemerkt: Folgeabschnitte von get_dump kosten dann O(limit) statt
 * eines neuen Durchlaufs über den ganzen Teilbaum (und ohne das Dokument erneut zu laden bzw. – seitenweise –
 * zusammenzusetzen). Die Liste hält die Knoten des Stands; deshalb nur wenige Einträge und nur kurz (ab der letzten
 * Nutzung).
 */
interface EntryList {
  entries: Collected[]; fileName: string; rootId: string; documentRootId: string; at: number;
  /** ganze Datei: Beginn jedes obersten Knotens (Seite) in `entries` und seine ID – für Cursor mit Seitenangabe */
  tops?: { at: number; id: string }[];
  /** Liste einer Seite (`sliceByPages`): Reihenfolge der obersten Knoten (Seiten) des Stands */
  order?: NodeId[];
}
const entryLists = new Map<string, EntryList>();
export const ENTRY_LISTS_MAX = 3;
export const ENTRY_LISTS_TTL_MS = 120_000;
function pruneEntryLists(now = Date.now()) {
  for (const [k, v] of entryLists) if (now - v.at > ENTRY_LISTS_TTL_MS) entryLists.delete(k);
  while (entryLists.size > ENTRY_LISTS_MAX) entryLists.delete(entryLists.keys().next().value!);
}
function rememberEntries(key: string, e: EntryList) {
  entryLists.delete(key);
  entryLists.set(key, e);
  pruneEntryLists(e.at);
  // auch ohne weitere Anfragen freigeben
  setTimeout(() => pruneEntryLists(), ENTRY_LISTS_TTL_MS + 1000).unref?.();
}
/** Beginn der obersten Knoten (Seiten) in der Eintragsliste der ganzen Datei */
function topsOf(entries: Collected[], rootId: string): { at: number; id: string }[] {
  const out: { at: number; id: string }[] = [];
  entries.forEach((e, i) => { if (e.parent === rootId) out.push({ at: i, id: e.address }); });
  return out;
}

/**
 * Cursor eines Abschnitts der ganzen Datei mit Seitenangabe (Strang V): Gesamtzahl `n`, Seite `pg` mit ihrem Index
 * `p` unter den obersten Knoten und Versatz `q` darin. Ist die gemerkte Eintragsliste weg (2 min, höchstens 3), baut
 * ein Folgeabschnitt so nur die Einträge der betroffenen Seiten über ihr Seitenpaket neu auf – nicht die ganze Liste.
 */
function cursorAt(o: number, stamp: string, total: number, tops: { at: number; id: string }[] | undefined) {
  let i = -1;
  if (tops) for (let k = 0; k < tops.length && tops[k]!.at <= o; k++) i = k;
  return encodeCursor({ o, s: stamp, ...(i >= 0 ? { n: total, p: i, q: o - tops![i]!.at, pg: tops![i]!.id } : {}) });
}

/**
 * Folgeabschnitt der ganzen Datei ohne gemerkte Liste: Einträge ab Seite `cur.pg` (Versatz `cur.q`) aus den
 * Seitenpaketen, so viele Seiten wie der Abschnitt braucht. Gleiche Einträge wie in der ganzen Liste: Die ganze Datei
 * ist der Dokumentknoten und danach je oberstem Knoten (Seite, in Kinderreihenfolge) dessen Teilbaum in Vorordnung.
 * undefined: geht so nicht (kein Seitenpaket, oberster Knoten ohne Seite, Seitenfolge anders) – dann wie bisher.
 */
async function sliceByPages(ctx: QueryContext, id: string, cur: { o: number; n: number; p: number; q: number; pg: string }, limit: number, resolve: boolean, listKey: string) {
  const out: Collected[] = [];
  let p = cur.p, q = cur.q, pg = cur.pg, rootId = "", fileName = "";
  let tops: NodeId[] | undefined;
  while (out.length < limit) {
    const key = `${listKey}|${pg}`;
    let list = entryLists.get(key);
    if (list?.order) {
      // gemerkte Liste der Seite (gleicher Stand): ohne das Seitenpaket erneut zu bauen (Strang AJ)
      if (tops && list.order.join("|") !== tops.join("|")) return undefined;
      tops = list.order;
      list.at = Date.now();
    } else {
      const d = await ctx.loadDocFor(id, [pg]);
      if (d.document.nodes[pg]?.type !== "page") return undefined;
      const order = (d.children.get(d.document.rootId) ?? []).map((n) => n.id);
      if (tops && order.join("|") !== tops.join("|")) return undefined;
      tops = order;
      if (tops.some((t) => d.document.nodes[t]?.type !== "page")) return undefined;
      const tree = scopeTree(d, pg);
      dumpCollects.count++;
      list = { entries: collectEntries(tree.doc, tree.children, pg, resolve), fileName: d.meta.name, rootId: pg, documentRootId: d.document.rootId, at: Date.now(), order };
      rememberEntries(key, list);
    }
    if (tops[p] !== pg) return undefined;
    rootId = list.documentRootId;
    fileName = list.fileName;
    const take = list.entries.slice(q, q + limit - out.length);
    out.push(...take);
    q += take.length;
    if (out.length >= limit || p + 1 >= tops.length) break;
    // Seite zu Ende: nächste Seite; die Liste der fertigen Seite freigeben (Abschnitte laufen vorwärts, Strang AJ)
    entryLists.delete(key);
    p++; q = 0; pg = tops[p]!;
  }
  return { entries: out, fileName, rootId, p, q, pg };
}

/**
 * Erster Abschnitt der ganzen Datei ohne das ganze Dokument (Strang AJ): gleiche Einträge wie die ganze Liste
 * (Dokumentknoten, dann je Seite in Kinderreihenfolge deren Teilbaum), Gesamtzahl und Seitenanfänge aus den Knotenzahlen
 * je Seite (`LiveDocs.pageCounts`), die Einträge selbst über `sliceByPages`. undefined: nicht seitenweise, ein oberster
 * Knoten ist keine Seite o. Ä. – dann wie bisher über das ganze Dokument.
 */
async function firstByPages(ctx: QueryContext, id: string, limit: number, listKey: string) {
  const pc = await ctx.live.pageCounts(id);
  if (!pc) return undefined;
  const { head, counts } = pc;
  const root = head.nodes[head.rootId];
  const order = (buildChildIndex(head).get(head.rootId) ?? []).map((n) => n.id);
  if (!root || !order.length || order.some((p) => head.nodes[p]?.type !== "page" || !counts.has(p))) return undefined;
  const tops: { at: number; id: string }[] = [];
  let at = 1;
  for (const p of order) { tops.push({ at, id: p }); at += 1 + counts.get(p)!; }
  const total = at;
  const entries: Collected[] = [{ address: root.id, parent: null, node: root, resolved: false }];
  let fileName = (await ctx.files.get(id))?.name ?? "";
  if (limit > 1) {
    const r = await sliceByPages(ctx, id, { o: 1, n: total, p: 0, q: 0, pg: order[0]! }, limit - 1, false, listKey);
    if (!r) return undefined;
    entries.push(...r.entries);
    fileName = r.fileName;
  }
  dumpFirstStats.pages++;
  return { head, entries, total, tops, fileName };
}
/** Zähler für Tests und Messungen: erste Abschnitte der ganzen Datei über Seitenpakete bzw. über das ganze Dokument */
export const dumpFirstStats = { pages: 0, fallbacks: 0 };

/** gemerkte Eintragslisten leeren (Tests, Messung) */
export function clearDumpEntries() { entryLists.clear(); }
/** Zahl der Durchläufe über einen Teilbaum (Tests: Folgeabschnitte rechnen nicht neu) */
export const dumpCollects = { count: 0 };

const toDumpAnnotation = (a: Annotation): DumpAnnotation => ({
  id: a.id, kind: a.kind, address: a.address, name: a.name, text: a.text, properties: a.properties,
  measureTo: a.measureTo?.address ?? null, category: a.category?.id ?? null,
});

/** Wurzel des Umfangs prüfen (Knoten, Seite oder – ohne Angabe – das Dokument) */
function scopeRoot(doc: MoqliDocument, nodeId: string | undefined): string {
  if (!nodeId) return doc.rootId;
  if (nodeId.includes(";")) throw bad("Für den Dump eine Knoten- oder Seiten-ID angeben, keine Adresse in einer Instanz (resolveInstances: true liefert deren Inhalt mit)");
  if (!doc.nodes[nodeId]) throw notFound(`Knoten ${nodeId}`);
  return nodeId;
}

/**
 * Umfang einer Seite: Seitenpaket (Seite plus Abhängigkeitshülle, pagePackage) statt des Volldokuments, gemerkt je
 * Stand und Seite. Die Einträge (auch aufgelöste Instanzen) sind dieselben; der Durchlauf und sein Merkspeicher hängen
 * nur noch an der Seite (docs/19, Phase 4). Andere Umfänge bleiben beim Volldokument.
 */
const pageTrees = new WeakMap<MoqliDocument, Map<NodeId, { doc: MoqliDocument; children: Map<NodeId, Node[]> }>>();
export function scopeTree(d: Pick<LoadedDocument, "document" | "children">, rootId: NodeId): { doc: MoqliDocument; children: Map<NodeId, Node[]> } {
  if (d.document.nodes[rootId]?.type !== "page") return { doc: d.document, children: d.children };
  let byPage = pageTrees.get(d.document);
  if (!byPage) pageTrees.set(d.document, (byPage = new Map()));
  let hit = byPage.get(rootId);
  if (!hit) {
    const doc = pagePackage(d.document, d.children, [rootId]);
    byPage.set(rootId, (hit = { doc, children: buildChildIndex(doc) }));
  }
  return hit;
}

// ---------------------------------------------------------------- Schnappschüsse

const snapKey = (fileId: string, id: string) => `files/${fileId}/dumps/${id}.json.gz`;
const snapCache = new Map<string, Dump>();

export async function saveSnapshot(ctx: Pick<QueryContext, "files">, dump: Dump): Promise<string> {
  const id = newSnapshotId();
  const full: Dump = { ...dump, snapshotId: id };
  await ctx.files.blobs.put(snapKey(dump.fileId, id), gzipSync(JSON.stringify(full)), "application/gzip");
  remember(`${dump.fileId}/${id}`, full);
  // älteste über der Höchstzahl entfernen
  const keys: string[] = [];
  for await (const k of ctx.files.blobs.list(`files/${dump.fileId}/dumps/`)) keys.push(k);
  keys.sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_SNAPSHOTS))) await ctx.files.blobs.removePrefix(k);
  return id;
}

function remember(key: string, d: Dump) {
  snapCache.delete(key);
  snapCache.set(key, d);
  while (snapCache.size > 2) snapCache.delete(snapCache.keys().next().value!);
}

export async function loadSnapshot(ctx: Pick<QueryContext, "files">, fileId: string, id: string): Promise<Dump> {
  if (!SNAPSHOT_ID.test(id)) throw bad(`Ungültige Schnappschuss-ID „${id}“`);
  const key = `${fileId}/${id}`;
  const hit = snapCache.get(key);
  if (hit) return hit;
  const gz = await ctx.files.blobs.get(snapKey(fileId, id));
  if (!gz) throw notFound(`Schnappschuss ${id} (höchstens ${MAX_SNAPSHOTS} je Datei werden aufbewahrt)`);
  const d = JSON.parse(gunzipSync(gz).toString("utf8")) as Dump;
  remember(key, d);
  return d;
}

export async function listSnapshots(ctx: Pick<QueryContext, "files">, fileId: string) {
  const out: string[] = [];
  for await (const k of ctx.files.blobs.list(`files/${fileId}/dumps/`)) { const m = /\/(d[^/]+)\.json\.gz$/.exec(k); if (m) out.push(m[1]!); }
  return out.sort();
}

// ---------------------------------------------------------------- Dump

export interface DumpRequest extends DumpOptions { nodeId?: string | undefined; version?: number | undefined }

/** Vollständiger Dump (für REST-Download und Schnappschuss) */
export async function fullDump(ctx: QueryContext, id: string, r: DumpRequest): Promise<Dump> {
  const { d, source } = await loadSource(ctx, id, r.version);
  const rootId = scopeRoot(d.document, r.nodeId);
  const annotations = (await ctx.roundtrip.annotations(id)).map(toDumpAnnotation);
  return buildDump({ fileId: id, fileName: d.meta.name, doc: d.document, children: d.children, rootId, source, options: r, annotations });
}

const optKey = (o: DumpOptions & { nodeId?: string | undefined }) => `${o.nodeId ?? ""}|${o.resolveInstances ? 1 : 0}${o.derived ? 1 : 0}${o.raw ? 1 : 0}|${(o.fields ?? []).join(",")}`;

function dumpQuery(base: string | undefined, fileId: string, r: DumpRequest) {
  const q = new URLSearchParams();
  if (r.nodeId) q.set("nodeId", r.nodeId);
  if (r.version) q.set("version", String(r.version));
  if (r.resolveInstances) q.set("resolveInstances", "1");
  if (r.derived) q.set("derived", "1");
  if (r.raw) q.set("raw", "1");
  if (r.fields?.length) q.set("fields", r.fields.join(","));
  const s = q.toString();
  return `${base ?? ""}/api/files/${fileId}/dump${s ? `?${s}` : ""}`;
}

/** Ein Abschnitt aus einem fertigen Dump (Schnappschuss) */
function pageOfDump(d: Dump, offset: number, limit: number, first: boolean) {
  const { nodes, variables, variableCollections, styles, annotations, tables, ...head } = d;
  const slice = nodes.slice(offset, offset + limit);
  const next = offset + slice.length < nodes.length ? encodeCursor({ o: offset + slice.length, s: d.snapshotId ?? "", snap: d.snapshotId }) : null;
  return {
    ...head, offset, returned: slice.length, nextCursor: next,
    ...(first ? { variables, variableCollections, styles, ...(annotations ? { annotations } : {}), ...(tables ? { tables } : {}) } : {}),
    nodes: slice,
  };
}

const DUMP_HINWEIS = "Aufheben für den späteren Vergleich: snapshotId notieren (keep: true; liegt auf dem Server) oder alle Abschnitte zusammenfügen bzw. downloadUrl laden und die Datei selbst ablegen – compare_versions nimmt beforeSnapshot oder beforeDump.";

// ---------------------------------------------------------------- Vergleich

export interface CompareRequest {
  from?: number | "live" | undefined; to?: number | "live" | undefined;
  beforeSnapshot?: string | undefined; beforeDump?: unknown;
  nodeId?: string | undefined; resolveInstances?: boolean | undefined;
  values?: boolean | undefined; fields?: string[] | undefined; ignoreFields?: string[] | undefined;
}

const diffCache = new Map<string, DiffResult>();

/** Vergleich berechnen (zwischengespeichert, damit Abschnitte nicht neu rechnen) */
export async function computeCompare(ctx: QueryContext, id: string, r: CompareRequest): Promise<{ result: DiffResult; stamp: string; scope: string | null; before: string }> {
  const meta = await ctx.files.get(id);
  if (!meta) throw notFound("Datei");
  let beforeDump: Dump | undefined;
  if (r.beforeSnapshot && r.beforeDump !== undefined) throw bad("Entweder beforeSnapshot oder beforeDump angeben, nicht beides");
  if (r.beforeSnapshot) beforeDump = await loadSnapshot(ctx, id, r.beforeSnapshot);
  else if (r.beforeDump !== undefined) {
    const err = checkDump(r.beforeDump);
    if (err) throw bad(err);
    beforeDump = r.beforeDump as Dump;
    if (beforeDump.fileId && beforeDump.fileId !== id) throw bad(`Der Dump stammt aus Datei ${beforeDump.fileId}, nicht aus ${id}`);
  }
  if (beforeDump && r.from !== undefined) throw bad("from entfällt, wenn beforeSnapshot oder beforeDump angegeben ist");

  const to = r.to ?? "live";
  const from = beforeDump ? undefined : r.from ?? (to === "live" ? meta.version : Math.max(1, to - 1));
  const opts: DumpOptions = beforeDump
    ? { resolveInstances: beforeDump.options.resolveInstances, derived: beforeDump.options.derived, raw: beforeDump.options.raw, ...(beforeDump.options.fields ? { fields: beforeDump.options.fields } : {}) }
    : { resolveInstances: !!r.resolveInstances };

  const load = async (v: number | "live") => loadSource(ctx, id, v === "live" ? undefined : v);
  const after = await load(to);
  const scopeId = r.nodeId ?? (beforeDump && beforeDump.rootId !== beforeDump.documentRootId ? beforeDump.rootId : undefined);
  const annotations = to === "live" && beforeDump?.annotations ? (await ctx.roundtrip.annotations(id)).map(toDumpAnnotation) : undefined;
  const label = (v: number | "live", dirty: boolean) => (v === "live" ? (dirty ? "Live-Stand (ungespeichert)" : `Live-Stand (= Version ${meta.version})`) : `Version ${v}`);

  let a: DiffSide, beforeLabel: string, beforeStamp: string;
  if (beforeDump) {
    beforeLabel = beforeDump.snapshotId ? `Schnappschuss ${beforeDump.snapshotId} vom ${beforeDump.createdAt}` : `Dump vom ${beforeDump.createdAt}`;
    beforeStamp = `D${beforeDump.snapshotId ?? `${beforeDump.createdAt}:${beforeDump.nodeCount}:${beforeDump.source?.stamp ?? ""}`}`;
    a = sideFromDump(beforeDump, beforeLabel);
    if (scopeId) a = restrictSide(a, scopeId);
  } else {
    const before = await load(from!);
    beforeLabel = label(from!, before.source.dirty);
    beforeStamp = before.source.stamp;
    if (scopeId && !before.d.document.nodes[scopeId] && !after.d.document.nodes[scopeId]) throw notFound(`Knoten ${scopeId}`);
    a = before.d.document.nodes[scopeId ?? before.d.document.rootId]
      ? sideFromDoc(before.d.document, before.d.children, scopeId, opts, beforeLabel)
      : { label: beforeLabel, entries: new Map(), variables: before.d.document.variables, variableCollections: before.d.document.variableCollections, styles: before.d.document.styles ?? {} };
  }
  const afterLabel = label(to, after.source.dirty);
  const b: DiffSide = after.d.document.nodes[scopeId ?? after.d.document.rootId]
    ? sideFromDoc(after.d.document, after.d.children, scopeId, opts, afterLabel, annotations)
    : { label: afterLabel, entries: new Map(), variables: after.d.document.variables, variableCollections: after.d.document.variableCollections, styles: after.d.document.styles ?? {}, annotations };

  const key = [id, beforeStamp, after.source.stamp, scopeId ?? "", optKey(opts), r.values ? 1 : 0, (r.fields ?? []).join(","), (r.ignoreFields ?? []).join(",")].join("|");
  let result = diffCache.get(key);
  if (!result) {
    result = diffSides(a, b, { values: !!r.values, fields: r.fields, ignoreFields: r.ignoreFields });
    diffCache.set(key, result);
    while (diffCache.size > 4) diffCache.delete(diffCache.keys().next().value!);
  }
  return { result, stamp: key, scope: scopeId ?? null, before: beforeLabel };
}

// ---------------------------------------------------------------- Werkzeuge

const dumpInput = {
  fileId,
  nodeId: z.string().optional().describe("Knoten- oder Seiten-ID als Wurzel; ohne Angabe die ganze Datei (inklusive Dokumentknoten)"),
  pageId: z.string().optional().describe("Seite als Wurzel (gleichbedeutend mit nodeId)"),
  version: z.number().int().min(1).optional().describe("gespeicherte Version statt des Live-Stands"),
  resolveInstances: z.boolean().optional().describe("Kinder von Instanzen aufgelöst mitliefern (id = Adresse „instanz;pfad“, parentId = Elternadresse, _resolved, _sourceId)"),
  derived: z.boolean().optional().describe("abgeleitete Caches (derived: Geometrie, Glyphen) mitliefern – groß"),
  raw: z.boolean().optional().describe("alle Felder des Modells: volle ext.figma-Rohdaten, dazu tables mit Pfaden, Assets, Sprachen, Datenquellen"),
  fields: z.array(z.string()).max(60).optional().describe("nur diese Knotenfelder (id, parentId, type, name immer)"),
};

export const dumpQueries = [
  define({
    name: "get_dump",
    title: "Roh-JSON (Dump)",
    description: "Roh-JSON eines Knotens, einer Seite oder der ganzen Datei aus dem Live-Stand (Standard) oder einer Version: alle Knoten des Teilbaums als flache Liste in Vorordnung (Felder wie im Moqli-Modell; ohne Caches, ext.figma auf die nötigen Schlüssel reduziert – raw: true liefert alles), dazu im ersten Abschnitt Variablen, Collections, Stile und Annotationen. Große Umfänge kommen seitenweise: limit (Standard 500, höchstens 5000) und nextCursor unverändert zurückgeben, bis nextCursor null ist. Ändert sich der Live-Stand zwischen zwei Abschnitten, kommt Fehler 409 – dann keep: true nutzen: legt einen festen Schnappschuss auf dem Server an (höchstens 20 je Datei, älteste fallen weg), der sich lückenlos lesen lässt (snapshotId; später erneut lesen mit snapshotId). download: true liefert downloadUrl auf GET /api/files/<id>/dump (ganzer Dump in einem Stück, gzip; Header Authorization: Bearer mqk_…). Aufheben für einen späteren Vergleich: snapshotId notieren oder den zusammengefügten Dump bzw. die Download-Datei speichern; compare_versions nimmt sie als beforeSnapshot bzw. beforeDump. Eine Designsystem-Seite mit 100 000 Knoten sind ~200 Abschnitte à 500 – für ganze Dateien ist downloadUrl oder keep der schnellere Weg.",
    input: {
      ...dumpInput,
      snapshotId: z.string().optional().describe("gespeicherten Schnappschuss lesen (aus keep: true) statt eines Stands"),
      limit: z.number().int().min(1).max(5000).optional().describe("Knoten je Abschnitt, Standard 500"),
      cursor: z.string().optional().describe("nextCursor des vorigen Abschnitts"),
      keep: z.boolean().optional().describe("Schnappschuss auf dem Server ablegen und snapshotId liefern"),
      download: z.boolean().optional().describe("downloadUrl für den ganzen Dump mitliefern"),
    },
    export: true,
    async run(ctx, i) {
      const id = i.fileId;
      if (i.nodeId && i.pageId && i.nodeId !== i.pageId) throw bad("nodeId und pageId widersprechen sich – eins von beiden angeben");
      const req: DumpRequest = { nodeId: i.nodeId ?? i.pageId, version: i.version, resolveInstances: i.resolveInstances, derived: i.derived, raw: i.raw, ...(i.fields ? { fields: i.fields } : {}) };
      const limit = i.limit ?? 500;
      const cur = i.cursor ? decodeCursor(i.cursor) : undefined;

      // Schnappschuss lesen (über cursor oder snapshotId)
      const snap = cur?.snap ?? i.snapshotId;
      if (snap) {
        const d = await loadSnapshot(ctx, id, snap);
        const out = pageOfDump(d, cur?.o ?? 0, limit, !cur);
        return { json: { ...out, ...(i.download ? { downloadUrl: `${ctx.baseUrl ?? ""}/api/files/${id}/dump?snapshot=${snap}` } : {}), hinweis: DUMP_HINWEIS } };
      }
      if (i.keep && !cur) {
        const d = await fullDump(ctx, id, req);
        const sid = await saveSnapshot(ctx, d);
        const out = pageOfDump({ ...d, snapshotId: sid }, 0, limit, true);
        return { json: { ...out, ...(i.download ? { downloadUrl: `${ctx.baseUrl ?? ""}/api/files/${id}/dump?snapshot=${sid}` } : {}), hinweis: DUMP_HINWEIS } };
      }

      // Live-Stand oder Version direkt, nur der Abschnitt wird aufbereitet. Folgeabschnitte aus der gemerkten Liste.
      const offset = cur?.o ?? 0;
      const first = !cur;
      let src = await sourceOf(ctx, id, req.version);
      let stamp = `${src.source.stamp}|${optKey(req)}`;
      if (cur && cur.s !== stamp) throw Object.assign(new Error("Der Stand hat sich seit dem ersten Abschnitt geändert (oder die Parameter). Von vorn beginnen oder mit keep: true einen festen Schnappschuss anlegen."), { statusCode: 409 });
      const listKey = (st: string) => `${id}|${src.source.kind}|${st}`;
      let list = first ? undefined : entryLists.get(listKey(stamp));
      let doc: MoqliDocument | undefined;
      // ganze Datei, Liste nicht mehr gemerkt: nur die Seiten dieses Abschnitts über ihre Seitenpakete (Strang V). Nicht
      // mit raw: Seitenpakete tragen Figma-Rohdaten nur in Client-Form (wie `loadSource`) – dann über das ganze Dokument
      const pc = cur as (typeof cur & { n?: number; p?: number; q?: number; pg?: string }) | undefined;
      if (!list && pc && req.version === undefined && !req.nodeId && !req.raw && typeof pc.n === "number" && typeof pc.p === "number" && typeof pc.q === "number" && typeof pc.pg === "string") {
        const r = await sliceByPages(ctx, id, { o: pc.o, n: pc.n, p: pc.p, q: pc.q, pg: pc.pg }, limit, !!req.resolveInstances, listKey(stamp));
        const again = r && `${(await sourceOf(ctx, id)).source.stamp}|${optKey(req)}`;
        if (r && again !== stamp) throw Object.assign(new Error("Der Stand hat sich seit dem ersten Abschnitt geändert (oder die Parameter). Von vorn beginnen oder mit keep: true einen festen Schnappschuss anlegen."), { statusCode: 409 });
        if (r) {
          const o2 = offset + r.entries.length;
          return {
            json: {
              format: DUMP_FORMAT, formatVersion: DUMP_FORMAT_VERSION, fileId: id, fileName: r.fileName, source: src.source,
              createdAt: new Date().toISOString(), rootId: r.rootId, documentRootId: r.rootId,
              options: { resolveInstances: !!req.resolveInstances, derived: !!req.derived, raw: !!req.raw, fields: req.fields?.length ? req.fields : null },
              nodeCount: pc.n, offset, returned: r.entries.length,
              nextCursor: o2 < pc.n ? encodeCursor({ o: o2, s: stamp, n: pc.n, p: r.p, q: r.q, pg: r.pg }) : null,
              ...(i.download ? { downloadUrl: dumpQuery(ctx.baseUrl, id, req) } : {}),
              hinweis: DUMP_HINWEIS,
              nodes: r.entries.map((c) => dumpNode(c, req)),
            },
          };
        }
      }
      // erster Abschnitt der ganzen Datei, seitenweiser Live-Stand: Dokumentknoten aus dem Kopf, Einträge der ersten
      // Seite(n) aus ihren Seitenpaketen, Gesamtzahl aus den Knotenzahlen je Seite – ohne das ganze Dokument (Strang AJ).
      // Nicht mit raw/derived (Tabellen bzw. Caches der ganzen Datei) und aufgelösten Instanzen (Zahl erst nach Auflösen)
      if (!list && first && req.version === undefined && !req.nodeId && !req.raw && !req.derived && !req.resolveInstances) {
        const r = await firstByPages(ctx, id, limit, listKey(stamp));
        if (r && `${(await sourceOf(ctx, id)).source.stamp}|${optKey(req)}` === stamp) {
          return {
            json: {
              format: DUMP_FORMAT, formatVersion: DUMP_FORMAT_VERSION, fileId: id, fileName: r.fileName, source: src.source,
              createdAt: new Date().toISOString(), rootId: r.head.rootId, documentRootId: r.head.rootId,
              options: { resolveInstances: false, derived: false, raw: false, fields: req.fields?.length ? req.fields : null },
              nodeCount: r.total, offset: 0, returned: r.entries.length,
              nextCursor: r.entries.length < r.total ? cursorAt(r.entries.length, stamp, r.total, r.tops) : null,
              variables: r.head.variables, variableCollections: r.head.variableCollections, styles: r.head.styles ?? {},
              annotations: (await ctx.roundtrip.annotations(id)).map(toDumpAnnotation),
              ...(i.download ? { downloadUrl: dumpQuery(ctx.baseUrl, id, req) } : {}),
              hinweis: DUMP_HINWEIS,
              nodes: r.entries.map((c) => dumpNode(c, req)),
            },
          };
        }
        dumpFirstStats.fallbacks++;
      }
      if (list) list.at = Date.now();
      else {
        const loaded = await loadSource(ctx, id, req.version, req.raw ? undefined : req.nodeId);
        src = { name: loaded.d.meta.name, source: loaded.source };
        const again = `${loaded.source.stamp}|${optKey(req)}`;
        if (cur && again !== stamp) throw Object.assign(new Error("Der Stand hat sich seit dem ersten Abschnitt geändert (oder die Parameter). Von vorn beginnen oder mit keep: true einen festen Schnappschuss anlegen."), { statusCode: 409 });
        stamp = again;
        doc = loaded.d.document;
        const rootId = scopeRoot(doc, req.nodeId);
        list = entryLists.get(listKey(stamp));
        if (!list) {
          const tree = scopeTree(loaded.d, rootId);
          dumpCollects.count++;
          const entries = collectEntries(tree.doc, tree.children, rootId, !!req.resolveInstances);
          list = { entries, fileName: loaded.d.meta.name, rootId, documentRootId: doc.rootId, at: Date.now(), ...(rootId === doc.rootId && req.version === undefined ? { tops: topsOf(entries, rootId) } : {}) };
        }
        rememberEntries(listKey(stamp), list);
      }
      const all = list.entries;
      const slice = all.slice(offset, offset + limit).map((c) => dumpNode(c, req));
      const next = offset + slice.length < all.length ? cursorAt(offset + slice.length, stamp, all.length, list.tops) : null;
      return {
        json: {
          format: DUMP_FORMAT, formatVersion: DUMP_FORMAT_VERSION, fileId: id, fileName: list.fileName, source: src.source,
          createdAt: new Date().toISOString(), rootId: list.rootId, documentRootId: list.documentRootId,
          options: { resolveInstances: !!req.resolveInstances, derived: !!req.derived, raw: !!req.raw, fields: req.fields?.length ? req.fields : null },
          nodeCount: all.length, offset, returned: slice.length, nextCursor: next,
          ...(first && doc ? {
            variables: doc.variables, variableCollections: doc.variableCollections, styles: doc.styles ?? {},
            annotations: (await ctx.roundtrip.annotations(id)).map(toDumpAnnotation),
            ...(req.raw ? { tables: rawTables(doc) } : {}),
          } : {}),
          ...(i.download ? { downloadUrl: dumpQuery(ctx.baseUrl, id, req) } : {}),
          hinweis: DUMP_HINWEIS,
          nodes: slice,
        },
      };
    },
  }),

  define({
    name: "compare_versions",
    title: "Stände Feld für Feld vergleichen",
    description: "Vergleicht zwei Stände Knoten für Knoten: Version gegen Version, Version gegen Live-Stand (Standard: letzte gespeicherte Version → Live-Stand) oder einen früheren Dump bzw. Schnappschuss aus get_dump gegen eine Version oder den Live-Stand – ohne dass dafür eine Version gespeichert sein muss. Liefert added und removed (IDs mit Name, Typ, Eltern, Seite), changed mit geänderten Feldern („text.characters“, „fills“ …) und Aspekten (geometry, style, text, structure, component, prototype, name, other), mit values: true zusätzlich vorher/nachher (lange Werte gekürzt); geänderte Komponenten-Eigenschaftsdefinitionen nach Prop-ID (propDefs), Variablen, Collections, Stile und – nur Dump/Schnappschuss gegen Live-Stand – Annotationen. Listen seitenweise: limit (Standard 200, höchstens 2000) gilt je Liste, nextCursor unverändert zurückgeben. nodeId grenzt auf einen Teilbaum ein. Ganze Dumps über 10 MB nicht inline schicken, sondern keep/beforeSnapshot oder POST /api/files/<id>/compare nutzen. Für eine grobe Übersicht je Frame bleibt get_changes.",
    input: {
      fileId,
      from: z.union([z.number().int().min(1), z.literal("live")]).optional().describe("Ausgangsstand: Versionsnummer oder \"live\"; Standard: letzte gespeicherte Version (bei to = Version: die davor)"),
      to: z.union([z.number().int().min(1), z.literal("live")]).optional().describe("Zielstand: Versionsnummer oder \"live\" (Standard)"),
      beforeSnapshot: z.string().optional().describe("Schnappschuss-ID aus get_dump (keep: true) als Ausgangsstand"),
      beforeDump: z.record(z.string(), z.unknown()).optional().describe("vollständiger Dump aus get_dump (alle Abschnitte zusammengefügt, nodes vollständig) als Ausgangsstand"),
      nodeId: z.string().optional().describe("nur dieser Teilbaum (Knoten- oder Seiten-ID)"),
      resolveInstances: z.boolean().optional().describe("Instanz-Kinder aufgelöst vergleichen (bei Dumps gilt deren Einstellung)"),
      values: z.boolean().optional().describe("Feldwerte vorher/nachher mitliefern"),
      fields: z.array(z.string()).max(60).optional().describe("nur diese Felder vergleichen"),
      ignoreFields: z.array(z.string()).max(60).optional().describe("diese Felder übergehen, z. B. [\"position\"] oder [\"text.runs\"]"),
      limit: z.number().int().min(1).max(2000).optional().describe("Einträge je Liste, Standard 200"),
      cursor: z.string().optional().describe("nextCursor des vorigen Abschnitts"),
    },
    async run(ctx, i) {
      return { json: await compareResponse(ctx, i.fileId, i) };
    },
  }),

  define({
    name: "get_link",
    title: "Deep-Link",
    description: "Moqli-Adresse (URL) einer Datei, Seite oder Ebene zum Öffnen im Browser: <instanz>/file/<id>?page=<seite>&node=<ebene>. nodeId darf eine Adresse in einer Instanz sein („70:78;59:5042“). Ohne nodeId und pageId: die Datei.",
    input: { fileId, nodeId: z.string().optional().describe("Knoten-ID oder Adresse"), pageId: z.string().optional().describe("Seiten-ID") },
    async run(ctx, { fileId: id, nodeId, pageId }) {
      // nur Seite bzw. Seite des Knotens samt Hülle (große Dateien: Seitenpaket, Strang AJ); ohne beides nur die Datei
      if (!nodeId && !pageId) {
        if (!(await ctx.files.get(id))) throw notFound("Datei");
        return { json: { fileId: id, pageId: null, nodeId: null, name: null, url: fileLink(ctx.baseUrl, id) } };
      }
      const d = await ctx.loadDocFor(id, [nodeId ?? pageId!, ...(nodeId && pageId ? [pageId] : [])]);
      const doc = d.document;
      if (pageId && doc.nodes[pageId]?.type !== "page") throw notFound(`Seite ${pageId}`);
      let name: string | null = null;
      let page = pageId;
      if (nodeId) {
        const n = nodeId.includes(";") ? findByAddress(doc, nodeId, d.children)?.node : doc.nodes[nodeId];
        if (!n) throw notFound(`Knoten ${nodeId}`);
        name = n.name;
        page = pageOfAddress(doc, nodeId) ?? pageId;
      }
      return { json: { fileId: id, pageId: page ?? null, nodeId: nodeId ?? null, name, url: fileLink(ctx.baseUrl, id, page, nodeId) } };
    },
  }),

  define({
    name: "export_catalog_structure",
    title: "Patternkatalog-Struktur exportieren",
    description: "Erzeugt aus einer Komponentenbibliothek die Eingabedateien des Patternkatalog-Generators (Storybook-Werkzeug generate.mjs): figma-achsen.json (Sets mit Varianten-Achsen, Breiten, Höhen, Vollständigkeit), figma-seiten.json (Seiten mit Komponenten und Doku-Rahmen, Gliederung nach Trennerseiten „--- Name ---“) und beschreibungen/<seite>.json plus .md (Doku-Rahmen als Abschnitte mit Absätzen, Listen, Tabellen, Karten erlaubt/verboten, Steckbriefen, Code). vorlage = Inhalt der bisherigen figma-achsen.json/figma-seiten.json: deren katalog-Zuordnung (P-xxx), nachgezogen, zuordnung, Hinweise und Blocknamen werden übernommen, zuordnung nie überschrieben; ohne pages gelten die Gliederungsblöcke der Vorlage. Figma-IDs bleiben beim .fig-Import erhalten, die Dateien passen also zu den bisherigen. Liefert files (Pfad → Text, unverändert ins Katalogverzeichnis schreiben; CLI: moqli katalog-export), befunde (neue/verschwundene Seiten und Sets, Sets ohne Katalogeintrag, verwaiste Beschreibungen) und links (Moqli-Deep-Link je Set). Mit vorlage.achsenMd (bisherige figma-achsen.md) erzeugt es auch figma-achsen.md neu aus den Daten. vorhandeneBeschreibungen (Dateinamen in beschreibungen/ des Ziels) meldet verwaiste Beschreibungen (keiner Seite mit Doku-Rahmen mehr zugeordnet – der Generator läse sie weiter) unter verwaist; aufraeumen: true listet sie in entfernen zum Löschen. Grenzen: Beschreibungen entstehen heuristisch aus dem Aufbau der Doku-Rahmen (Überschriften 18–27 px, Titel ab 28 px) – vor dem Übernehmen gegenlesen.",
    input: {
      fileId,
      version: z.number().int().min(1).optional().describe("gespeicherte Version statt des Live-Stands"),
      datei: z.string().max(80).optional().describe("Schlüssel der Datei für figma-achsen.json (wie in storybook/figma.config.json); Standard: Vorlage bzw. Dateiname"),
      vorlage: z.object({
        achsen: z.record(z.string(), z.unknown()).optional().describe("bisherige figma-achsen.json"),
        seiten: z.record(z.string(), z.unknown()).optional().describe("bisherige figma-seiten.json"),
        achsenMd: z.string().max(2_000_000).optional().describe("bisherige figma-achsen.md: wird dann aus den Daten neu erzeugt (Vorspann bleibt) und steht in files"),
      }).optional(),
      vorhandeneBeschreibungen: z.array(z.string().max(300)).max(5000).optional().describe("Dateinamen im Ordner beschreibungen/ des Ziels (z. B. \"alerts.json\", \"alerts.md\"): solche, die keiner Seite mit Doku-Rahmen mehr gehören, erscheinen als Befund und in verwaist"),
      aufraeumen: z.boolean().optional().describe("mit vorhandeneBeschreibungen: verwaiste Beschreibungen in entfernen auflisten (diese Dateien im Ziel löschen; die CLI mit --aufraeumen löscht sie selbst)"),
      pages: z.array(z.string()).max(200).optional().describe("nur diese Seiten (Name oder ID)"),
      docPattern: z.string().max(200).optional().describe("regulärer Ausdruck für Doku-Rahmen (Standard dokumentation|documentation, ohne Groß-/Kleinschreibung)"),
      only: z.array(z.enum(["achsen", "seiten", "beschreibungen"])).optional().describe("nur diese Dateiarten"),
      markdown: z.boolean().optional().describe("beschreibungen/*.md mitliefern (Standard ja)"),
      links: z.boolean().optional().describe("zusätzlich moqli-links.json (Deep-Link je Set) in files"),
      datum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Datum für „erzeugt“ (Standard heute)"),
    },
    async run(ctx, i) {
      return { json: await catalogExport(ctx, i) };
    },
  }),
];

export async function catalogExport(ctx: QueryContext, i: {
  fileId: string; version?: number | undefined; datei?: string | undefined; vorlage?: { achsen?: Record<string, unknown> | undefined; seiten?: Record<string, unknown> | undefined } | undefined;
  pages?: string[] | undefined; docPattern?: string | undefined; only?: ("achsen" | "seiten" | "beschreibungen")[] | undefined; markdown?: boolean | undefined; links?: boolean | undefined; datum?: string | undefined;
  vorhandeneBeschreibungen?: string[] | undefined; aufraeumen?: boolean | undefined;
}) {
  const { d, source } = await loadSource(ctx, i.fileId, i.version);
  let docPattern: RegExp | undefined;
  if (i.docPattern) { try { docPattern = new RegExp(i.docPattern, "i"); } catch { throw bad(`docPattern ist kein gültiger regulärer Ausdruck: ${i.docPattern}`); } }
  const vorlage = (i.vorlage ?? {}) as CatalogTemplate;
  const datei = i.datei ?? (typeof vorlage.achsen?.datei === "string" ? vorlage.achsen.datei : seitenSchluessel(d.meta.name));
  const quelle = `Moqli-Datei „${d.meta.name}“ (${source.kind === "version" ? `Version ${source.version}` : source.dirty ? "Live-Stand" : `Version ${source.version}`})`;
  const r = exportCatalog(d.document, d.children, {
    datei, quelle, datum: i.datum ?? new Date().toISOString().slice(0, 10), vorlage,
    ...(i.pages?.length ? { pages: i.pages } : {}), ...(docPattern ? { docPattern } : {}),
    link: (p, n) => fileLink(ctx.baseUrl, i.fileId, p, n),
  });
  const files = catalogFiles(r, { ...(i.only ? { only: i.only } : {}), markdown: i.markdown !== false, links: !!i.links });
  const sets = r.achsen.pages.reduce((a, p) => a + p.sets.length, 0);
  const verwaist = i.vorhandeneBeschreibungen ? verwaisteBeschreibungen(r, i.vorhandeneBeschreibungen) : [];
  const befund = verwaistBefund(verwaist, false);
  return {
    fileId: i.fileId, quelle, datei,
    stats: { seiten: r.seiten.seiten.length, sets, beschreibungen: Object.keys(r.beschreibungen).length, rundlauf: Object.values(r.beschreibungen).filter((b) => b.rundlauf).length },
    befunde: befund && !i.aufraeumen ? [...r.befunde, befund] : r.befunde,
    files,
    ...(i.vorhandeneBeschreibungen ? { verwaist } : {}),
    ...(i.aufraeumen && verwaist.length ? { entfernen: verwaist.map((v) => v.pfad) } : {}),
    links: r.links,
    hinweis: `files unverändert ins Katalogverzeichnis schreiben (z. B. katalog/struktur)${i.aufraeumen && verwaist.length ? ", die Dateien in entfernen dort löschen" : ""} und danach den Generator laufen lassen; moqli katalog-export erledigt beides bis auf den Generator.`,
  };
}

export async function compareResponse(ctx: QueryContext, id: string, i: CompareRequest & { limit?: number | undefined; cursor?: string | undefined }) {
  const limit = i.limit ?? 200;
  const { result, stamp, scope, before } = await computeCompare(ctx, id, i);
  const cur = i.cursor ? decodeCursor(i.cursor) : undefined;
  if (cur && cur.s !== stamp) throw Object.assign(new Error("Einer der Stände hat sich seit dem ersten Abschnitt geändert (oder die Parameter). Von vorn beginnen oder vorher mit get_dump keep: true einen Schnappschuss anlegen."), { statusCode: 409 });
  const o = cur?.o ?? 0;
  const more = o + limit < Math.max(result.added.length, result.removed.length, result.changed.length);
  return {
    fileId: id, from: before, to: result.to, scope, counts: result.counts, offset: o, limit,
    nextCursor: more ? encodeCursor({ o: o + limit, s: stamp }) : null,
    added: result.added.slice(o, o + limit), removed: result.removed.slice(o, o + limit), changed: result.changed.slice(o, o + limit),
    ...(o === 0 ? { variables: result.variables, variableCollections: result.variableCollections, styles: result.styles, annotations: result.annotations } : {}),
  };
}

// ---------------------------------------------------------------- REST

const flag = (v: unknown) => v === "1" || v === "true";
const dumpParams = z.object({
  nodeId: z.string().optional(), version: z.coerce.number().int().min(1).optional(), snapshot: z.string().optional(),
  resolveInstances: z.string().optional(), derived: z.string().optional(), raw: z.string().optional(), fields: z.string().optional(),
});

/**
 *   GET  /api/files/:id/dump?nodeId&version&resolveInstances=1&derived=1&raw=1&fields=a,b&snapshot=<id>   ganzer Dump (gzip bei Accept-Encoding)
 *   GET  /api/files/:id/dumps                                                                             gespeicherte Schnappschüsse
 *   POST /api/files/:id/compare   { …wie compare_versions }                                               für Dumps über 10 MB (bis 512 MB)
 */
export function dumpRoutes(app: FastifyInstance, s: Services) {
  const exportCheck = async (req: { principal: Principal }, id: string) => {
    const { role } = await s.access.requireFile(req.principal, id, "read");
    if (!exportAllowed(role, (await s.files.get(id))?.viewerExport ?? true)) throw httpError(403, "Export ist für diese Datei gesperrt.");
  };
  app.get("/api/files/:id/dump", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await exportCheck(req, id);
    const q = parse(dumpParams, req.query);
    const ctx = s.queryContext(req.principal, req.host);
    const d = q.snapshot ? await loadSnapshot(ctx, id, q.snapshot)
      : await fullDump(ctx, id, { nodeId: q.nodeId, version: q.version, resolveInstances: flag(q.resolveInstances), derived: flag(q.derived), raw: flag(q.raw), ...(q.fields ? { fields: q.fields.split(",").map((x) => x.trim()).filter(Boolean) } : {}) });
    const body = JSON.stringify(d);
    reply.header("content-type", "application/json; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="moqli-dump-${id}${d.snapshotId ? `-${d.snapshotId}` : ""}.json"`);
    if (/\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) return reply.header("content-encoding", "gzip").send(gzipSync(body));
    return reply.send(body);
  });
  app.get("/api/files/:id/dumps", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return { snapshots: await listSnapshots(s.queryContext(req.principal, req.host), id), max: MAX_SNAPSHOTS };
  });
  app.post("/api/files/:id/compare", { bodyLimit: 512 * 1024 * 1024 }, async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const schema = z.object(dumpQueries.find((q) => q.name === "compare_versions")!.input).omit({ fileId: true });
    const b = parse(schema, req.body ?? {}) as CompareRequest & { limit?: number; cursor?: string };
    return compareResponse(s.queryContext(req.principal, req.host), id, b);
  });
}
