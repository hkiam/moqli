/**
 * Dateiweite Abfragen für seitenweise geöffnete große Dateien (docs/19, Phase 2.5; ADR 0006). Der Browser kennt dann
 * nur die geladenen Seiten; was die ganze Datei braucht, rechnet der Server über dem gespeicherten Stand – mit
 * denselben Modellfunktionen wie der Browser bei kleinen Dateien (filequeries.ts).
 *
 * **Seite für Seite statt Volldokument:** Mit Ablage v2 (storagev2.ts) wird je Seite nur deren Paket samt Hülle
 * gelesen (`v2SourceFor`, Teile im LRU der Seitenpakete), ausgewertet und wieder freigegeben – der Speicher hängt an
 * der größten Seite, nicht an der Datei. Ohne v2 dient das gespeicherte Client-Dokument als Quelle (`sourceFor`,
 * geteilt mit den Seitenpaketen, keine zusätzliche Kopie). Zwischen den Seiten gibt der Server die Ereignisschleife
 * frei. Ergebnisse werden je Dokumentstand (Datei@Version) gemerkt; sie sind klein gegenüber dem Dokument.
 *
 *   GET /api/files/:id/index/components                     Katalog lokaler Komponenten, Verzeichnis für Prüfregeln, Instanzzahlen
 *   GET /api/files/:id/index/components/:nodeId/preview.png Vorschaubild einer Komponente (serverseitig gerendert, gemerkt)
 *   GET /api/files/:id/index/instances/:componentId          Instanzen einer Komponente bzw. eines Sets mit Seite
 *   GET /api/files/:id/index/libraries                      Bibliotheksnutzung, Figma-Kopien, veraltete Inhalte
 *   GET /api/files/:id/index/search?q=&target=&case=&word=&regex=  Suchen über alle Seiten
 *   GET /api/files/:id/index/texts                          Texte mit Übersetzungsschlüssel (Quelltexte)
 *   GET /api/files/:id/index/lint                           Prüfregeln über alle Seiten
 *
 * Reihenfolgen innerhalb der Listen (Bibliotheken, Instanzen, Schlüssel) folgen den Seiten, nicht der Knotenfolge des
 * Volldokuments; die Inhalte sind gleich (Tests vergleichen ohne Reihenfolge).
 */
import vm from "node:vm";
import { createHash } from "node:crypto";
import {
  buildChildIndex, deprecatedUsage, figmaCopies, findMatches, findPattern, localComponentGroups, pagePackage, resolveTree, sourceTexts,
  type CatalogGroup, type ComponentStub, type DeprecatedUse, type FindHit, type FindOptions, type MoqliDocument, type Node, type NodeId, type SourceText,
} from "@moqli/model";
import { componentNameIndex, lintContext, lintTree, type LintConfig, type LintContext, type LintIssue, type LintSummary } from "@moqli/io-code";
import { httpError } from "./access.ts";
import { sourceFor, v2SourceFor, type Source } from "./pagepackage.ts";
import { renderNodePng } from "./queries.ts";
import type { Services } from "./services.ts";

export interface ComponentIndex {
  version: number;
  /** lokale Komponenten je Seite (Assets-Panel, Palette) */
  groups: CatalogGroup[];
  /** alle Komponenten und Sets (auch Bibliothekskopien), schmal – Verzeichnis für Prüfregeln */
  components: ComponentStub[];
  /** Instanzen je Komponente bzw. Set in der ganzen Datei */
  instanceCounts: Record<NodeId, number>;
}

export interface LibraryUseIndex {
  version: number;
  /** je Bibliothek (Datei-ID): älteste übernommene Version, Schlüssel und lokale Kopien (Komponenten/Sets) */
  libraries: { id: string; version: number; components: string[]; styles: string[]; variables: string[]; localIds: NodeId[] }[];
  figmaCopies: ReturnType<typeof figmaCopies>;
  /** Verwendungen veralteter Komponenten, Variablen und Stile (verwendende Ebenen gezählt, die ersten 50 genannt) */
  deprecated: (Omit<DeprecatedUse, "nodes"> & { count: number; nodes: NodeId[] })[];
}

export interface InstanceList { version: number; componentId: NodeId; total: number; instances: { id: NodeId; name: string; pageId?: NodeId }[]; truncated: boolean }
export interface SearchResult { version: number; total: number; hits: FindHit[]; truncated: boolean }
export interface TextIndex { version: number; texts: SourceText[] }
export interface LintResult { version: number; summary: LintSummary; issues: LintIssue[]; truncated: boolean; pages: { id: string; name: string; issues: number }[] }

/** Höchstzahlen in Antworten */
export const INDEX_LIMITS = { instances: 2000, search: 500, lint: 2000, valueChars: 400 };

// ---------- Quellen: Seite für Seite ----------

export interface PageRef { id: NodeId; name: string; internal?: boolean }
/** Liefert je Seite eine Quelle, die diese Seite vollständig samt Hülle (Komponenten, Tabellen) enthält */
export type PageSources = (pages: PageRef[]) => AsyncGenerator<{ page: PageRef; src: Source }>;

const tick = () => new Promise<void>((r) => setImmediate(r));

/** Alle Seiten aus einem vollständigen Dokument (Ablage ohne v2, Tests) */
export function wholeDocumentPages(load: () => Promise<Source>): PageSources {
  return async function* (pages) {
    if (!pages.length) return;
    const src = await load();
    for (const page of pages) { yield { page, src }; await tick(); }
  };
}

/** Seiten aus der Ablage: v2 je Seite nur deren Teile, sonst das gespeicherte Client-Dokument */
function storedPages(s: Services, fileId: string, version: number): PageSources {
  return async function* (pages) {
    if (!pages.length) return;
    const first = await v2SourceFor(s.files, fileId, version, { pages: [pages[0]!.id], nodes: [] });
    if (!first) { yield* wholeDocumentPages(() => sourceFor(s, fileId, version))(pages); return; }
    yield { page: pages[0]!, src: first };
    for (const page of pages.slice(1)) {
      await tick();
      const src = await v2SourceFor(s.files, fileId, version, { pages: [page.id], nodes: [] });
      if (src) yield { page, src };
    }
  };
}

/** Knoten im Teilbaum einer Seite (ohne die Seite selbst) */
function subtreeOf(src: Source, pageId: NodeId): Node[] {
  const out: Node[] = [];
  const stack = [...(src.children.get(pageId) ?? [])];
  while (stack.length) { const n = stack.pop()!; out.push(n); for (const c of src.children.get(n.id) ?? []) stack.push(c); }
  return out;
}

/** je Dokument einmal rechnen (ohne v2 liefern alle Seiten dasselbe Volldokument) */
function perDoc<T>(cache: WeakMap<MoqliDocument, T>, doc: MoqliDocument, make: () => T): T {
  let v = cache.get(doc);
  if (v === undefined) cache.set(doc, (v = make()));
  return v;
}
const groupsCache = new WeakMap<MoqliDocument, CatalogGroup[]>();
const lintCtxCache = new WeakMap<MoqliDocument, LintContext>();

// ---------- Ein Durchlauf über alle Seiten: Katalog, Instanzen, Bibliotheken, Texte ----------

export interface FileScan {
  groups: CatalogGroup[];
  components: ComponentStub[];
  instances: Map<NodeId, { id: NodeId; name: string; pageId: NodeId }[]>;
  libraries: LibraryUseIndex["libraries"];
  figmaCopies: LibraryUseIndex["figmaCopies"];
  deprecated: DeprecatedUse[];
  texts: SourceText[];
}

/** Alle Seiten (auch interne) durchgehen; je Seite zählen nur ihre eigenen Knoten, die Hülle zählt bei ihrer Seite */
export async function scanFile(pages: PageRef[], sources: PageSources): Promise<FileScan> {
  const internal = new Set(pages.filter((p) => p.internal).map((p) => p.id));
  const groups: CatalogGroup[] = [];
  const components: ComponentStub[] = [];
  const instances = new Map<NodeId, { id: NodeId; name: string; pageId: NodeId }[]>();
  const libs = new Map<string, LibraryUseIndex["libraries"][number]>();
  const libAt = (r: { id: string; version: number }) => {
    let e = libs.get(r.id);
    if (!e) libs.set(r.id, (e = { id: r.id, version: r.version, components: [], styles: [], variables: [], localIds: [] }));
    e.version = Math.min(e.version, r.version);
    return e;
  };
  let figmaComponents = 0;
  const deprecated = new Map<string, DeprecatedUse>();
  const texts = new Map<string, SourceText>();
  let head: MoqliDocument | undefined;
  for await (const { page, src } of sources(pages)) {
    const { doc } = src;
    head ??= doc;
    const nodes = subtreeOf(src, page.id);
    if (!internal.has(page.id)) groups.push(...perDoc(groupsCache, doc, () => localComponentGroups(doc, src.children, internal)).filter((g) => g.id === page.id));
    for (const n of nodes) {
      if (n.library) libAt(n.library).components.push(n.library.key);
      if (n.type === "component" || n.type === "component-set") {
        components.push({ id: n.id, type: n.type, name: n.name, parentId: n.parentId, size: n.size, ...(n.library ? { library: n.library } : {}) });
        if (n.library) libAt(n.library).localIds.push(n.id);
        else if (n.ext?.figma?.["sourceLibraryKey"] && doc.nodes[n.parentId ?? ""]?.type !== "component-set") figmaComponents++;
      }
      if (n.type === "instance" && n.component) {
        const add = (k: NodeId) => { const e = { id: n.id, name: n.name, pageId: page.id }; const l = instances.get(k); if (l) l.push(e); else instances.set(k, [e]); };
        const c = n.component.componentId;
        add(c);
        const set = doc.nodes[c]?.parentId;
        if (set && doc.nodes[set]?.type === "component-set") add(set);
      }
    }
    // veraltete Inhalte: Funktion des Modells, Verwendungen auf die Knoten dieser Seite (samt Seitenknoten) begrenzt
    const mine = new Set(nodes.map((n) => n.id)).add(page.id);
    for (const u of deprecatedUsage(doc)) {
      const own = u.nodes.filter((id) => mine.has(id));
      if (!own.length) continue;
      const k = `${u.kind}:${u.id}`;
      const have = deprecated.get(k);
      if (have) have.nodes.push(...own); else deprecated.set(k, { ...u, nodes: own });
    }
    // Texte: Funktion des Modells über den Knoten dieser Seite, Schlüssel seitenübergreifend zusammengeführt
    for (const t of sourceTexts({ ...doc, nodes: Object.fromEntries(nodes.map((n) => [n.id, n])) }).values()) {
      const e = texts.get(t.key);
      if (!e) { texts.set(t.key, { ...t, nodes: [...t.nodes], ...(t.variants ? { variants: [...t.variants] } : {}) }); continue; }
      e.nodes.push(...t.nodes);
      for (const v of [t.text, ...(t.variants ?? [])]) if (v !== e.text && !e.variants?.includes(v)) (e.variants ??= []).push(v);
    }
  }
  // Tabellen (Stile, Variablen) stehen vollständig in jedem Paket
  let fc = { components: 0, styles: 0, variables: 0, total: 0 };
  if (head) {
    for (const st of Object.values(head.styles ?? {})) if (st.library) libAt(st.library).styles.push(st.library.key);
    for (const v of Object.values(head.variables)) if (v.library) libAt(v.library).variables.push(v.library.key);
    fc = figmaCopies({ ...head, nodes: {} });
  }
  return {
    groups, components, instances, libraries: [...libs.values()],
    figmaCopies: { ...fc, components: figmaComponents, total: fc.styles + fc.variables + figmaComponents },
    deprecated: [...deprecated.values()].sort((a, b) => b.nodes.length - a.nodes.length || a.name.localeCompare(b.name)),
    texts: [...texts.values()],
  };
}

/** Suche Seite für Seite; reguläre Ausdrücke aus der Anfrage laufen mit Zeitgrenze über alle Seiten (ReDoS) */
export async function searchPages(pages: PageRef[], sources: PageSources, o: FindOptions, limit = INDEX_LIMITS.search, timeoutMs = 2000): Promise<{ total: number; hits: FindHit[] }> {
  if (!findPattern(o)) return { total: 0, hits: [] };
  const hits: FindHit[] = [];
  let total = 0, budget = timeoutMs;
  for await (const { page, src } of sources(pages)) {
    const t0 = performance.now();
    let found: FindHit[];
    try {
      found = vm.runInNewContext("run()", { run: () => findMatches(src.doc, src.children, [page.id], o) }, { timeout: Math.max(1, Math.round(budget)) }) as FindHit[];
    } catch (e) {
      if ((e as { code?: string }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw httpError(422, "Die Suche dauert zu lange – bitte einen einfacheren Suchausdruck verwenden.");
      throw e;
    }
    budget -= performance.now() - t0;
    total += found.length;
    for (const h of found) if (hits.length < limit) hits.push(cutHit({ ...h, pageId: page.id }));
  }
  return { total, hits };
}

/** lange Texte um den ersten Treffer kürzen (die Liste zeigt nur einen Ausschnitt) */
function cutHit(h: FindHit): FindHit {
  if (h.value.length <= INDEX_LIMITS.valueChars) return { ...h, ranges: h.ranges.slice(0, 20) };
  const [a] = h.ranges[0]!;
  const from = Math.max(0, a - 100);
  const value = h.value.slice(from, from + INDEX_LIMITS.valueChars);
  return { ...h, value, ranges: h.ranges.map(([x, y]) => [x - from, y - from] as [number, number]).filter(([x, y]) => x >= 0 && y <= value.length).slice(0, 20) };
}

/**
 * Prüfregeln über alle sichtbaren Seiten wie `lint_file`, Seite für Seite und blockweise (Ereignisschleife frei nach
 * spätestens 30 ms): Komponentenverzeichnis und Instanzzahlen der ganzen Datei aus dem Durchlauf (`scan`), aufgelöste
 * Bäume werden nicht gesammelt. Abweichung: „missing-component“ nennt den Bibliotheksnamen nur, wenn die Bibliothek
 * im Paket der Seite vorkommt (Hinweistext, Befund gleich).
 */
export async function lintPages(pages: PageRef[], sources: PageSources, scan: Pick<FileScan, "components" | "instances">, config: LintConfig, version: number, limit = INDEX_LIMITS.lint): Promise<LintResult> {
  const byId = new Map(scan.components.map((c) => [c.id, c]));
  const componentNames = componentNameIndex(scan.components, (id) => byId.get(id));
  const instanceCounts = new Map([...scan.instances].map(([k, v]) => [k, v.length]));
  const issues: LintIssue[] = [];
  // Zusammenfassung laufend zählen statt alle Befunde zu sammeln
  const summary: LintSummary = { errors: 0, warnings: 0, infos: 0, byRule: {} };
  let total = 0;
  const perPage: LintResult["pages"] = [];
  let since = performance.now();
  for await (const { page, src } of sources(pages)) {
    const { doc, children } = src;
    const pre: LintContext = { ...perDoc(lintCtxCache, doc, () => lintContext(doc)), componentNames, instanceCounts };
    let count = 0;
    for (const n of pre.topLevel!.get(page.id) ?? []) {
      const t = resolveTree(doc, n.id, { children, includeHidden: true });
      if (t) {
        for (const i of lintTree(doc, t, config, { ...pre, page: page.name, overlapOnce: true })) {
          count++; total++;
          if (i.severity === "error") summary.errors++; else if (i.severity === "warning") summary.warnings++; else summary.infos++;
          summary.byRule[i.rule] = (summary.byRule[i.rule] ?? 0) + 1;
          if (issues.length < limit) issues.push(i);
        }
      }
      if (performance.now() - since > 30) { await tick(); since = performance.now(); }
    }
    perPage.push({ id: page.id, name: page.name, issues: count });
  }
  return { version, summary, issues, truncated: total > issues.length, pages: perPage };
}

// ---------- Abfragen mit Merkspeicher ----------

interface Entry {
  scan?: Promise<FileScan>; lint: Map<string, Promise<LintResult>>;
  /** geschätzter Heap der Übersicht */ bytes?: number;
  /** geschätzter Heap der gemerkten Prüfergebnisse je Regelwerk */ lintBytes?: Map<string, number>;
}
/** geschätzter Heap eines Eintrags (Übersicht und Prüfergebnisse) */
const entryBytes = (e: Entry) => (e.bytes ?? 0) + [...(e.lintBytes?.values() ?? [])].reduce((a, b) => a + b, 0);

/** gemerkte Ergebnisse je Datei@Version (wenige Dateien; ältere Stände derselben Datei fallen sofort weg) */
const INDEX_MAX = 8;
/**
 * Speicherbudget der gemerkten Übersichten (Strang X): bei 100k Knoten ≈ 100 MB je Datei (Instanzlisten, Texte) –
 * acht solcher Dateien wären ≈ 0,8 GB. Geschätzt aus den Einträgen; die zuletzt genutzte Datei bleibt immer.
 * Einstellbar mit MOQLI_INDEX_CACHE_MB.
 */
export const INDEX_CACHE_MB_DEFAULT = 256;
let indexBudget = (Number(process.env["MOQLI_INDEX_CACHE_MB"]) || INDEX_CACHE_MB_DEFAULT) * 1024 * 1024;
/** Budget setzen (Tests) */
export function setIndexBudget(bytes: number) { indexBudget = bytes; }
const entries = new Map<string, Entry>();
function entryFor(fileId: string, version: number): Entry {
  const key = `${fileId}@${version}`;
  let e = entries.get(key);
  if (e) { entries.delete(key); entries.set(key, e); return e; }
  for (const k of [...entries.keys()]) if (k.startsWith(`${fileId}@`)) entries.delete(k);
  e = { lint: new Map() };
  entries.set(key, e);
  while (entries.size > INDEX_MAX) entries.delete(entries.keys().next().value!);
  return e;
}
/** Grob geschätzter Heap einer Übersicht (Objekte, Zeichenketten zweifach) */
export function scanBytes(scan: FileScan): number {
  let b = 0;
  for (const l of scan.instances.values()) b += 64 + l.length * 120;
  for (const t of scan.texts) b += 120 + (t.key.length + t.text.length) * 2 + t.nodes.length * 48;
  for (const g of scan.groups) b += 100 + g.items.length * 300;
  b += scan.components.length * 300;
  for (const d of scan.deprecated) b += 200 + d.nodes.length * 48;
  return b;
}
/** Grob geschätzter Heap eines Prüfergebnisses */
export function lintBytes(r: LintResult): number {
  let b = 200 + r.pages.length * 100;
  for (const i of r.issues) b += 200 + JSON.stringify(i).length * 2;
  return b;
}
/**
 * Über dem Budget: älteste Dateien verwerfen. Bleiben immer: die zuletzt genutzte Datei und `keep` – der gerade
 * berechnete Eintrag (während seiner Berechnung können andere Dateien zuletzt genutzt worden sein).
 */
function trimEntries(keep?: Entry) {
  let total = 0;
  for (const e of entries.values()) total += entryBytes(e);
  for (const [k, e] of [...entries]) {
    if (total <= indexBudget || entries.size <= 1) break;
    const b = entryBytes(e);
    if (!b || e === keep || k === [...entries.keys()].at(-1)) continue;
    entries.delete(k);
    total -= b;
    indexStats.evicted++;
  }
}

/** Vorschaubilder (PNG) nach Bytes begrenzt */
const PREVIEW_CACHE_BYTES = 32 * 1024 * 1024;
const previews = new Map<string, Promise<Uint8Array>>();
const previewBytes = new Map<string, number>();
function trimPreviews() {
  let total = 0;
  for (const b of previewBytes.values()) total += b;
  for (const k of [...previews.keys()]) {
    if (total <= PREVIEW_CACHE_BYTES) break;
    total -= previewBytes.get(k) ?? 0;
    previews.delete(k); previewBytes.delete(k);
  }
}

/** Zähler für Tests: wie oft wirklich gerechnet wurde */
export const indexStats = { scans: 0, lint: 0, previews: 0, evicted: 0 };

/** Caches leeren (Tests) */
export function clearFileIndex() { entries.clear(); previews.clear(); previewBytes.clear(); for (const k of Object.keys(indexStats) as (keyof typeof indexStats)[]) indexStats[k] = 0; }

/** Gespeicherter Stand der Datei (Version und Seitenliste aus den Dateiangaben) */
export async function stateOf(s: Services, fileId: string) {
  const meta = await s.files.get(fileId);
  if (!meta) throw httpError(404, "Datei nicht gefunden");
  const version = meta.version ?? 0;
  const pages: PageRef[] = meta.pages.map((p) => ({ id: p.id, name: p.name, ...(p.internal ? { internal: true } : {}) }));
  return { version, pages, visible: pages.filter((p) => !p.internal), entry: entryFor(fileId, version), sources: storedPages(s, fileId, version) };
}

async function scanOf(s: Services, fileId: string) {
  const st = await stateOf(s, fileId);
  if (!st.entry.scan) {
    const p = (async () => { indexStats.scans++; const r = await scanFile(st.pages, st.sources); st.entry.bytes = scanBytes(r); trimEntries(st.entry); return r; })();
    p.catch(() => { if (st.entry.scan === p) delete st.entry.scan; });
    st.entry.scan = p;
  }
  return { st, scan: await st.entry.scan };
}

export async function componentIndex(s: Services, fileId: string): Promise<ComponentIndex> {
  const { st, scan } = await scanOf(s, fileId);
  return { version: st.version, groups: scan.groups, components: scan.components, instanceCounts: Object.fromEntries([...scan.instances].map(([k, v]) => [k, v.length])) };
}

export async function libraryIndex(s: Services, fileId: string): Promise<LibraryUseIndex> {
  const { st, scan } = await scanOf(s, fileId);
  return { version: st.version, libraries: scan.libraries, figmaCopies: scan.figmaCopies, deprecated: scan.deprecated.map((u) => ({ ...u, count: u.nodes.length, nodes: u.nodes.slice(0, 50) })) };
}

export async function instanceList(s: Services, fileId: string, componentId: NodeId): Promise<InstanceList> {
  const { st, scan } = await scanOf(s, fileId);
  const all = scan.instances.get(componentId) ?? [];
  return { version: st.version, componentId, total: all.length, instances: all.slice(0, INDEX_LIMITS.instances), truncated: all.length > INDEX_LIMITS.instances };
}

export async function textIndex(s: Services, fileId: string): Promise<TextIndex> {
  const { st, scan } = await scanOf(s, fileId);
  return { version: st.version, texts: scan.texts };
}

export async function searchIndex(s: Services, fileId: string, o: FindOptions, limit?: number): Promise<SearchResult> {
  const st = await stateOf(s, fileId);
  const r = await searchPages(st.visible, st.sources, o, limit);
  return { version: st.version, total: r.total, hits: r.hits, truncated: r.total > r.hits.length };
}

export async function lintIndex(s: Services, fileId: string, config: LintConfig): Promise<LintResult> {
  const { st, scan } = await scanOf(s, fileId);
  const key = createHash("sha1").update(JSON.stringify(config)).digest("hex");
  let p = st.entry.lint.get(key);
  if (!p) {
    const e = st.entry;
    p = (async () => {
      indexStats.lint++;
      const r = await lintPages(st.visible, st.sources, scan, config, st.version);
      // im Budget mitzählen, solange das Ergebnis gemerkt ist
      if (e.lint.get(key) === p) { (e.lintBytes ??= new Map()).set(key, lintBytes(r)); trimEntries(e); }
      return r;
    })();
    p.catch(() => { e.lint.delete(key); e.lintBytes?.delete(key); });
    e.lint.set(key, p);
    // je Stand höchstens wenige Regelwerke merken
    while (e.lint.size > 4) { const k = e.lint.keys().next().value!; e.lint.delete(k); e.lintBytes?.delete(k); }
  }
  return p;
}

/** Bilder eines (kleinen) Pakets: aus dem .fig-Archiv bzw. der Ablage, ohne die Datei ganz zu laden */
export async function imagesOf(s: Services, fileId: string, doc: MoqliDocument): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const h of Object.keys(doc.assets)) {
    const b = (await s.docs.archiveImage(fileId, h).catch(() => undefined)) ?? (await s.files.readAsset(fileId, h).catch(() => undefined));
    if (b) out.set(h, b);
  }
  return out;
}

/** Vorschau einer Komponente bzw. eines Sets (erste Variante): Paket aus Knoten samt Hülle rendern wie Thumbnails */
export async function componentPreview(s: Services, fileId: string, nodeId: NodeId, maxSide = 160): Promise<{ png: Uint8Array; version: number }> {
  const st = await stateOf(s, fileId);
  const key = `${fileId}@${st.version}|${nodeId}|${maxSide}`;
  let p = previews.get(key);
  if (p) { previews.delete(key); previews.set(key, p); return { png: await p, version: st.version }; }
  p = (async () => {
    // v2: nur Knoten samt Hülle lesen; sonst das gespeicherte Dokument
    const src = (await v2SourceFor(s.files, fileId, st.version, { pages: [], nodes: [nodeId] })) ?? (await sourceFor(s, fileId, st.version));
    const { doc, children } = src;
    let n = doc.nodes[nodeId];
    if (n?.type === "component-set") n = (children.get(n.id) ?? []).find((c) => c.type === "component") ?? n;
    if (!n || (n.type !== "component" && n.type !== "component-set")) throw httpError(404, "Komponente nicht gefunden");
    indexStats.previews++;
    const pkg = pagePackage(doc, children, [], [n.id]);
    const images = await imagesOf(s, fileId, pkg);
    return (await renderNodePng({ document: pkg, images, children: buildChildIndex(pkg) }, n.id, 2, maxSide)).png;
  })();
  previews.set(key, p);
  p.then((png) => { if (previews.get(key) === p) { previewBytes.set(key, png.length); trimPreviews(); } }, () => { previews.delete(key); });
  return { png: await p, version: st.version };
}
