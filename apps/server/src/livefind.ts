/**
 * Suchen und Ersetzen über alle Seiten des Live-Stands (docs/19, Strang M). Beim seitenweisen Bearbeiten großer
 * Dateien kennt der Browser nur Kopf und geladene Seiten; Suche und Ersetzen über „Alle Seiten“ laufen deshalb hier:
 *
 *   POST /api/files/:id/live/find          { query, target, caseSensitive?, wholeWord?, regex?, skip?: pageIds }
 *                                          → { total, hits (mit Seite), truncated }  (Live-Stand, auch ungespeichert)
 *   POST /api/files/:id/live/replace       { …Suche, replacement } → { opId, label, count, nodes, pages, skipped }
 *   POST /api/files/:id/live/replace/undo  { opId } → wie replace (Gegenvorgang; dessen opId stellt wieder her)
 *
 * Ersetzt wird als Änderungssatz über `LiveDocs.changeScoped`: Text-Layout mit den Server-Schriften wie bei
 * `propose_changes`, geschrieben werden nur Kopf und die Seiten der betroffenen Ebenen. Gemerkt werden je Vorgang
 * alter und neuer Wert jeder Ebene; Rückgängig setzt nur Ebenen zurück, die noch den ersetzten Wert haben (was
 * jemand anders inzwischen geändert hat, bleibt). Die Vorgänge liegen im Speicher und seit Strang X klein im
 * Objektspeicher (serverops.ts, je Datei die letzten 50) – Rückgängig funktioniert auch nach einem Neustart; nur ein
 * unbekannter bzw. verbrauchter Vorgang meldet 410, und der Editor verwirft den Schritt.
 */
import vm from "node:vm";
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import {
  addPaths, childrenOf, findPattern, OpError, planOps, reapplyChanges, replaceOps, updateNodes,
  type FindOptions, type MoqliDocument, type Node, type NodeId, type Op, type OpPlan, type ReplaceChange,
} from "@moqli/model";
import { httpError, type Principal } from "./access.ts";
import { INDEX_LIMITS, searchPages, wholeDocumentPages, type PageRef } from "./fileindex.ts";
import { childIndexOf, liveDocument } from "./livedocument.ts";
import { ServerOps } from "./serverops.ts";
import type { Services } from "./services.ts";

/** Höchstzahl ersetzter Ebenen je Vorgang (größere Mengen bitte eingrenzen) */
export const REPLACE_MAX = 10_000;
/** Zeitgrenze für reguläre Ausdrücke (Suchen bzw. Ersetzen über alle Seiten) */
const REGEX_MS = 2000;
/** gemerkte Vorgänge je Datei */
const MAX_OPS = 50;

export interface LiveFindResult { total: number; hits: import("@moqli/model").FindHit[]; truncated: boolean }
export interface LiveReplaceResult {
  opId: string;
  label: string;
  /** ersetzte Treffer (Vorkommen) bzw. beim Zurücknehmen zurückgesetzte Ebenen */
  count: number;
  /** geänderte Ebenen */
  nodes: number;
  /** beteiligte Seiten */
  pages: NodeId[];
  /** übersprungen, weil sich die Ebene inzwischen geändert hat (nur Rückgängig/Wiederholen) */
  skipped: number;
}

interface StoredOp { label: string; changes: ReplaceChange[] }
/** gemerkte Vorgänge (Speicher + Objektspeicher, Strang X) */
export const replaceStore = new ServerOps<StoredOp>("replace", MAX_OPS);

/** Speicher leeren wie nach einem Neustart (Tests; abgelegte Vorgänge bleiben) */
export function clearLiveReplace() { replaceStore.forgetMemory(); }

/** Sichtbare Seiten des Dokuments in Reihenfolge */
function visiblePages(doc: MoqliDocument): PageRef[] {
  return childrenOf(doc, doc.rootId, childIndexOf(doc)).filter((n) => n.type === "page" && !n.internal).map((n) => ({ id: n.id, name: n.name }));
}

/** Seite einer Ebene (über die Elternkette) */
function pageOfNode(doc: MoqliDocument, id: NodeId): NodeId | undefined {
  for (let cur: NodeId | null | undefined = id, i = 0; cur && i < 10_000; i++) {
    const n: Node | undefined = doc.nodes[cur];
    if (!n) return undefined;
    if (n.type === "page") return cur;
    cur = n.parentId;
  }
  return undefined;
}

/** Funktion mit Zeitgrenze (reguläre Ausdrücke aus der Anfrage, ReDoS) */
function limited<T>(fn: () => T): T {
  try { return vm.runInNewContext("run()", { run: fn }, { timeout: REGEX_MS }) as T; }
  catch (e) {
    if ((e as { code?: string }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw httpError(422, "Die Suche dauert zu lange – bitte einen einfacheren Suchausdruck verwenden.");
    throw e;
  }
}

/** Suche über alle sichtbaren Seiten des Live-Stands; `skip` = Seiten, die der Browser selbst durchsucht (geladen) */
export async function liveFind(s: Services, p: Principal, fileId: string, o: FindOptions, skip: NodeId[] = [], limit = INDEX_LIMITS.search): Promise<LiveFindResult> {
  await s.access.requireFile(p, fileId, "read");
  if (!findPattern(o)) return { total: 0, hits: [], truncated: false };
  const doc = await liveDocument(s.live, fileId);
  const children = childIndexOf(doc);
  const omit = new Set(skip);
  const r = await searchPages(visiblePages(doc).filter((pg) => !omit.has(pg.id)), wholeDocumentPages(async () => ({ doc, children })), o, limit, REGEX_MS);
  return { total: r.total, hits: r.hits, truncated: r.total > r.hits.length };
}

/** Änderungen schreiben (nur Kopf und Seiten der betroffenen Ebenen); liefert die tatsächlich geschriebenen */
async function write(s: Services, p: Principal, fileId: string, orgId: string, wanted: ReplaceChange[]): Promise<{ applied: ReplaceChange[]; skipped: number; pages: NodeId[] }> {
  if (!wanted.length) return { applied: [], skipped: 0, pages: [] };
  const before = await liveDocument(s.live, fileId);
  const pre: Op[] = wanted.map((c) => ({ op: "update", id: c.id, props: c.field === "name" ? { name: c.to } : { text: c.to } }));
  // Schriften vorab, außerhalb der Dateisperre (wie Änderungssätze)
  const layoutText = await s.fonts.layouter(orgId, before.nodes, pre);
  return s.live.changeScoped(p, fileId, (doc) => {
    // gegen den Stand in der Sperre: nur Ebenen, die noch den erwarteten Wert haben
    const r = reapplyChanges(doc, wanted);
    let plan: OpPlan;
    try { plan = planOps(doc, r.ops, { newId: () => `replace-${randomUUID()}`, layoutText }); }
    catch (e) { if (e instanceof OpError) throw httpError(400, e.message); throw e; }
    const pages = [...new Set(r.applied.map((c) => pageOfNode(doc, c.id)).filter((x): x is NodeId => !!x))];
    return { state: { plan, applied: r.applied, skipped: r.skipped, pages }, nodes: Object.keys(plan.updated) };
  }, (ydoc: Y.Doc, doc, st) => {
    ydoc.transact(() => {
      addPaths(ydoc, st.plan.paths, "agent");
      updateNodes(ydoc, Object.fromEntries(Object.entries(st.plan.updated).filter(([id]) => doc.nodes[id])), "agent");
    }, "agent");
    return { applied: st.applied, skipped: st.skipped, pages: st.pages };
  });
}

/** Alle Treffer auf allen sichtbaren Seiten ersetzen (Live-Stand) */
export async function liveReplace(s: Services, p: Principal, fileId: string, o: FindOptions, replacement: string): Promise<LiveReplaceResult> {
  const { orgId } = await s.access.requireFile(p, fileId, "write");
  if (!findPattern(o)) throw httpError(400, "Suchbegriff fehlt oder ist ungültig");
  const doc = await liveDocument(s.live, fileId);
  const children = childIndexOf(doc);
  const pages = visiblePages(doc).map((pg) => pg.id);
  const r = limited(() => replaceOps(doc, children, pages, o, replacement));
  if (r.changes.length > REPLACE_MAX) throw httpError(422, `Zu viele Treffer (${r.changes.length.toLocaleString("de-DE")} Ebenen) – bitte die Suche eingrenzen (höchstens ${REPLACE_MAX.toLocaleString("de-DE")}).`);
  const w = await write(s, p, fileId, orgId, r.changes);
  // Vorkommen nur für die tatsächlich ersetzten Ebenen zählen
  const done = new Set(w.applied.map((c) => c.id));
  const re = findPattern(o)!;
  const count = w.applied.length === r.changes.length ? r.count : limited(() => r.changes.filter((c) => done.has(c.id)).reduce((n, c) => n + [...c.from.matchAll(re)].length, 0));
  const label = `Ersetzen „${o.query}“ auf allen Seiten`;
  const opId = await replaceStore.remember(s.blobs, fileId, { label, changes: w.applied.map((c) => ({ ...c, from: c.to, to: c.from })) });
  await s.audit(p, { orgId, action: "file.replace", targetType: "file", targetId: fileId, data: { query: o.query, target: o.target, nodes: w.applied.length, pages: w.pages.length } });
  return { opId, label, count, nodes: w.applied.length, pages: w.pages, skipped: w.skipped };
}

/** Gemerkten Vorgang umkehren (Rückgängig bzw. Wiederholen); liefert den Gegenvorgang */
export async function liveReplaceUndo(s: Services, p: Principal, fileId: string, opId: string): Promise<LiveReplaceResult> {
  const { orgId } = await s.access.requireFile(p, fileId, "write");
  const claimed = await replaceStore.claim(s.blobs, fileId, opId);
  if (!claimed) throw Object.assign(httpError(410, "Dieses Ersetzen lässt sich nicht mehr zurücknehmen (schon zurückgenommen oder zu lange her)."), { code: "replace-gone" });
  const stored = claimed.op;
  // erst nach dem Schreiben verbrauchen: scheitert es, bleibt Rückgängig möglich
  let w: Awaited<ReturnType<typeof write>>;
  try { w = await write(s, p, fileId, orgId, stored.changes); }
  catch (e) { claimed.release(); throw e; }
  await claimed.done();
  const next = await replaceStore.remember(s.blobs, fileId, { label: stored.label, changes: w.applied.map((c) => ({ ...c, from: c.to, to: c.from })) });
  return { opId: next, label: stored.label, count: w.applied.length, nodes: w.applied.length, pages: w.pages, skipped: w.skipped };
}
