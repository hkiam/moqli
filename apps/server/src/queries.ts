/**
 * Lesende Abfragen – eine Definition für REST (/api/q/<name>) und MCP (Tool <name>).
 * Gleiches Prinzip wie die späteren Befehle (docs/04, 3.1): Schema zuerst, alle Zugänge daraus erzeugt.
 */
import { interactionsField, nodeInteractionTargets } from "./protoinfo.ts";
import type { BackupService } from "./backups.ts";
import { backupQueries } from "./backupqueries.ts";
import { adminQueries } from "./adminqueries.ts";
import type { AuditEntry } from "./services.ts";
import { z } from "zod";
import { PATTERNS, STARTERS, templateCatalog, type PatternKind, type StarterKind } from "./templates/index.ts";
import { checkCreates, type CreateFinding, type DesignRules, type LocalComponentsGate } from "@moqli/io-code";
import { ANNOTATION_PROPERTIES, backdropOf, checkAccessibility, LINT_RULES, lintContext, lintDocument, lintTree, summarizeLint, type LintConfig, checkContrast, checkTextExpansion, extractStrings, pseudoLocalize, colorToCss, componentFiles, componentInfo, exportTokens, generateReact, generateReactParts, nodeToCss, setUsedVariables, variableCssName, variablesUsedBy } from "@moqli/io-code";
import { applyPlan, countNodeVariableUses, unusedVariables, variableUsage, materializeTree, summarizePlan, LAYER_PROPS, buildChildIndex, componentCatalog, componentPropDefs, findByAddress, isPartial, pageOf, resolveTree, worldTransform, type MoqliDocument, type Node, type NodeId, type ResolvedNode } from "@moqli/model";
import { CATALOG_FILTER_KEY, CATALOG_KEEP, completeNodes, withCatalog } from "./scopedplan.ts";
import { packageDocumentFor, wantsPackages } from "./scopedread.ts";
import { catalogDocument, currentHead, currentPages, pageCatalog } from "./allpages.ts";
import type { PageContent } from "./livepages.ts";
import type { Libraries } from "./libraries.ts";
import { createContext, renderToPng } from "@moqli/render";
import { loadCanvasKit } from "@moqli/render/node";
import { exportAllowed, httpError, type Access, type Action, type Principal, type Role } from "./access.ts";
import type { DocumentService, LoadedDocument } from "./documents.ts";
import type { Annotation, Roundtrip } from "./roundtrip.ts";
import type { ChangeSets } from "./changesets.ts";
import { FEEDBACK_KINDS, FEEDBACK_STATUS, type Feedback } from "./feedback.ts";
import { a11yAnnotation } from "./routes/dev.ts";
import type { FileMeta, FileStore } from "./storage.ts";
import type { LiveDocs } from "./livedoc.ts";
import type { ServerFonts } from "./textfonts.ts";
import type { FontReport } from "./fontreport.ts";
import type { DataFetcher } from "./datafetch.ts";
import { l10nQueries } from "./l10nqueries.ts";
import { responsiveQueries } from "./responsivequeries.ts";
import { bindingQueries } from "./livebindings.ts";
import { codeQueries } from "./codequeries.ts";
import { agentPresenceQueries, reportAgent, screenLabel, type AgentPresenceSink } from "./agentpresence.ts";
import { dataQueries } from "./dataqueries.ts";
import { usabilityQueries } from "./usabilityqueries.ts";
import { protoQueries } from "./protoqueries.ts";
import { branchQueries } from "./branchqueries.ts";
import { requirementQueries } from "./reqqueries.ts";
import { specQueries } from "./specqueries.ts";
import { inspectQueries } from "./inspectqueries.ts";
import { readQueries } from "./readqueries.ts";
import { childLayers, componentDetail, findLayer, instanceDetails, layerFieldHooks, looseVariants, layerFields, pageBox, r2, rootLayer, type Layer } from "./layers.ts";
import { dumpQueries, fileLink, pageOfAddress } from "./dumpqueries.ts";
import type { Branches } from "./branches.ts";
import type { Requirements } from "./requirements.ts";
import type { Integrations } from "./integrations/service.ts";
import * as io from "@moqli/io-code";
import type { UsabilityTests } from "./usability.ts";
import { searchSymbols, symbolSet } from "./templates/symbols.ts";

/** Prototyp-Interaktionen je Ebene in get_node (Einhängepunkt aus layers.ts) */
layerFieldHooks.push((d, l) => interactionsField(d.document, l));

export interface QueryContext {
  /** Aufruf über MCP (Agenten bekommen dann z. B. Vorschaubilder mitgeliefert) */
  mcp?: boolean;
  files: FileStore;
  roundtrip: Roundtrip;
  changeSets: ChangeSets;
  feedback: Feedback;
  docs: DocumentService;
  /** Live-Stand (ungespeicherte Änderungen) lesen und ändern */
  live: LiveDocs;
  fonts: ServerFonts;
  /** Datenquellen von außen (REST, Microsoft Graph, Bilder) */
  data: DataFetcher;
  /** Usability-Tests auf Prototypen */
  usability: UsabilityTests;
  /** Branches, Review und Merge */
  branches: Branches;
  /** Anforderungen am Frame und Tickets */
  requirements: Requirements;
  /** Integrations-Plugins (Code-Ziele für generate_code) */
  integrations: Integrations;
  /** Präsenz von Agenten im Editor (Cursor, Status); fehlt in Hintergrundläufen */
  agents?: AgentPresenceSink;
  access: Access;
  principal: Principal;
  /** veröffentlichte Bibliotheken (Komponenten, Stile, Variablen) */
  libraries: Libraries;
  /** Aktueller Stand einer Datei: Live-Stand mit ungespeicherten Änderungen, sonst die letzte Version */
  loadDoc(fileId: string): Promise<LoadedDocument>;
  /**
   * Wie `loadDoc`, aber nur die Seiten der genannten Knoten (Adressen in Instanzen erlaubt) samt Hülle, Kopf und
   * Tabellen – bei großen Dateien ohne das ganze Dokument (scopedread.ts, docs/19 Phase 4 Strang S). Nur für Abfragen,
   * die auf der Seite der Knoten rechnen.
   */
  loadDocFor(fileId: string, nodeIds: string[], opts?: { /** Sets benutzter Komponenten mit allen Varianten (Strang V) */ fullSets?: boolean }): Promise<LoadedDocument>;
  /** Sicherungen (nur Instanz-Administration) */
  backups: BackupService;
  /** Protokolleintrag schreiben */
  audit(p: Principal, e: AuditEntry): Promise<void>;
  /**
   * REST-Route im selben Prozess mit diesem Principal aufrufen (Rechte, Scopes, Richtlinien und Protokoll wie über HTTP).
   * Fehler kommen als Error mit statusCode zurück; 204 liefert null.
   */
  api<T = unknown>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T>;
  /** Genutzte und fehlende Schriften einer Datei */
  fileFonts(fileId: string): Promise<FontReport>;
  /** Alle Dateien, die der Principal lesen darf. */
  visibleFiles(): Promise<(FileMeta & { project: string; role: Role })[]>;
  /** Öffentliche Adresse der Instanz (für Deep-Links), z. B. "https://moqli.example.org"; fehlt in Hintergrundläufen */
  baseUrl?: string;
}

export type QueryResult = { json: unknown } | { text: string } | { image: { data: string; mimeType: "image/png" | "image/jpeg" }; json?: unknown };

export interface Query<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: S;
  /** Benötigtes Recht an der Datei (fileId), Standard "read". */
  action?: Action;
  /** Löscht oder entzieht etwas (Hinweis für MCP-Clients) */
  destructive?: boolean;
  /** Gibt Inhalte als Bild oder Datei heraus: unterliegt der Exportsperre der Datei (Betrachter, Kommentierende) */
  export?: boolean;
  run(ctx: QueryContext, input: z.infer<z.ZodObject<S>>): Promise<QueryResult>;
}

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;

const fileId = z.string().describe("Datei-ID aus list_files");
const nodeId = z.string().describe('Knoten-ID (z. B. "3:4") oder Adresse innerhalb einer Instanz ("70:78;59:5042")');

const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });

/** Bibliothek per ID oder Name (genau, sonst Teilstring) unter den für die Datei sichtbaren */
async function findLibrary(ctx: { libraries: Libraries; principal: Principal }, fileId: string, library: string) {
  const all = await ctx.libraries.list(ctx.principal, fileId);
  const q = library.toLowerCase();
  const lib = all.find((l) => l.fileId === library) ?? all.find((l) => l.name.toLowerCase() === q) ?? all.find((l) => l.name.toLowerCase().includes(q));
  if (!lib) throw notFound(`Bibliothek ${library} (vorhanden: ${all.map((l) => l.name).join(", ") || "keine"})`);
  return lib;
}

/** Knoten als PNG (eigene Box, transparenter Hintergrund, längste Seite höchstens `maxSide` px) */
export async function renderNodePng(d: Pick<LoadedDocument, "document" | "images" | "children">, nodeId: string, scale: number, maxSide = 2400) {
  const doc = d.document;
  const n = doc.nodes[nodeId];
  if (!n) throw notFound(`Knoten ${nodeId}`);
  const page = n.type === "page" ? n.id : pageOf(doc, nodeId);
  const s = Math.min(scale, maxSide / Math.max(n.size.x || 1, n.size.y || 1));
  const rctx = createContext(await loadCanvasKit(), doc, d.images);
  rctx.children = d.children;
  const png = renderToPng(rctx, { pageId: page!, nodeId, region: { x: 0, y: 0, width: n.size.x, height: n.size.y }, scale: s, background: null });
  return { png, width: Math.round(n.size.x * s), height: Math.round(n.size.y * s), scale: s };
}

/**
 * Komponentenkatalog je Dokumentstand gemerkt (docs/19, Phase 4): Der gemerkte Live-Stand bleibt dasselbe Objekt,
 * bis sich die Datei ändert – wiederholte list_components-Aufrufe (Agenten fragen oft mehrmals) laufen dann nicht
 * erneut über alle Knoten.
 */
const catalogs = new WeakMap<MoqliDocument, Map<number, ReturnType<typeof componentCatalog>>>();
export function localCatalog(doc: MoqliDocument, children: Map<NodeId, Node[]>, maxValues: number): ReturnType<typeof componentCatalog> {
  let byMax = catalogs.get(doc);
  if (!byMax) catalogs.set(doc, (byMax = new Map()));
  let hit = byMax.get(maxValues);
  if (!hit) byMax.set(maxValues, (hit = componentCatalog(doc, children, 5000, { maxValues })));
  return hit;
}

/**
 * Dokument zum Rendern einer Ebene in einer Instanz bzw. einer ausgeblendeten Ebene: die äußerste Instanz wird wie
 * „Instanz lösen“ in echte Ebenen mit der Adresse als ID verwandelt (nur in dieser Kopie), die Ebene auf Wunsch
 * sichtbar gemacht. Die Knotentabelle wird flach kopiert, der Kinderindex nur für die neuen Ebenen ergänzt.
 */
export function layerDoc<D extends Pick<LoadedDocument, "document" | "images" | "children">>(d: D, address: string, showHidden: boolean): D {
  const [anchor, sub] = address.split(";");
  const doc = d.document;
  if (!anchor || !doc.nodes[anchor]) throw notFound(`Knoten ${address}`);
  const nodes: Record<string, Node> = { ...doc.nodes };
  const children = new Map(d.children);
  if (sub) {
    const mat = materializeTree(doc, anchor, { children: d.children });
    if (!mat[address]) throw notFound(`Knoten ${address}`);
    const lists = new Map<string, Node[]>();
    for (const n of Object.values(mat)) {
      nodes[n.id] = n;
      if (n.id !== anchor && n.parentId) { const l = lists.get(n.parentId); if (l) l.push(n); else lists.set(n.parentId, [n]); }
    }
    for (const id of Object.keys(mat)) children.set(id, lists.get(id) ?? []);
  }
  if (showHidden && nodes[address]) nodes[address] = { ...nodes[address]!, visible: true };
  return { ...d, document: { ...doc, nodes }, children };
}

/** Mehrere Knoten mit einem gemeinsamen Render-Kontext (für Doku-Pakete); fehlende Knoten werden übersprungen */
export async function renderNodesPng(d: Pick<LoadedDocument, "document" | "images" | "children">, ids: string[], scale: number, maxSide = 1200): Promise<Map<string, Uint8Array>> {
  const doc = d.document;
  const rctx = createContext(await loadCanvasKit(), doc, d.images);
  rctx.children = d.children;
  const out = new Map<string, Uint8Array>();
  for (const id of ids) {
    const n = doc.nodes[id];
    const page = n ? pageOf(doc, id) : undefined;
    if (!n || !page || n.size.x <= 0 || n.size.y <= 0) continue;
    const s = Math.min(scale, maxSide / Math.max(n.size.x, n.size.y));
    try { out.set(id, renderToPng(rctx, { pageId: page, nodeId: id, region: { x: 0, y: 0, width: n.size.x, height: n.size.y }, scale: s, background: null })); } catch { /* Bild fehlt dann */ }
  }
  return out;
}

function summarize(n: Node) {
  return {
    id: n.id, name: n.name, type: n.type,
    x: Math.round(n.transform[4] * 100) / 100, y: Math.round(n.transform[5] * 100) / 100,
    width: Math.round(n.size.x * 100) / 100, height: Math.round(n.size.y * 100) / 100,
    ...(n.visible ? {} : { visible: false }),
  };
}

/**
 * Komponente einer Instanz für Agenten: Name und Variante wie im Code, dazu die ID (für swap) und gesetzte
 * Instance-Swap-Eigenschaften. Fehlt die Komponente in der Datei (Bibliothek ohne Übernahme), steht das ausdrücklich da.
 */
function instanceInfo(doc: MoqliDocument, n: Node) {
  const c = n.component!;
  const info = componentInfo(doc, n);
  const name = (id: string) => { const x = doc.nodes[id]; if (!x) return `${id} (fehlt in der Datei)`; const set = x.parentId ? doc.nodes[x.parentId] : undefined; return set?.type === "component-set" ? `${set.name} (${x.name})` : x.name; };
  const comp = doc.nodes[c.componentId];
  const defs = comp ? componentPropDefs(doc, comp.id) : [];
  const swaps = Object.fromEntries(Object.entries(c.props ?? {}).flatMap(([k, v]) => {
    const def = defs.find((x) => x.id === k);
    return def?.type === "instance-swap" && typeof v === "string" ? [[def.name, name(v)]] : [];
  }));
  return {
    ...(info ?? { name: c.componentId, missing: true }), id: c.componentId,
    ...(Object.keys(swaps).length ? { swaps } : {}),
  };
}

function outline(d: LoadedDocument, id: string, depth: number): unknown {
  const n = d.document.nodes[id]!;
  const kids = d.children.get(id) ?? [];
  return {
    ...summarize(n),
    ...(n.component ? { component: instanceInfo(d.document, n) } : {}),
    ...(kids.length ? (depth > 0 ? { children: kids.map((k) => outline(d, k.id, depth - 1)) } : { childCount: kids.length }) : {}),
  };
}

function describeResolved(d: LoadedDocument, r: ResolvedNode, parent: Node | undefined, depth: number, a11y: Map<string, unknown> = new Map()): unknown {
  const n = r.node;
  const ann = a11y.get(r.address);
  return {
    address: r.address, name: n.name, type: n.type,
    ...(ann ? { a11y: ann } : {}),
    width: Math.round(n.size.x * 100) / 100, height: Math.round(n.size.y * 100) / 100,
    css: nodeToCss(d.document, n, parent ? { parent } : { isRoot: true }),
    ...(n.text ? { text: n.text.characters } : {}),
    ...(n.component ? { component: instanceInfo(d.document, n) } : {}),
    ...interactionsField(d.document, r),
    ...(r.children.length ? (depth > 0 ? { children: r.children.map((c) => describeResolved(d, c, n, depth - 1, a11y)) } : { childCount: r.children.length }) : {}),
  };
}

/**
 * Ebene für get_node: bisherige Felder (address, name, type, a11y, width, height, css, text, component, children bzw.
 * childCount) plus die Lesefelder aus layers.ts (visible, bounds, layout, styles, bindings, textRuns, stringKey,
 * overridden; bei Instanzen variant, properties, main, overrides in component).
 */
function describeLayer(d: LoadedDocument, l: Layer, cssParent: Node | undefined, depth: number, a11y: Map<string, unknown>, libs: Map<string, string>): unknown {
  const n = l.node;
  const ann = a11y.get(l.address);
  const kids = childLayers(d, l);
  return {
    address: l.address, name: n.name, type: n.type,
    ...(ann ? { a11y: ann } : {}),
    width: Math.round(n.size.x * 100) / 100, height: Math.round(n.size.y * 100) / 100,
    css: nodeToCss(d.document, n, cssParent ? { parent: cssParent } : { isRoot: true }),
    ...(n.text ? { text: n.text.characters } : {}),
    ...(n.component ? { component: { ...instanceInfo(d.document, n), ...instanceDetails(d, l, libs) } } : {}),
    ...layerFields(d, l, libs),
    ...(kids.length ? (depth > 0 ? { children: kids.map((c) => describeLayer(d, c, n, depth - 1, a11y, libs)) } : { childCount: kids.length }) : {}),
  };
}

/** Bibliotheksnamen nach Datei-ID (für main.library); Fehler ergeben eine leere Zuordnung */
export async function libraryNames(ctx: QueryContext, fileId: string): Promise<Map<string, string>> {
  try { return new Map((await ctx.libraries.list(ctx.principal, fileId)).map((l) => [l.fileId, l.name])); } catch { return new Map(); }
}

/**
 * Namenssuche auf einer Seite (ohne Instanzen) in Ebenenreihenfolge (Tiefensuche wie die Ebenenliste), höchstens
 * `limit` Treffer – Strang AK. Nur Ebenen mit Weg zur Seite zählen (wie `pageOf` im ganzen Dokument).
 */
function searchPage(c: PageContent, q: string, type: string | undefined, limit: number): ReturnType<typeof summarize>[] {
  const hits: ReturnType<typeof summarize>[] = [];
  const children = buildChildIndex({ nodes: c.nodes } as MoqliDocument);
  const stack = [...(children.get(c.pageId) ?? [])].reverse();
  while (stack.length && hits.length < limit) {
    const n = stack.pop()!;
    if ((!type || n.type === type) && n.name.toLowerCase().includes(q)) hits.push(summarize(n));
    const kids = children.get(n.id);
    if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  return hits;
}

/** Ebenenbaum einer Seite bis zur Tiefe (wie `outline`); Instanzen nur als Knoten – ihre Komponente ergänzt `withInstanceInfo` */
function pageOutline(c: PageContent, depth: number): unknown[] {
  const children = buildChildIndex({ nodes: c.nodes } as MoqliDocument);
  const walk = (n: Node, left: number): unknown => {
    const kids = children.get(n.id) ?? [];
    return {
      ...summarize(n),
      // für `instanceInfo` genügt die Komponentenangabe (der gemerkte Baum hält keine ganzen Knoten)
      ...(n.component ? { [INSTANCE]: { component: { componentId: n.component.componentId, ...(n.component.props ? { props: n.component.props } : {}) } } } : {}),
      ...(kids.length ? (left > 0 ? { children: kids.map((k) => walk(k, left - 1)) } : { childCount: kids.length }) : {}),
    };
  };
  return (children.get(c.pageId) ?? []).map((k) => walk(k, depth - 1));
}
const INSTANCE = "\u0000instance";

/** Instanz-Infos in einen Baum aus `pageOutline` eintragen (neue Objekte; der gemerkte Baum bleibt unverändert) */
function withInstanceInfo(doc: MoqliDocument, list: unknown[]): unknown[] {
  return list.map((x) => {
    const { [INSTANCE]: inst, children, ...rest } = x as Record<string, unknown> & { children?: unknown[] };
    const n = inst as Node | undefined;
    // gleiche Schlüsselreihenfolge wie `outline`: Kurzform, component, children/childCount
    const { childCount, ...base } = rest as Record<string, unknown>;
    return {
      ...base,
      ...(n ? { component: instanceInfo(doc, n) } : {}),
      ...(children ? { children: withInstanceInfo(doc, children) } : {}),
      ...(childCount !== undefined ? { childCount } : {}),
    };
  });
}

/** Höchstzahl aufgelöster Ebenen bei der Suche in Instanzen (große Dateien) */
const INSTANCE_SEARCH_BUDGET = 200_000;

/**
 * Namenssuche in Instanzen: nur Instanzen, deren Komponente (mit verschachtelten Komponenten) oder deren Overrides
 * einen passenden Namen enthalten, werden aufgelöst (Ergebnis je Komponente zwischengespeichert).
 */
function searchInInstances(d: LoadedDocument, q: string, type: string | undefined, limit: number, internal: Set<string>) {
  const doc = d.document;
  const memo = new Map<string, boolean>();
  const mayMatch = (id: string, seen: Set<string>): boolean => {
    const hit = memo.get(id);
    if (hit !== undefined) return hit;
    if (seen.has(id)) return false;
    seen.add(id);
    let found = false;
    const stack = [...(d.children.get(id) ?? [])];
    while (stack.length && !found) {
      const n = stack.pop()!;
      if (n.name.toLowerCase().includes(q)) found = true;
      else if (n.type === "instance" && n.component) found = mayMatch(n.component.componentId, seen) || (n.component.overrides.some((o) => o.props.name?.toLowerCase().includes(q) || !!o.props.swapComponentId));
      else stack.push(...(d.children.get(n.id) ?? []));
      if (!found && n.propRefs?.swap) found = true;
    }
    memo.set(id, found);
    return found;
  };
  const hits: Record<string, unknown>[] = [];
  let budget = INSTANCE_SEARCH_BUDGET, truncated = false;
  for (const inst of Object.values(doc.nodes)) {
    if (hits.length >= limit || truncated) break;
    if (inst.type !== "instance" || !inst.component) continue;
    // echte Instanz außerhalb einer anderen Instanz (Slot-Inhalte sind echte Kinder, ihre Instanzen zählen mit)
    const swapped = inst.component.overrides.some((o) => o.props.swapComponentId || o.props.name?.toLowerCase().includes(q)) || Object.values(inst.component.props ?? {}).some((v) => typeof v === "string" && !!doc.nodes[v]);
    if (!swapped && !mayMatch(inst.component.componentId, new Set())) continue;
    const page = pageOf(doc, inst.id);
    if (!page || internal.has(page)) continue;
    const root = rootLayer(d, inst.id);
    if (!root) continue;
    const walk = (l: Layer, names: string[]) => {
      for (const c of childLayers(d, l)) {
        if (hits.length >= limit) return;
        if (--budget < 0) { truncated = true; return; }
        if (!c.address.includes(";")) continue; // Slot-Inhalt: echte Ebene, findet die normale Suche
        const n = c.node;
        if ((!type || n.type === type) && n.name.toLowerCase().includes(q)) {
          const b = pageBox(c);
          hits.push({ address: c.address, name: n.name, type: n.type, instance: inst.id, path: [...names, l.node.name], x: r2(n.transform[4]), y: r2(n.transform[5]), width: r2(n.size.x), height: r2(n.size.y), pageX: r2(b.x), pageY: r2(b.y), ...(c.hidden ? { visible: false } : {}), pageId: page, pageName: doc.nodes[page]?.name });
        }
        walk(c, [...names, l.node.name]);
      }
    };
    const outer: string[] = [];
    for (let p = inst.parentId ? doc.nodes[inst.parentId] : undefined, i = 0; p && p.type !== "page" && i < 1000; p = p.parentId ? doc.nodes[p.parentId] : undefined, i++) outer.unshift(p.name);
    walk(root, outer);
  }
  return { hits, truncated };
}

/** Annotation knapp für Agenten: ohne Verwaltungsfelder */
export function compactAnnotation(a: Annotation) {
  return {
    id: a.id, kind: a.kind, address: a.address, name: a.name,
    ...(a.text ? { text: a.text } : {}),
    ...(Object.keys(a.properties).length ? { properties: a.properties } : {}),
    ...(a.measureTo ? { measureTo: a.measureTo, values: a.values } : {}),
    ...(a.missing ? { missing: true } : {}),
    ...(a.category ? { category: a.category.id, categoryName: a.category.name } : {}),
    // aus dem .fig-Import übernommen (erneuter Import ersetzt sie)
    ...(a.origin?.startsWith("figma:") ? { source: "figma" } : {}),
    by: a.createdBy?.name ?? a.createdVia,
  };
}

async function resolve(ctx: QueryContext, file: string, address: string, depth = 0, whole = false) {
  // generate_code schreibt verwendete Komponenten mit allen Varianten ihres Sets: Seitenpaket mit ganzen Sets (Strang V)
  const d = whole ? await ctx.loadDoc(file) : await loadForCode(ctx, file, [address]);
  const r = findByAddress(d.document, address, d.children, depth);
  if (!r) throw notFound(`Knoten ${address}`);
  return { d, r };
}

/**
 * Stand für Code und Code Connect an einzelnen Knoten (docs/19 Phase 4, Strang V): bei großen Dateien das Seitenpaket
 * der Knoten mit ganzen Sets (alle Varianten benutzter Komponenten samt Hülle) statt des ganzen Dokuments. Was darüber
 * hinaus die ganze Datei braucht, wird ergänzt bzw. fällt auf das ganze Dokument zurück:
 *   - Variablen-Modes an Ebenen: die in der ganzen Datei verwendeten Variablen (Seite für Seite, je Version gemerkt);
 *   - adaptive Instanzen, deren Varianten nicht vollständig im Paket liegen: ganzes Dokument.
 */
export async function loadForCode(ctx: QueryContext, fileId: string, ids: string[]): Promise<LoadedDocument> {
  const d = await ctx.loadDocFor(fileId, ids, { fullSets: true });
  const doc = d.document;
  if (!isPartial(doc)) return d;
  let modes = false, adaptive: string[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (n.variableModes && Object.keys(n.variableModes).length) modes = true;
    if (n.adaptive) adaptive.push(...Object.values(n.adaptive).filter((t): t is string => !!t));
  }
  if (adaptive.length) {
    const complete = completeNodes(doc, [], { fullSets: true });
    if (adaptive.some((t) => !complete.has(t))) return ctx.loadDoc(fileId);
    adaptive = [];
  }
  if (modes) {
    const used = await fileVariables(ctx.live, fileId);
    if (!used) return ctx.loadDoc(fileId);
    setUsedVariables(doc, used);
  }
  return d;
}

/** In der ganzen Datei verwendete Variablen (`variablesUsedBy`), Seite für Seite und je Version gemerkt; undefined: nicht seitenweise */
async function fileVariables(live: LiveDocs, fileId: string): Promise<Set<string> | undefined> {
  const r = await live.mapPages(fileId, "used-variables", (c) => [...Object.values(c.nodes).reduce((ids, n) => variablesUsedBy(n, ids), new Set<string>())]);
  if (!r) return undefined;
  const ids = new Set<string>();
  for (const n of Object.values(r.head.nodes)) variablesUsedBy(n, ids);
  for (const l of r.pages) for (const x of l) ids.add(x);
  return ids;
}

const hex = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/).describe("#rrggbb oder #rrggbbaa");
/** Tausch-Ziel: Komponente als Name oder ID, oder als Set mit gewünschten Variantenwerten */
const swapSpec = z.union([z.string().min(1).max(500), z.object({ component: z.string().min(1).max(500), variant: z.record(z.string().max(200), z.string().max(200)).optional() })]);
const padding = z.union([z.number().min(0), z.object({ top: z.number(), right: z.number(), bottom: z.number(), left: z.number() }).partial()]);
const ref = z.string().describe('Knoten-ID oder "$ref" eines vorherigen create');
/** Prototyp-Aktion in Befehlen (genau eine Aktionsart je Eintrag) */
const opActionFields = {
  navigate: ref, overlay: ref, swapOverlay: ref.describe("Overlay tauschen (oberstes offenes Overlay ersetzen)"),
  back: z.boolean(), close: z.boolean(), url: z.string().max(2000),
  overlayBySize: z.object({ compact: ref, regular: ref, wide: ref }).partial().describe("Mit overlay/swapOverlay: anderer Frame je Größenklasse des Bildschirms (compact < 600 px Telefon, regular 600–1023 px Tablet, wide ab 1024 px Desktop), z. B. Sheet-Frame fürs iPhone, Popover-Frame fürs iPad; fehlende Klasse nimmt die nächstkleinere. Ohne Angabe nimmt Moqli die Gerätefassung des Ziels (versionGroup) in der passenden Klasse"),
  sheet: z.object({ detents: z.array(z.number().gt(0).max(1)).max(5), grabber: z.boolean(), dismissible: z.boolean(), on: z.array(z.enum(["compact", "regular", "wide"])).max(3) }).partial().describe("Mit overlay: als Sheet von unten mit Rastpunkten (Anteil der Höhe, Standard [0.5, 0.95]); on begrenzt auf Größenklassen, z. B. [\"compact\"] = nur auf dem Telefon, sonst Lage aus overlaySettings des Frames"),
  overlaySettings: z.object({
    position: z.enum(["center", "top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right", "manual"]),
    offset: z.object({ x: z.number(), y: z.number() }), background: hex.nullable(), closeOnOutside: z.boolean(),
  }).partial().describe("Mit overlay/swapOverlay: Lage, Versatz, Abdunkeln, Schließen bei Klick außerhalb nur für diese Aktion (sonst gelten die des Ziel-Frames)"),
  changeTo: z.union([z.record(z.string(), z.string()), ref]).describe("Variante wechseln: {Eigenschaft: Wert} oder Komponente"),
  setMode: z.object({ collection: z.string(), mode: z.string() }).describe("Mode einer Collection wechseln (Namen oder IDs)"),
  scrollTo: ref.describe("zu dieser Ebene scrollen"), offset: z.object({ x: z.number(), y: z.number() }).describe("mit scrollTo: Abstand nach dem Scrollen"),
  setVariable: z.object({ variable: z.string().describe("ID, Name oder „Collection/Name“"), value: z.string().max(2000).describe("Ausdruck, z. B. {Zähler} + 1, \"Text\", true") }),
  keyboard: z.enum(["show", "hide", "toggle"]).describe("Bildschirmtastatur des Geräts"),
  video: z.object({ target: ref, command: z.enum(["play", "pause", "toggle", "mute", "unmute", "toggle-mute", "forward", "backward", "seek"]), time: z.number().min(0).optional() }),
  playAnimation: ref.describe("Motion-Animationen dieser Ebene (neu) abspielen"),
  preserveScroll: z.boolean().describe("mit navigate: Scrollposition beibehalten"),
  transition: z.enum(["instant", "dissolve", "smart-animate", "move-in", "move-out", "push", "slide-in", "slide-out"]), direction: z.enum(["left", "right", "top", "bottom"]), duration: z.number().min(0).max(10),
  easing: z.union([z.tuple([z.number(), z.number(), z.number(), z.number()]), z.enum(["ease-out", "ease-in", "ease-in-out", "linear", "ios-default", "material-standard", "material-emphasized-decelerate", "material-emphasized-accelerate"])]).describe("Verlauf des Übergangs"),
  spring: z.union([z.enum(["gentle", "quick", "bouncy", "slow", "ios-smooth", "ios-snappy", "ios-bouncy", "material-standard", "material-fast", "material-expressive"]), z.object({ mass: z.number().positive(), stiffness: z.number().positive(), damping: z.number().min(0) })]).describe("Feder statt Kurve"),
};
interface OpActionIn { [k: string]: unknown; conditional?: { if?: string | undefined; actions: OpActionIn[] }[] | undefined }
const opAction: z.ZodType<OpActionIn> = z.lazy(() => z.object({
  ...opActionFields,
  conditional: z.array(z.object({ if: z.string().max(2000).optional().describe("Bedingung als Ausdruck, z. B. {Zähler} > 3; ohne = Sonst"), actions: z.array(opAction).min(1).max(20) })).min(1).max(10).describe("Wenn/Sonst: der erste Zweig, dessen Bedingung zutrifft"),
}).partial().strict()) as z.ZodType<OpActionIn>;
const opInteraction = z.object({
  trigger: z.enum(["click", "hover", "press", "mouse-enter", "mouse-leave", "after-delay", "drag", "key", "swipe-left", "swipe-right", "swipe-up", "swipe-down", "long-press", "pull-to-refresh"]),
  delay: z.number().min(0).describe("Sekunden (after-delay)"),
  key: z.string().min(1).max(40).describe("Taste (trigger key), z. B. \"ArrowRight\", \"Space\", \"Shift+a\", \"Mod+Enter\""),
  actions: z.array(opAction).min(1).max(20).describe("mehrere Aktionen nacheinander (statt der Kurzform am Eintrag)"),
  ...opActionFields,
  conditional: z.array(z.object({ if: z.string().max(2000).optional(), actions: z.array(opAction).min(1).max(20) })).min(1).max(10).describe("Wenn/Sonst-Zweige (Kurzform)"),
}).partial();
const baseProps = z.object({
  name: z.string(), x: z.number(), y: z.number(), width: z.number().min(0), height: z.number().min(0), rotation: z.number().describe("Grad"),
  opacity: z.number().min(0).max(1), visible: z.boolean(), locked: z.boolean(),
  fill: hex.nullable().describe("Füllfarbe; null entfernt die Füllung"),
  fillVariable: z.string().describe("Füllung an Farbvariable binden: ID, „Collection/Name“ oder eindeutiger Name (siehe get_variables)"),
  fillStyle: z.string().max(300).nullable().describe("Farbstil setzen: ID, Name wie „Brand/Primary“ oder eindeutiger letzter Teil; null löst die Verknüpfung"),
  textStyle: z.string().max(300).nullable().describe("Nur Text: Textstil setzen (ID, Name wie „Heading/H1“ oder eindeutiger letzter Teil) – übernimmt Schrift, Größe, Zeilenhöhe; Stile der Datei und eingebundener Bibliotheken"),
  stroke: z.object({ color: hex, weight: z.number().min(0).optional(), align: z.enum(["inside", "center", "outside"]).optional(), cap: z.enum(["none", "round", "square"]).optional(), join: z.enum(["miter", "round", "bevel"]).optional() }).nullable(),
  cornerRadius: z.union([z.number().min(0), z.tuple([z.number(), z.number(), z.number(), z.number()])]),
  cornerSmoothing: z.number().min(0).max(1).describe("Eckenglättung 0–1 (iOS-artige Ecken; 0 entfernt sie)"),
  imageHash: z.string().max(200).describe("Bild (Asset-Hash der Datei) in die Bildfüllung setzen; ohne Bildfüllung kommt eine dazu"),
  dataRow: z.string().max(200).nullable().describe("Zeile einer Datenliste markieren (ID der Liste); null entfernt"),
  bindVariables: z.record(z.string().max(60), z.string().max(300).nullable()).describe("Zahlenwerte an Number-Variablen binden (Wert wird übernommen): Feld → Variable (ID, „Collection/Name“ oder Name), null löst. Felder: radius, radiusTopLeft …, spacing, counterSpacing, paddingTop/Right/Bottom/Left, width, height, min/maxWidth, min/maxHeight, strokeWeight, opacity, fontSize, lineHeight, letterSpacing, paragraphSpacing; Kurzformen gap/itemSpacing, cornerRadius, padding (alle Seiten), paddingHorizontal, paddingVertical; fontFamily/fontStyle an String-Variablen"),
  runs: z.array(z.object({
    start: z.number().int().min(0), end: z.number().int().min(1),
    fontFamily: z.string().max(200), fontStyle: z.string().max(100), fontWeight: z.number(), fontSize: z.number().min(1),
    lineHeight: z.union([z.number(), z.literal("auto")]), letterSpacing: z.number(),
    textDecoration: z.enum(["underline", "strikethrough"]), textCase: z.enum(["upper", "lower", "title"]), link: z.string().max(2000),
    fill: hex, fillVariable: z.string().max(300),
  }).partial({ fontFamily: true, fontStyle: true, fontWeight: true, fontSize: true, lineHeight: true, letterSpacing: true, textDecoration: true, textCase: true, link: true, fill: true, fillVariable: true }).strict()).max(500)
    .describe("Nur Text: Abschnitte [start, end) (Zeichenpositionen, end exklusiv) mit eigener Schrift, Größe, Farbe, Unterstreichung oder Link – z. B. [{start: 0, end: 5, fontWeight: 700, fontStyle: \"Bold\"}]; nach text in derselben Änderung anwenden"),
  clipsContent: z.boolean().describe("Inhalt am Rand abschneiden; auch an Ebenen in Instanzen (z. B. ein Rahmen, aus dem ein Menü herausragen soll)"),
  padding: padding.describe("Kurzform für autoLayout.padding (nur Rahmen mit Auto Layout): Zahl für alle Seiten oder {top, right, bottom, left}"),
  paddingTop: z.number().min(0), paddingRight: z.number().min(0), paddingBottom: z.number().min(0), paddingLeft: z.number().min(0),
  text: z.string().describe("Textinhalt (nur Textebenen)"),
  fontFamily: z.string(), fontStyle: z.string(), fontWeight: z.number(), fontSize: z.number().min(1),
  lineHeight: z.union([z.number(), z.literal("auto")]), letterSpacing: z.number(),
  textAlign: z.enum(["left", "center", "right", "justify"]), autoResize: z.enum(["width-and-height", "height", "none"]),
  truncate: z.boolean().describe("Text mit „…“ kürzen, wenn er nicht in die feste Breite/Höhe bzw. maxLines passt (Tabellenzellen, Listen); setzt feste Breite voraus"),
  maxLines: z.number().int().min(1).max(100).nullable().describe("höchstens so viele Zeilen, mit truncate; null entfernt"),
  stringKey: z.string().regex(/^[A-Za-z0-9_.-]{1,120}$/).nullable().describe("String-Schlüssel für Übersetzungen (z. B. login.title); null entfernt ihn"),
  autoLayout: z.object({
    direction: z.enum(["horizontal", "vertical"]), spacing: z.number(), counterSpacing: z.number(), padding, wrap: z.boolean(),
    primaryAlign: z.enum(["start", "center", "end", "space-between"]), counterAlign: z.enum(["start", "center", "end", "baseline"]),
    primarySizing: z.enum(["fixed", "hug"]), counterSizing: z.enum(["fixed", "hug"]),
  }).partial().nullable().describe("Auto Layout setzen/ändern; null entfernt es"),
  layoutChild: z.object({ grow: z.number().min(0), alignSelf: z.enum(["auto", "stretch"]), absolute: z.boolean() }).partial().nullable(),
  isMask: z.boolean().describe("Ebene als Maske für die darüberliegenden Geschwister"),
  maskType: z.enum(["alpha", "outline", "luminance"]).describe("Maske nach Deckkraft (alpha), nur Form (outline) oder Helligkeit (luminance)"),
  exportSettings: z.array(z.object({
    format: z.enum(["png", "jpg", "webp", "svg", "pdf"]),
    constraint: z.object({ type: z.enum(["scale", "width", "height"]), value: z.number().positive().max(16384) }),
    suffix: z.string().max(60),
    svg: z.object({ outlineText: z.boolean(), includeIds: z.boolean(), simplifyStroke: z.boolean() }).partial().optional().describe("Nur SVG: Text als Pfade (Standard an), id-Attribute aus Ebenennamen, Konturen vereinfachen"),
  })).max(20).nullable().describe("Export-Einstellungen (Format, Maßstab bzw. Breite/Höhe, Suffix); null entfernt sie"),
  variant: z.record(z.string().max(200), z.string().max(200)).describe("Nur Instanzen: Variante wählen, z. B. {\"Size\": \"L\"}"),
  properties: z.record(z.string().max(200), z.union([z.string().max(5000), z.boolean(), swapSpec])).describe("Nur Instanzen: Komponenten-Eigenschaften nach Name – Text, Boolean oder bei Instance-Swap-Eigenschaften (z. B. Icon) eine Komponente: Name, ID oder {\"component\": \"Search\", \"variant\": {\"Theme\": \"Filled\"}}; Größe und Stil des bisherigen Symbols bleiben, soweit das Ziel sie hat"),
  swap: swapSpec.describe("Nur Instanzen: gegen eine andere Komponente tauschen (Name, ID oder {component, variant}), Overrides bleiben; vor allem in layers für verschachtelte Symbole, z. B. {\"layers\": {\"Suche/Icon\": {\"swap\": \"Search\"}}}. Fehlt das Ziel in der Datei, wird es aus eingebundenen Bibliotheken übernommen"),
  reset: z.boolean().describe("Nur Instanzen und Ebenen darin: Overrides zurücksetzen wie „Änderungen zurücksetzen“ in Figma – an der Instanz alle, an \"<Instanz>;<Pfad>\" bzw. in layers die der Ebene und darunter; gilt vor den übrigen Feldern, z. B. {\"reset\": true, \"variant\": {\"Selected\": \"Yes\"}}"),
  strokeVariable: z.string().describe("Konturfarbe an Farbvariable binden"),
  shadow: z.object({ x: z.number(), y: z.number(), blur: z.number().min(0), spread: z.number(), color: hex }).partial().nullable().describe("Schlagschatten; null entfernt Effekte"),
  backgroundBlur: z.number().min(0).max(200).describe("Hintergrundunschärfe (Glas) in px"),
  constraints: z.object({ horizontal: z.enum(["start", "center", "end", "stretch", "scale"]), vertical: z.enum(["start", "center", "end", "stretch", "scale"]) }).partial().describe("Verhalten bei Größenänderung des Elternrahmens"),
  device: z.object({ profile: z.string().describe("Geräteprofil (list_templates → devices), z. B. iphone-16, pixel-9, ipad-air-11, desktop"), landscape: z.boolean(), statusBar: z.enum(["dark", "light", "hidden"]), safePadding: z.union([z.boolean(), z.object({ top: z.boolean(), right: z.boolean(), bottom: z.boolean(), left: z.boolean() }).partial()]).describe("Auto Layout nimmt mindestens die Safe Area als Innenabstand (true = alle Seiten, sonst einzelne)") }).partial({ landscape: true, statusBar: true, safePadding: true }).nullable().describe("Oberster Rahmen als Bildschirm eines Geräts; setzt die Größe, wenn width/height fehlen"),
  adaptive: z.object({ compact: z.string(), regular: z.string(), wide: z.string() }).partial().nullable().describe("Nur Instanzen: Variante je Größenklasse des Bildschirms (compact < 600 px, regular 600–1023 px, wide ab 1024 px) als Variantenname (\"Form=Rail\" oder nur \"Rail\") oder Komponenten-ID – z. B. Tab-Leiste → Seitenleiste → Rail; der Editor tauscht mit der Breite, der React-Export per Media Query"),
  versionGroup: z.string().max(100).nullable().describe("Oberste Rahmen: Gerätefassungen desselben Bildschirms (gleiche Gruppe) teilen Texte und Bilder, das Layout bleibt je Fassung; null löst"),
  symbol: z.string().max(100).describe("Symbol aus der Bibliothek (search_symbols): Lucide- oder SF-Symbol-Name wie \"xmark\", \"ellipsis.circle\", \"square.and.arrow.up\", \"chevron-right\"; „.fill“ füllt. Mit create type vector (Größe width/height, Standard 24) oder update (tauscht das Symbol)"),
  color: hex.describe("Nur mit symbol: Farbe (sonst strokeVariable für eine Farbvariable)"),
  path: z.string().max(20000).describe("Nur create type vector: SVG-Pfad (d), in Knotenkoordinaten oder im Raster pathBox"),
  pathBox: z.tuple([z.number().positive(), z.number().positive()]).describe("Raster des Pfads, z. B. [24, 24] für Icons"),
  interactions: z.array(opInteraction).max(20).nullable().describe("Prototyp: je Eintrag ein Auslöser (Standard click) und eine Aktion direkt am Eintrag oder mehrere in actions (nacheinander); Ziele dürfen später im Satz angelegt werden ($ref). An Ebenen in Instanzen (update id \"<Instanz>;<Pfad>\" oder layers) ein Prototyp-Override: ersetzt die vom Master geerbten Interaktionen nur in dieser Instanz ([] = hier keine), null entfernt den Override (erbt wieder); an eigenen Ebenen entfernt null die Interaktionen"),
  flowStart: z.string().max(200).nullable().describe("Startpunkt eines Ablaufs (Name)"),
  overlaySettings: z.object({
    position: z.enum(["center", "top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right", "manual"]).describe("manual = unter dem Auslöser (Menüs, Popover)"),
    offset: z.object({ x: z.number(), y: z.number() }), background: hex.nullable().describe("Abdunkeln (Standard #00000066); null = keins"), closeOnOutside: z.boolean(),
  }).partial().nullable().describe("Oberste Rahmen: Darstellung als Overlay (Lage, Versatz, Abdunkeln, Schließen bei Klick außerhalb)"),
  scroll: z.enum(["vertical", "horizontal", "both"]).nullable(), scrollBehavior: z.enum(["fixed", "sticky"]).nullable(),
  description: z.string().max(20_000).nullable().describe("Nur Komponenten und Komponentensets: Beschreibung (wie Figma „Description“; erscheint an Instanzen, in get_node main.description, list_components); null oder \"\" entfernt sie"),
  modes: z.record(z.string().max(300), z.string().max(300).nullable()).describe("Variablen-Mode je Collection für diese Ebene und alles darin (Figma „explicitVariableModes“), z. B. {\"Thema\": \"Dunkel\"} – Collection und Mode als Name oder ID; null entfernt die Festlegung (erbt wieder). Nicht an Ebenen in Instanzen"),
  markdown: z.string().max(200_000).describe("Nur Spec-Ebenen (create type spec auf einer Seite): Markdown-Inhalt; Verweise auf Ebenen als [Name](moqli://node/<id>) – lieber update_spec verwenden"),
  // unbekannte Felder melden statt still zu entfernen (sonst wirkt z. B. ein vertippter Name einfach nicht)
}).partial().strict();
const opProps = baseProps.extend({
  layers: z.record(z.string().max(500), baseProps.pick(Object.fromEntries(LAYER_PROPS.map((k) => [k, true])) as { [K in (typeof LAYER_PROPS)[number]]: true }))
    .describe("Nur Instanzen: Ebenen darin ändern (Overrides), Schlüssel = Namenspfad ab der Instanz, z. B. {\"Inhalt/Titel\": {\"text\": \"Neu\"}, \"Symbol\": {\"visible\": false}} – Text, Sichtbarkeit, Farben, Schrift, Größe, bei verschachtelten Instanzen auch swap, variant und properties; die Bindung an die Komponente bleibt"),
}).partial();
const opUnion = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create"), ref: z.string().optional().describe("Name, um später mit $name darauf zu verweisen"), type: z.enum(["frame", "component", "rectangle", "ellipse", "text", "vector", "spec", "section"]).describe("section: Abschnitt auf einer Seite (oder in einer Section) mit Name, Größe, Füllung; Kinder per parent \"$ref\". Ohne width/height passt sie sich am Ende des Satzes an die Kinder an (rechts/unten 40 px Rand), sonst wächst sie nicht mit – Größe passend setzen"), parent: ref, index: z.number().int().min(0).optional(), slot: z.string().max(200).optional().describe("parent ist eine Instanz: in diesen Slot legen (Name oder ID der Slot-Eigenschaft, list_components nennt sie); Inhalt bleibt Teil der Instanz, die Bindung an die Komponente bleibt. Slot einer inneren Instanz (z. B. Navigation Panel in der App Shell): parent = ihre Adresse „instanz;pfad“ (get_node) oder slot = „pfad|Name“"), props: opProps.optional(), justification: z.string().max(1000).optional().describe("Begründung, warum kein Muster des Designsets passt (nur neue Komponenten bzw. Rahmen, die ein Muster nachbauen; das Regelwerk localComponents verlangt sie bei justify)") }),
  z.object({ op: z.literal("component"), id: ref.describe("Rahmen, der zur Komponente wird"), justification: z.string().max(1000).optional().describe("Begründung, warum kein Muster des Designsets passt (nur neue Komponenten bzw. Rahmen, die ein Muster nachbauen; das Regelwerk localComponents verlangt sie bei justify)") }),
  z.object({ op: z.literal("property"), component: ref.describe("Komponente (bei Varianten die Variante oder das Set)"), name: z.string().min(1).max(200), type: z.enum(["text", "boolean", "instance-swap", "slot"]), default: z.union([z.string().max(5000), z.boolean(), swapSpec]).optional().describe("Standard: Text bzw. Sichtbarkeit der gebundenen Ebene; bei instance-swap eine Komponente (sonst die der gebundenen Instanz)"), bind: ref.optional().describe("Ebene in der Komponente: Text (type text), Sichtbarkeit (type boolean) oder eine Instanz, z. B. ein Symbol (type instance-swap, Pflicht)"), preferred: z.array(swapSpec).max(50).optional().describe("Nur instance-swap: bevorzugte Komponenten (Vorschläge im Editor)") }),
  z.object({ op: z.literal("variants"), ref: z.string().optional(), ids: z.array(ref).min(1).max(100).describe("Komponenten mit Namen wie \"Status=Offen\""), name: z.string().max(200).optional().describe("Name des Sets"), justification: z.string().max(1000).optional().describe("Begründung, warum kein Muster des Designsets passt (nur neue Komponenten bzw. Rahmen, die ein Muster nachbauen; das Regelwerk localComponents verlangt sie bei justify)") }),
  z.object({ op: z.literal("instance"), ref: z.string().optional().describe("Name, um später mit $name darauf zu verweisen"), component: z.string().min(1).max(300).describe("Komponente oder Komponentenset: ID oder Name (list_components)"), parent: ref, index: z.number().int().min(0).optional(), slot: z.string().max(200).optional().describe("parent ist eine Instanz: in diesen Slot legen (Name oder ID der Slot-Eigenschaft, list_components nennt sie); Inhalt bleibt Teil der Instanz, die Bindung an die Komponente bleibt. Slot einer inneren Instanz (z. B. Navigation Panel in der App Shell): parent = ihre Adresse „instanz;pfad“ (get_node) oder slot = „pfad|Name“"), props: opProps.optional() }),
  z.object({ op: z.literal("clone"), ref: z.string().optional().describe("Name; Kopien der Kinder sind dann $name/<alte ID>"), id: ref, parent: ref.optional().describe("Ziel (Standard: gleicher Elternknoten)"), index: z.number().int().min(0).optional(), slot: z.string().max(200).optional().describe("parent ist eine Instanz: in diesen Slot legen (Name oder ID der Slot-Eigenschaft, list_components nennt sie); Inhalt bleibt Teil der Instanz, die Bindung an die Komponente bleibt. Slot einer inneren Instanz (z. B. Navigation Panel in der App Shell): parent = ihre Adresse „instanz;pfad“ (get_node) oder slot = „pfad|Name“"), props: opProps.optional() }),
  z.object({ op: z.literal("update"), id: z.string().describe('Knoten-ID, "$ref" oder Ebene in einer Instanz als "<Instanz-ID oder $ref>;<Pfad>" – Segmente als Namen oder IDs, auch gemischt (z. B. "$zelle;Inhalt/Titel" oder "$nav;3589:11054/Icon+Label/Label"; nur die Felder von layers)'), props: opProps }),
  z.object({ op: z.literal("move"), id: ref, parent: ref, index: z.number().int().min(0).optional(), slot: z.string().max(200).optional().describe("parent ist eine Instanz: in diesen Slot legen (Name oder ID der Slot-Eigenschaft, list_components nennt sie); Inhalt bleibt Teil der Instanz, die Bindung an die Komponente bleibt. Slot einer inneren Instanz (z. B. Navigation Panel in der App Shell): parent = ihre Adresse „instanz;pfad“ (get_node) oder slot = „pfad|Name“") }),
  z.object({ op: z.literal("delete"), id: ref }),
  z.object({
    op: z.literal("sort"), parent: ref.describe("Seiten-ID oder Container (Rahmen, Section, Gruppe ohne Auto Layout)"),
    by: z.enum(["position", "name"]).describe("position: Zeilen von oben nach unten (gleiche Zeile mit Toleranz von der halben Höhe), darin links nach rechts; name: natürlich sortiert (2 vor 10)"),
    direction: z.enum(["asc", "desc"]).optional().describe("asc (Standard): das erste Element steht oben in der Ebenenliste (vorderste Ebene, in children zuletzt)"),
  }),
  z.object({ op: z.literal("page"), ref: z.string().optional(), name: z.string().min(1).max(200).describe("Seitenname – direkt am Befehl, z. B. {op:\"page\", ref:\"pg\", name:\"Übersicht\"}"), background: hex.optional() }),
  z.object({
    op: z.literal("variables"), collection: z.string().min(1).max(200).describe("Collection (genauer Name oder ID; wird angelegt, wenn es sie nicht gibt – neue Variablen brauchen value, values oder alias)"),
    modes: z.array(z.string().min(1).max(100)).max(20).optional().describe("Modes, z. B. [\"Hell\", \"Dunkel\"]"),
    breakpoints: z.record(z.string(), z.number().min(0)).optional().describe("Breite-Collection: Mindestbreite je Mode"),
    variables: z.record(z.string().min(1).max(200), z.object({
      type: z.enum(["color", "number", "string", "boolean"]).optional(), value: z.union([z.string(), z.number(), z.boolean()]).optional(),
      values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().describe("Wert je Mode"), description: z.string().max(1000).optional(),
      alias: z.string().max(300).optional().describe("Alias auf eine andere Variable (ID, „Collection/Name“ oder Name) für alle Modes"),
      aliases: z.record(z.string(), z.string().max(300)).optional().describe("Alias je Mode (Mode-Name → Variable)"),
      scopes: z.array(z.string().max(40)).max(30).optional().describe("Figma-Scopes, z. B. [\"GAP\"], [\"CORNER_RADIUS\"], [\"ALL_FILLS\"], [\"ALL_SCOPES\"]; [] = nirgends anbieten"),
      codeSyntax: z.object({ WEB: z.string().max(300).nullable(), ANDROID: z.string().max(300).nullable(), iOS: z.string().max(300).nullable() }).partial().optional().describe("Name im Code je Plattform; null entfernt"),
      rename: z.string().min(1).max(200).optional().describe("neuer Name (Schlüssel = bisheriger Name)"),
      delete: z.boolean().optional().describe("Variable löschen (nur, wenn nichts sie verwendet)"),
    })).optional().describe("Variablen nach Name; fehlt = nur Collection und Modes. Ebenen, die an geänderte Variablen gebunden sind (auch über Aliase), ziehen nach dem Anwenden ihre Werte nach (boundValues in der Antwort); andere Bindungen bleiben unberührt"),
    delete: z.boolean().optional().describe("Collection löschen – nur, wenn sie danach keine Variablen mehr enthält (zusammen mit delete je Variable möglich)"),
  }),
  z.object({ op: z.literal("updatePage"), id: ref.describe("Seiten-ID"), name: z.string().min(1).max(200).optional(), background: hex.nullable().optional().describe("Seitenhintergrund; null entfernt"), index: z.number().int().min(0).optional().describe("neue Lage unter den Seiten (0 = oben)") }),
  z.object({ op: z.literal("deletePage"), id: ref.describe("Seiten-ID"), confirmName: z.string().describe("genauer Seitenname zur Bestätigung"), force: z.boolean().optional().describe("auch interne Seiten bzw. Seiten mit Komponenten, deren Instanzen anderswo liegen") }),
  z.object({ op: z.literal("updateProperty"), component: ref.describe("Komponente oder Set (bei Varianten die Variante oder das Set)"), name: z.string().min(1).max(200).describe("Eigenschaft (Name oder ID)"), newName: z.string().min(1).max(200).optional(), default: z.union([z.string().max(5000), z.boolean(), swapSpec]).optional().describe("neuer Standardwert; gebundene Ebenen der Komponente zeigen ihn"), preferred: z.array(swapSpec).max(50).nullable().optional().describe("Nur instance-swap: bevorzugte Komponenten; null entfernt"), description: z.string().max(2000).nullable().optional() }),
  z.object({ op: z.literal("deleteProperty"), component: ref, name: z.string().min(1).max(200).describe("Eigenschaft (Name oder ID); Varianten-Eigenschaften stehen in den Variantennamen") }),
  z.object({
    op: z.literal("style"), type: z.enum(["paint", "text", "effect"]), name: z.string().min(1).max(300).describe("Stilname wie „Brand/Primary“ oder „Heading/H1“; gibt es ihn mit diesem Typ schon, wird er geändert (verknüpfte Ebenen folgen)"),
    from: ref.optional().describe("Werte aus dieser Ebene übernehmen (Füllung, Textwerte bzw. Effekte)"),
    color: hex.optional().describe("Farbstil: Farbe"),
    text: z.object({ fontFamily: z.string().max(200), fontStyle: z.string().max(100).optional(), fontWeight: z.number().optional(), fontSize: z.number().min(1), lineHeight: z.union([z.number(), z.literal("auto")]).optional(), letterSpacing: z.number().optional() }).optional().describe("Textstil: Werte"),
    description: z.string().max(2000).nullable().optional(),
    delete: z.boolean().optional().describe("Stil löschen (nur, wenn keine Ebene ihn verwendet)"),
  }),
]);
/** Befehl; bei page wird props: {name, background} (wie bei create) nachsichtig auf den Befehl gehoben */
export const op = z.preprocess((v) => {
  if (!v || typeof v !== "object") return v;
  const o = v as { op?: unknown; props?: unknown };
  if (o.op !== "page" || !o.props || typeof o.props !== "object") return v;
  const { props, ...rest } = o as { props: Record<string, unknown> };
  return { ...props, ...rest };
}, opUnion);
const changeSetId = z.string().uuid().describe("ID des Änderungssatzes");

/** Vorschau-Dokument eines Änderungssatzes (aktueller Live-Stand + Plan) */
async function previewDoc(ctx: QueryContext, fileId: string, id: string, extra: string[] = []) {
  const pv = await ctx.changeSets.preview(ctx.principal, fileId, id, extra);
  if (!pv.plan) throw Object.assign(new Error(`Vorschau nicht möglich: ${pv.error}`), { statusCode: 409 });
  return applyPlan(pv.doc, pv.plan);
}

/**
 * Bild des Bereichs, den ein Änderungssatz betrifft: der oberste Rahmen (direkt auf der Seite) mit den meisten
 * berührten Ebenen – spart Agenten den Extra-Aufruf von get_screenshot. Ebenen auf internen Seiten zählen nicht.
 */
/**
 * Regelwerk auf einen Änderungssatz anwenden: prüft die obersten Rahmen der berührten Ebenen und meldet nur Befunde
 * (Fehler, Warnungen) an diesen Ebenen – damit der Agent sieht, was er selbst noch beheben sollte.
 */
/** Veröffentlichte Komponenten der eingebundenen Bibliotheken, die die Datei noch nicht enthält (Katalog aus dem Schnappschuss) */
async function libraryCatalog(ctx: QueryContext, fileId: string, document: MoqliDocument, have: Set<string>, only?: string[], opts: { maxValues?: number; detail?: boolean } = {}) {
  const fromLibs: (ReturnType<typeof componentCatalog>[number] & { library: string; detail?: unknown })[] = [];
  for (const lib of (await ctx.libraries.list(ctx.principal, fileId)).filter((l) => l.enabled && (!only?.length || only.includes(l.fileId)))) {
    const snap = await ctx.libraries.snapshot(ctx.principal, lib.fileId).catch(() => undefined);
    if (!snap) continue;
    const page = { id: "\u0000p", type: "page", name: "", parentId: null, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false } as unknown as Node;
    const nodes: Record<string, Node> = { [page.id]: page };
    for (const c of snap.components) for (const n of c.nodes) nodes[n.id] = n.id === c.id ? { ...n, parentId: page.id } : n;
    const doc = { ...document, nodes } as MoqliDocument;
    // nur veröffentlichte Komponenten; versteckte (Abhängigkeiten, „_“-Namen, Kopien anderer Bibliotheken) kann instance nicht verwenden
    const visible = new Set(snap.components.filter((c) => !c.hidden).map((c) => c.id));
    const index = buildChildIndex(doc);
    const loose = opts.detail ? looseVariants(doc) : [];
    for (const c of componentCatalog(doc, index, 5000, opts)) {
      if (!visible.has(c.id) || have.has(c.name.toLowerCase())) continue;
      fromLibs.push({ ...c, library: snap.name, ...(opts.detail ? { detail: componentDetail(doc, index, c.id, opts.maxValues ?? 12, loose) } : {}) });
    }
  }
  return fromLibs;
}

/**
 * Regelwerk beim Anlegen (localComponents): neue lokale Komponenten und Rahmen, die ein Muster des Designsets
 * nachbauen, vor dem Planen prüfen. Sperrt der Satz, gibt es 422 mit allen Befunden und Vorschlägen; sonst die
 * Befunde (Warnungen bzw. zugelassene Ausnahmen mit Begründung) für die Antwort und das Protokoll.
 */
async function createGate(ctx: QueryContext, fileId: string, ops: { op: string; type?: string; ref?: string; id?: string; name?: string; props?: { name?: string }; justification?: string }[]): Promise<{ gate: LocalComponentsGate; findings: CreateFinding[] } | undefined> {
  if (!ops.some((o) => (o.op === "create" && (o.type === "component" || o.type === "frame")) || o.op === "component" || o.op === "variants")) return undefined;
  const view = await ctx.api<{ effective: DesignRules; lint: LintConfig }>("GET", `/api/files/${fileId}/design-rules`).catch(() => undefined);
  const gate = view?.effective.localComponents ?? "off";
  if (gate === "off" || view?.lint.isLibrary) return undefined;
  const d = await ctx.loadDoc(fileId);
  // Muster: das Designset laut Regelwerk, sonst alle eingebundenen Bibliotheken; dazu bereits übernommene Bibliothekskomponenten der Datei
  const local = componentCatalog(d.document, d.children, 5000).filter((c) => d.document.nodes[c.id]?.library);
  const catalog = [...local, ...await libraryCatalog(ctx, fileId, d.document, new Set(local.map((c) => c.name.toLowerCase())), view?.effective.libraries)];
  const nodeName = (id?: string) => (id && !id.startsWith("$") ? d.document.nodes[id]?.name : undefined);
  const findings = checkCreates(ops, catalog, gate, (o) => o.op === "component" ? nodeName((o as { id?: string }).id) : o.op === "variants" ? ((o as { name?: string }).name ?? o.ref) : undefined);
  if (!findings.length) return undefined;
  const blocking = findings.filter((f) => f.blocking);
  if (blocking.length) {
    const e = httpError(422, `Das Regelwerk (localComponents: ${gate}) lässt ${blocking.length} neue Ebene(n) nicht zu:\n- ${blocking.slice(0, 10).map((f) => f.message).join("\n- ")}${blocking.length > 10 ? `\n… und ${blocking.length - 10} weitere` : ""}`);
    throw e;
  }
  return { gate, findings };
}

async function ruleFindings(ctx: QueryContext, fileId: string, doc: MoqliDocument, touched: string[]) {
  if (!touched.length) return undefined;
  const config = (await ctx.api<{ lint: LintConfig }>("GET", `/api/files/${fileId}/design-rules`)).lint;
  const tops = new Set<string>();
  for (const id of touched) {
    let n = doc.nodes[id];
    for (let i = 0; n?.parentId && doc.nodes[n.parentId]?.type !== "page" && i < 200; i++) n = doc.nodes[n.parentId];
    if (n?.parentId && doc.nodes[n.parentId]?.type === "page" && !doc.nodes[n.parentId]!.internal) tops.add(n.id);
  }
  if (!tops.size) return undefined;
  if (isPartial(doc)) {
    // Seitenpaket (Strang V): Komponentennamen und Bibliothekskopien der ganzen Datei aus dem Katalog; ausgeblendete
    // Komponenten auf oberster Ebene zählen ihre Instanzen in der ganzen Datei – dann wie bisher das ganze Dokument
    const hiddenComp = [...tops].some((t) => { const n = doc.nodes[t]; return !!n && !n.visible && (n.type === "component" || n.type === "component-set"); });
    doc = hiddenComp ? (await ctx.loadDoc(fileId)).document : withCatalog(doc, await ctx.live.filteredDocument(fileId, CATALOG_KEEP.test, CATALOG_FILTER_KEY));
  }
  const children = buildChildIndex(doc), pre = lintContext(doc), mine = new Set(touched);
  // Überlappungen auf oberster Ebene meldet der Plan selbst als warnings (nur neue) – hier nicht doppelt
  const cfg: LintConfig = { ...config, rules: { ...config.rules, "frame-overlap": "off" } };
  const issues = [...tops].flatMap((t) => { const tree = resolveTree(doc, t, { children, includeHidden: true }); return tree ? lintTree(doc, tree, cfg, pre) : []; })
    .filter((i) => i.severity !== "info" && mine.has(i.address.split(";")[0]!));
  const summary = summarizeLint(issues);
  return {
    errors: summary.errors, warnings: summary.warnings,
    issues: issues.slice(0, 30).map(({ fixes, ...i }) => ({ ...i, ...(fixes?.length ? { fix: fixes[0]!.label } : {}) })),
    hint: issues.length ? "Das Regelwerk (get_design_rules) meldet Befunde an deinen Ebenen – bitte mit weiteren Änderungen beheben, bevor Menschen den Vorschlag annehmen." : "Keine Befunde des Regelwerks an den geänderten Ebenen.",
  };
}

async function changeSetImage(d: Pick<LoadedDocument, "images">, doc: MoqliDocument, touched: string[]): Promise<{ image: { data: string; mimeType: "image/png" }; nodeId: string } | undefined> {
  const count = new Map<string, number>();
  for (const id of touched) {
    let n = doc.nodes[id];
    for (let i = 0; n?.parentId && doc.nodes[n.parentId]?.type !== "page" && i < 200; i++) n = doc.nodes[n.parentId];
    const page = n?.parentId ? doc.nodes[n.parentId] : undefined;
    if (!n || page?.type !== "page" || page.internal) continue;
    count.set(n.id, (count.get(n.id) ?? 0) + 1);
  }
  const top = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!top) return undefined;
  try {
    const r = await renderNodePng({ document: doc, images: d.images, children: buildChildIndex(doc) }, top, 1, 1000);
    return { image: { data: Buffer.from(r.png).toString("base64"), mimeType: "image/png" }, nodeId: top };
  } catch { return undefined; }
}

/** Höchstzahl neuer Ebenen in der Antwort von propose_changes (große Sätze fressen sonst den Kontext von Agenten) */
const NODE_LIST_LIMIT = 40;
function nodeList<T>(nodes: T[], verbose?: boolean): { nodes: T[]; nodeCount?: number; nodesOmitted?: string } {
  if (verbose || nodes.length <= NODE_LIST_LIMIT) return { nodes };
  return { nodes: nodes.slice(0, NODE_LIST_LIMIT), nodeCount: nodes.length, nodesOmitted: `${nodes.length - NODE_LIST_LIMIT} weitere Ebenen ausgelassen – refs nennen die benannten, verbose: true oder get_node liefert alle` };
}

/**
 * Prototyp-Ziele im Teilbaum von `rootId` (samt Mastern seiner Instanzen), die im Seitenpaket fehlen – liegen auf
 * anderen Seiten (Strang X: get_node nennt sonst ihren Namen nicht).
 */
function missingTargets(d: LoadedDocument, rootId: string): string[] {
  const doc = d.document;
  const seen = new Set<string>();
  const out = new Set<string>();
  const stack = doc.nodes[rootId] ? [rootId] : [];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const n = doc.nodes[id];
    if (!n) continue;
    for (const t of nodeInteractionTargets(n)) if (!doc.nodes[t]) out.add(t);
    if (n.component?.componentId) stack.push(n.component.componentId);
    for (const c of d.children.get(id) ?? []) stack.push(c.id);
  }
  return [...out];
}

/** Kopf des Live-Stands bei seitenweisen Dateien (Variablen, Tabellen), sonst das ganze Dokument */
async function headOrDocument(ctx: QueryContext, fileId: string): Promise<MoqliDocument> {
  // ohne Live-Änderungen aus dem Manifest des gespeicherten Stands, ohne den Live-Stand zu öffnen (Strang AK)
  return (await currentHead(ctx, fileId))?.head ?? (await ctx.loadDoc(fileId)).document;
}

/**
 * Stand für den Token-Export (`exportTokens` liest Variablen, Sammlungen und Ebenen mit Sichtbarkeitsvariable):
 * große Dateien nur Kopf und diese Ebenen, Seite für Seite (Strang AK), sonst das ganze Dokument.
 */
export async function tokenDocument(ctx: Pick<QueryContext, "docs" | "live" | "files" | "loadDoc">, fileId: string): Promise<{ meta: FileMeta; document: MoqliDocument }> {
  const r = await currentPages(ctx, fileId, "visible-variable", (c) => Object.values(c.nodes).filter((n) => !!n.visibleVariable));
  if (!r) { const d = await ctx.loadDoc(fileId); return { meta: d.meta, document: d.document }; }
  const nodes: Record<NodeId, Node> = { ...r.head.nodes };
  for (const p of r.pages) for (const n of p.value) nodes[n.id] = n;
  return { meta: r.meta, document: { ...r.head, nodes } };
}

/**
 * Prüfregeln über alle sichtbaren Seiten wie `lintDocument`, Seite für Seite (Strang AK): je Seite ihr Seitenpaket
 * (Seite samt Hülle) plus alle Komponenten und Sets der Datei (Namen, Bibliotheksherkunft, Ersatz-Vorschläge);
 * Instanzzahlen und Kontext (Farben, Stile, Modes) für die ganze Datei. undefined → ganzes Dokument wie bisher.
 */
async function lintByPage(ctx: QueryContext, fileId: string, config: LintConfig): Promise<ReturnType<typeof lintTree> | undefined> {
  const r = await currentPages(ctx, fileId, "lint", (c) => ({ cat: pageCatalog(c), uses: instanceUses(c), libs: libraryFirsts(c) }));
  if (!r) return undefined;
  const cat = catalogDocument(r.head, r.pages);
  for (const p of r.pages) for (const n of p.value.libs) cat.nodes[n.id] ??= n;
  // Instanzen je Komponente bzw. Set (Varianten zählen beim Set mit) wie `instancesOf`
  const direct = new Map<string, number>();
  for (const p of r.pages) for (const [id, k] of p.value.uses) direct.set(id, (direct.get(id) ?? 0) + k);
  const counts = new Map<string, number>();
  for (const n of Object.values(cat.nodes)) if (n.type === "component" || n.type === "component-set") counts.set(n.id, (counts.get(n.id) ?? 0) + (direct.get(n.id) ?? 0));
  for (const n of Object.values(cat.nodes)) if (n.parentId && cat.nodes[n.parentId]?.type === "component-set") counts.set(n.parentId, (counts.get(n.parentId) ?? 0) + (direct.get(n.id) ?? 0));
  const pre = { ...lintContext(cat), instanceCounts: counts };
  const out: ReturnType<typeof lintTree> = [];
  // alle sichtbaren Seiten in einem Paket (samt Hülle): ohne die Bibliothekskopien, aber nur einmal gelesen
  const visible = r.meta.pages.filter((x) => !x.internal && r.head.nodes[x.id]);
  if (!visible.length) return out;
  const pkg = await packageDocumentFor(ctx, fileId, visible.map((p) => p.id));
  if (!pkg) return undefined;
  const doc = withCatalog(pkg.document, cat), children = buildChildIndex(pkg.document);
  for (const p of visible) {
    const topLevel = new Map([[p.id, children.get(p.id) ?? []]]);
    for (const n of children.get(p.id) ?? []) {
      const t = resolveTree(doc, n.id, { children, includeHidden: true });
      if (t) out.push(...lintTree(doc, t, config, { ...pre, topLevel, page: p.name, overlapOnce: true }));
    }
  }
  return out;
}

/** Instanzen einer Seite je Komponente (Anzahl) */
function instanceUses(c: PageContent): [string, number][] {
  const m = new Map<string, number>();
  for (const n of Object.values(c.nodes)) if (n.type === "instance" && n.component) m.set(n.component.componentId, (m.get(n.component.componentId) ?? 0) + 1);
  return [...m];
}

/** je Bibliothek (ID-Präfix „L<Kennung>~“) der erste Knoten mit Bibliotheksherkunft – für „missing-component“ */
function libraryFirsts(c: PageContent): Node[] {
  const seen = new Map<string, Node>();
  for (const n of Object.values(c.nodes)) { const k = n.library ? /^L[0-9a-f]{8}~/.exec(n.id)?.[0] : undefined; if (k && !seen.has(k)) seen.set(k, n); }
  return [...seen.values()];
}

export const queries = [
  define({
    name: "list_files",
    title: "Dateien auflisten",
    description: "Listet die Design-Dateien, auf die du Zugriff hast, mit ID, Projekt, Name, Seiten und Kennzahlen (Stand der letzten gespeicherten Version, auch automatisch). projectId beschränkt auf ein Projekt, query auf Dateien, deren Name den Text enthält.",
    input: {
      projectId: z.string().optional().describe("nur Dateien dieses Projekts (aus list_projects)"),
      query: z.string().trim().min(1).max(200).optional().describe("Teil des Dateinamens, ohne Groß-/Kleinschreibung"),
    },
    async run(ctx, { projectId, query }) {
      const q = query?.toLowerCase();
      const files = (await ctx.visibleFiles()).filter((f) => (!projectId || f.projectId === projectId) && (!q || f.name.toLowerCase().includes(q)));
      return { json: files.map((f) => ({ id: f.id, name: f.name, project: f.project, projectId: f.projectId, updatedAt: f.updatedAt, stats: f.stats, pages: f.pages.filter((p) => !p.internal).map((p) => ({ id: p.id, name: p.name })) })) };
    },
  }),

  define({
    name: "create_file",
    title: "Neue Datei anlegen",
    description: "Legt eine neue Design-Datei in einem Projekt an und liefert ihre ID und die Seiten. Ohne template: leer (eine Seite). Mit template (iphone, ipad, android, desktop, web – siehe list_templates): App-Starter mit Geräterahmen, Thema Hell/Dunkel, UI-Kit als Komponenten und verlinkten Bildschirmen. Ohne projectId: das einzige Projekt, in dem du schreiben darfst. Braucht Scope write.",
    input: { name: z.string().trim().min(1).max(200), projectId: z.string().optional().describe("Projekt-ID (aus list_files bzw. list_projects)"), template: z.enum(STARTERS.map((t) => t.id) as [StarterKind, ...StarterKind[]]).optional().describe("App-Starter aus list_templates") },
    async run(ctx, { name, projectId, template }) {
      let pid = projectId;
      if (!pid) {
        const me = await ctx.api<{ orgs: { id: string }[] }>("GET", "/api/me");
        const projects = (await Promise.all(me.orgs.map((o) => ctx.api<{ id: string; name: string; role: string }[]>("GET", `/api/orgs/${o.id}/projects`)))).flat();
        const writable = projects.filter((p) => ["owner", "admin", "editor"].includes(p.role));
        if (writable.length !== 1) throw Object.assign(new Error(`Bitte projectId angeben – Projekte: ${projects.map((p) => `${p.name} (${p.id})`).join(", ")}`), { statusCode: 400 });
        pid = writable[0]!.id;
      }
      const f = await ctx.api<{ id: string; name: string; pages: { id: string; name: string }[] }>("POST", template ? `/api/projects/${pid}/files/template` : `/api/projects/${pid}/files/new`, template ? { name, template } : { name });
      return { json: { id: f.id, name: f.name, projectId: pid, pages: f.pages.map((p) => ({ id: p.id, name: p.name })), url: `/file/${f.id}` } };
    },
  }),

  define({
    name: "list_projects",
    title: "Projekte auflisten",
    description: "Listet die Projekte, die du siehst, mit ID, Organisation, deiner Rolle und Anzahl der Dateien. Für create_file (projectId) und update_file (Datei verschieben).",
    input: {},
    async run(ctx) {
      const me = await ctx.api<{ orgs: { id: string; name: string }[] }>("GET", "/api/me");
      const out = [];
      for (const o of me.orgs) {
        const projects = await ctx.api<{ id: string; name: string; description: string; role: string; fileCount: number }[]>("GET", `/api/orgs/${o.id}/projects`);
        out.push(...projects.map((p) => ({ id: p.id, name: p.name, description: p.description || undefined, orgId: o.id, org: o.name, role: p.role, files: p.fileCount })));
      }
      return { json: out };
    },
  }),

  define({
    name: "create_project",
    title: "Projekt anlegen",
    description: "Legt ein neues Projekt in deiner Organisation an (z. B. für eine übertragene Anwendung); du wirst dort Administrator. Danach create_file mit projectId. Ohne orgId: deine einzige Organisation. defaultRole: Rolle aller Mitglieder der Organisation im Projekt (Standard viewer, null = nur ausdrücklich Berechtigte). Gäste können keine Projekte anlegen. Braucht Scope write.",
    input: {
      name: z.string().trim().min(1).max(100), description: z.string().max(2000).optional(),
      orgId: z.string().optional().describe("Organisation (aus list_projects)"),
      defaultRole: z.enum(["viewer", "commenter", "editor"]).nullable().optional().describe("Rolle der übrigen Mitglieder im Projekt; Standard viewer"),
    },
    async run(ctx, { name, description, orgId, defaultRole }) {
      let org = orgId;
      if (!org) {
        const me = await ctx.api<{ orgs: { id: string; name: string }[] }>("GET", "/api/me");
        if (me.orgs.length !== 1) throw Object.assign(new Error(`Bitte orgId angeben – Organisationen: ${me.orgs.map((o) => `${o.name} (${o.id})`).join(", ")}`), { statusCode: 400 });
        org = me.orgs[0]!.id;
      }
      const r = await ctx.api<{ id: string }>("POST", `/api/orgs/${org}/projects`, { name, ...(description ? { description } : {}), ...(defaultRole !== undefined ? { defaultRole } : {}) });
      return { json: { id: r.id, name, orgId: org, hint: "create_file mit projectId legt die erste Datei an" } };
    },
  }),

  define({
    name: "update_file",
    title: "Datei umbenennen, verschieben, Vorschaubild",
    description: "Benennt eine Datei um (name), verschiebt sie in ein anderes Projekt derselben Organisation (projectId aus list_projects) und/oder legt das Vorschaubild in der Übersicht fest (coverPageId, optional coverNodeId für einen Frame; coverPageId \"\" = wieder automatisch, erste Seite mit Inhalt). Braucht Bearbeitungsrecht an der Datei und am Zielprojekt.",
    input: {
      fileId, name: z.string().trim().min(1).max(200).optional(), projectId: z.string().optional().describe("Zielprojekt"),
      coverPageId: z.string().optional().describe("Seite für das Vorschaubild (\"\" = automatisch)"), coverNodeId: z.string().optional().describe("Frame auf dieser Seite als Vorschaubild"),
    },
    action: "write",
    async run(ctx, { fileId: id, name, projectId, coverPageId, coverNodeId }) {
      if (!name && !projectId && coverPageId === undefined) throw Object.assign(new Error("name, projectId oder coverPageId angeben"), { statusCode: 400 });
      const cover = coverPageId === undefined ? {} : { cover: coverPageId ? { pageId: coverPageId, ...(coverNodeId ? { nodeId: coverNodeId } : {}) } : null };
      const f = await ctx.api<{ id: string; name: string; projectId: string; cover?: unknown }>("PATCH", `/api/files/${id}`, { ...(name ? { name } : {}), ...(projectId ? { projectId } : {}), ...cover });
      return { json: { id: f.id, name: f.name, projectId: f.projectId, ...(f.cover ? { cover: f.cover } : {}) } };
    },
  }),

  define({
    name: "delete_file",
    title: "Datei in den Papierkorb",
    description: "Verschiebt eine Datei in den Papierkorb (wiederherstellbar mit restore_file, endgültig gelöscht nach der Frist der Organisation, Standard 30 Tage). Nur für Dateien, die du selbst angelegt hast; andere im Editor löschen. Geschützte Dateien lassen sich nicht löschen. Zur Sicherheit muss confirmName genau dem Dateinamen entsprechen. Vorher die Person fragen.",
    input: { fileId, confirmName: z.string().describe("genauer Name der Datei zur Bestätigung") },
    action: "write",
    destructive: true,
    async run(ctx, { fileId: id, confirmName }) {
      const f = await ctx.files.get(id);
      if (!f || f.deletedAt) throw notFound(`Datei ${id}`);
      if (f.name !== confirmName) throw Object.assign(new Error(`confirmName passt nicht zum Dateinamen „${f.name}“`), { statusCode: 400 });
      if (!ctx.principal.user || f.createdBy?.id !== ctx.principal.user.id) {
        throw Object.assign(new Error(`„${f.name}“ hat jemand anderes angelegt${f.createdBy ? ` (${f.createdBy.name})` : ""} – über MCP lassen sich nur eigene Dateien löschen. Bitte im Editor löschen.`), { statusCode: 403 });
      }
      const r = await ctx.api<{ purgeAt: string }>("DELETE", `/api/files/${id}`);
      return { json: { deleted: id, name: f.name, trash: true, purgeAt: r.purgeAt } };
    },
  }),

  define({
    name: "delete_project",
    title: "Projekt in den Papierkorb",
    description: "Verschiebt ein Projekt samt Dateien in den Papierkorb (wiederherstellbar im Papierkorb der Organisation, endgültig gelöscht nach deren Frist). Braucht die Rolle Admin im Projekt; geschützte Projekte und Projekte mit Bibliotheken, die Dateien anderer Projekte verwenden, lassen sich so nicht löschen. Zur Sicherheit muss confirmName genau dem Projektnamen entsprechen. Vorher die Person fragen.",
    input: { projectId: z.string().describe("Projekt-ID aus list_projects"), confirmName: z.string().describe("genauer Name des Projekts zur Bestätigung") },
    action: "write",
    destructive: true,
    async run(ctx, { projectId, confirmName }) {
      const r = await ctx.api<{ id: string; name: string; files: number; purgeAt: string }>("DELETE", `/api/projects/${encodeURIComponent(projectId)}?confirmName=${encodeURIComponent(confirmName)}`);
      return { json: { deleted: r.id, name: r.name, files: r.files, trash: true, purgeAt: r.purgeAt } };
    },
  }),

  define({
    name: "list_trash",
    title: "Papierkorb anzeigen",
    description: "Gelöschte Dateien und Projekte der Organisation, soweit für dich sichtbar (selbst gelöscht oder angelegt, oder Projekt verwaltet), mit Datum der endgültigen Löschung.",
    input: { orgId: z.string().optional().describe("Organisation; ohne Angabe die erste") },
    async run(ctx, { orgId }) {
      const me = await ctx.api<{ orgs: { id: string; name: string }[] }>("GET", "/api/me");
      const org = orgId ?? me.orgs[0]?.id;
      if (!org) throw notFound("Organisation");
      return { json: await ctx.api("GET", `/api/orgs/${org}/trash`) };
    },
  }),

  define({
    name: "restore_file",
    title: "Datei wiederherstellen",
    description: "Holt eine Datei aus dem Papierkorb zurück in ihr Projekt (list_trash zeigt die IDs). Liegt das ganze Projekt im Papierkorb, muss es in Moqli wiederhergestellt werden.",
    // nicht „fileId“: die allgemeine Rechteprüfung kennt Dateien im Papierkorb nicht
    input: { trashedFileId: z.uuid().describe("Datei-ID aus list_trash") },
    action: "write",
    async run(ctx, { trashedFileId: id }) {
      return { json: await ctx.api("POST", `/api/files/${id}/restore`) };
    },
  }),

  define({
    name: "list_templates",
    title: "Vorlagen auflisten",
    description: "App-Starter für create_file (template), Muster-Bildschirme und Plattformen für insert_pattern sowie Geräteprofile (props.device bei Frames: Größe, Safe Area, Statusleiste).",
    input: {},
    async run() { return { json: templateCatalog() }; },
  }),

  define({
    name: "search_symbols",
    title: "Symbole suchen",
    description: "Sucht in der Symbolbibliothek (Lucide, ISC-Lizenz, 2000+ Strichsymbole im 24er-Raster, Stil nahe SF Symbols) nach Name, Begriff oder SF-Symbol-Namen (\"xmark\", \"ellipsis.circle\", \"square.and.arrow.up\"). Einfügen: propose_changes mit create type vector und props.symbol (Name), width/height, color bzw. strokeVariable – statt Unicode-Zeichen wie ✕ oder ⋯ in Texten. Ohne query: Anzahl und Lizenz.",
    input: { query: z.string().max(100).optional().describe("z. B. \"close\", \"mehr\", \"share\", \"xmark.circle\""), limit: z.number().int().min(1).max(100).optional() },
    async run(_ctx, { query, limit }) {
      const set = symbolSet();
      if (!query?.trim()) return { json: { count: Object.keys(set.icons).length, source: set.source, license: set.license, hint: "query angeben, z. B. \"arrow\" oder einen SF-Symbol-Namen" } };
      const hits = searchSymbols(query, limit ?? 30);
      return { json: { query, symbols: hits, ...(hits.length ? {} : { hint: "Nichts gefunden – englische Begriffe versuchen (close, more, settings, share, delete)" }) } };
    },
  }),

  define({
    name: "add_ui_kit",
    title: "UI-Kit einfügen oder ergänzen",
    description: "Bringt das UI-Kit einer Plattform (ios, tablet, android, desktop) samt Thema Hell/Dunkel in die Datei. Hat die Datei schon ein älteres Kit, kommen nur die fehlenden Bausteine dazu (iOS: Seitenleiste mit Zähler, Werkzeugleiste, Menü, Zelle mit Wischaktionen; Desktop: Menü, Zähler). Danach list_components. Wird sofort angewendet; braucht Bearbeitungsrecht.",
    input: { fileId, platform: z.enum(["ios", "tablet", "android", "desktop"]) },
    action: "write",
    async run(ctx, { fileId: id, platform }) {
      const r = await ctx.api<{ added: string | null; changeSet?: string; created: number }>("POST", `/api/files/${id}/ui-kit`, { platform });
      return { json: r.added ? r : { ...r, hint: "Kit und Ergänzungen sind schon vorhanden" } };
    },
  }),

  define({
    name: "insert_pattern",
    title: "Muster-Bildschirm einfügen",
    description: "Fügt einen fertigen Bildschirm (onboarding, login, list, detail, settings, empty, form, dashboard) für eine Plattform (ios, tablet, android, desktop) auf einer Seite ein – rechts neben dem vorhandenen Inhalt oder an x/y. Fehlen Thema (Hell/Dunkel) oder UI-Kit der Plattform, werden sie mit angelegt. Wird sofort angewendet (Änderungssatz in der Liste); danach mit propose_changes anpassen. Braucht Bearbeitungsrecht.",
    input: {
      fileId, pageId: z.string().min(1).describe("Seite (aus get_file_outline)"),
      pattern: z.enum(PATTERNS.map((p) => p.id) as [PatternKind, ...PatternKind[]]),
      platform: z.enum(["ios", "tablet", "android", "desktop"]).default("ios"),
      x: z.number().optional(), y: z.number().optional(),
    },
    action: "write",
    async run(ctx, { fileId, pageId, pattern, platform, x, y }) {
      const r = await ctx.api<{ changeSet: string; screen: string; created: number }>("POST", `/api/files/${fileId}/patterns`, { pattern, platform, pageId, ...(x !== undefined ? { x, y: y ?? 0 } : {}) });
      return { json: { ...r, hint: "get_screenshot mit nodeId = screen zeigt das Ergebnis" } };
    },
  }),

  define({
    name: "get_file_outline",
    title: "Struktur einer Datei",
    description: "Ebenenbaum einer Datei oder Seite bis zur angegebenen Tiefe (Instanzen werden nicht aufgeklappt). Einstieg, um Frames für get_node, get_screenshot und generate_code zu finden.",
    input: { fileId, pageId: z.string().optional().describe("Nur diese Seite"), depth: z.number().int().min(0).max(10).default(2) },
    async run(ctx, { fileId, pageId, depth }) {
      // ganze Datei: große Dateien Seite für Seite, Instanz-Infos aus dem Katalog (Strang AK)
      if (!pageId) {
        // Bäume nur der sichtbaren Seiten; Instanz-Infos aus dem Katalog aller Seiten (auch der Bibliothekskopien)
        const r = await currentPages(ctx, fileId, `outline:${depth}`, (c) => pageOutline(c, depth), { visibleOnly: true });
        const k = r && await currentPages(ctx, fileId, "catalog", (c) => ({ cat: pageCatalog(c) }));
        if (r && k) {
          const doc = catalogDocument(k.head, k.pages);
          const trees = new Map(r.pages.map((p) => [p.id, p.value]));
          return { json: { file: { id: r.meta.id, name: r.meta.name }, pages: r.meta.pages.filter((p) => !p.internal).map((p) => ({ id: p.id, name: p.name, children: withInstanceInfo(doc, trees.get(p.id) ?? []) })) } };
        }
      }
      // eine Seite: große Dateien nur deren Seitenpaket (Strang AJ)
      const d = pageId ? await ctx.loadDocFor(fileId, [pageId]) : await ctx.loadDoc(fileId);
      const pages = d.meta.pages.filter((p) => !p.internal && (!pageId || p.id === pageId));
      if (pageId && !pages.length) throw notFound(`Seite ${pageId}`);
      return { json: { file: { id: d.meta.id, name: d.meta.name }, pages: pages.map((p) => ({ id: p.id, name: p.name, children: (d.children.get(p.id) ?? []).map((k) => outline(d, k.id, depth - 1)) })) } };
    },
  }),

  define({
    name: "get_node",
    title: "Knoten im Detail",
    description: "Aufgelöster Teilbaum eines Knotens (Instanzen mit Overrides, auch Adressen in Instanzen) mit CSS, Texten und Komponenten-Infos – Grundlage, um ein Design in Code umzusetzen. Je Ebene zusätzlich: visible:false (nur an ausgeblendeten Ebenen, auch über Eigenschaft, Variable oder Override; fehlt = sichtbar; Kinder einer ausgeblendeten Ebene erben das, ohne eigenes Feld), bounds {x,y relativ zum Elternteil, pageX,pageY auf der Seite (Hülle), width,height, rotation?} so, wie der Renderer die Ebene legt (auch Auto-Layout- und Instanz-Kinder), layout als Rohwerte {mode none/horizontal/vertical/grid, wrap, padding, gap (Zahl oder \"auto\" = space-between), counterGap, primaryAlign, counterAlign, sizing {horizontal,vertical: fixed|hug|fill}, absolute, minWidth…, clip}, styles (Namen verknüpfter Stile je Art), bindings (Eigenschaft → Variablenname, z. B. fill, paddingLeft, visible), textRuns (gemischte Abschnitte mit Zeichenbereich und abweichenden Werten), stringKey, modes (an der Ebene ausdrücklich gesetzte Variablen-Modes als Collection-Name → Mode-Name wie Figma explicitVariableModes; geerbte fehlen), overridden (in Instanzen: vom Master abweichende Felder, fehlt = Master-Standard). Instanzen: component.variant (gewählte Werte), properties (wirksame Eigenschaftswerte), changedProperties, main {name, variantName, description, library}, overrides (an echten Instanzen: Adresse und Felder). interactions (Prototyp-Interaktionen der Ebene wie get_prototype, je Interaktion origin own/inherited/override). Kein Knotenlimit: depth klein halten, für Texte get_texts.",
    input: { fileId, nodeId, depth: z.number().int().min(0).max(20).default(4) },
    async run(ctx, { fileId, nodeId, depth }) {
      // große Dateien: nur die Seite des Knotens samt Hülle (docs/19 Phase 4, Strang S)
      let d = await ctx.loadDocFor(fileId, [nodeId]);
      // Prototyp-Ziele auf anderen Seiten fehlen im Paket (ihr Name wäre null): deren Seiten dazunehmen (Strang X)
      const away = isPartial(d.document) ? missingTargets(d, nodeId.split(";")[0]!) : [];
      if (away.length) {
        // nur die Zielknoten selbst (für den Namen), ohne Paket und Hülle ihrer Seiten (Strang AC); sonst wie bisher
        const found = await ctx.live.nodesById(fileId, away);
        if (found) { if (found.size) d = { ...d, document: { ...d.document, nodes: { ...d.document.nodes, ...Object.fromEntries(found) } } }; }
        else d = await ctx.loadDocFor(fileId, [nodeId, ...away]);
      }
      const l = findLayer(d, nodeId);
      if (!l) throw notFound(`Knoten ${nodeId}`);
      const parentId = l.node.parentId;
      const parent = parentId && !nodeId.includes(";") ? d.document.nodes[parentId] : undefined;
      const world = nodeId.includes(";") ? undefined : worldTransform(d.document, l.node.id);
      const a11y = new Map((await ctx.roundtrip.a11y(fileId)).map(({ address, updatedAt: _u, updatedBy: _b, updatedVia: _v, ...a }) => [address, a]));
      const annotations = (await ctx.roundtrip.annotations(fileId, { address: nodeId })).map(compactAnnotation);
      const libs = await libraryNames(ctx, fileId);
      return { json: { ...(describeLayer(d, l, parent?.type === "page" ? undefined : parent, depth, a11y, libs) as object), ...(world ? { pageX: world[4], pageY: world[5] } : {}), ...(annotations.length ? { annotations } : {}), url: fileLink(ctx.baseUrl, fileId, pageOfAddress(d.document, nodeId), nodeId) } };
    },
  }),

  define({
    name: "get_screenshot",
    title: "Bild eines Knotens",
    export: true,
    description: "Rendert einen Frame oder Knoten als PNG (Moqli-Renderer, transparenter Hintergrund, längste Seite höchstens 2400 px). Auch Ebenen in Instanzen (Adresse \"<Instanz>;<Pfad>\" wie in get_node): nur dieser Teilbaum, ohne darüberliegende Ebenen. showHidden: true rendert eine ausgeblendete Ebene trotzdem (nur die Ebene selbst; ausgeblendete Ebenen darin bleiben aus). Mit changeSetId als Vorschau eines Änderungssatzes.",
    input: {
      fileId, nodeId: z.string().describe('Knoten-ID oder Adresse in einer Instanz ("70:78;59:5042")'), scale: z.number().min(0.1).max(4).default(1),
      changeSetId: changeSetId.optional().describe("Vorschau: so sähe es mit diesem Änderungssatz aus"),
      version: z.number().int().min(1).optional().describe("Stand einer früheren Version (siehe list_versions)"),
      showHidden: z.boolean().default(false).describe("Ausgeblendete Ebene sichtbar rendern"),
    },
    async run(ctx, { fileId, nodeId, scale, changeSetId, version, showHidden }) {
      // Vorschau eines Änderungssatzes: große Dateien planen auf dem Seitenpaket der Befehle und des Knotens (Strang AJ)
      const doc = changeSetId ? await previewDoc(ctx, fileId, changeSetId, [nodeId]) : undefined;
      const d = version ? await ctx.docs.loadVersion(fileId, version) : doc && isPartial(doc) ? undefined : changeSetId ? await ctx.loadDoc(fileId) : await ctx.loadDocFor(fileId, [nodeId]);
      const base = doc ? { images: d?.images ?? await ctx.docs.imagesFor(fileId, doc), document: doc, children: buildChildIndex(doc) } : d!;
      const r = await renderNodePng(nodeId.includes(";") || showHidden ? layerDoc(base, nodeId, showHidden) : base, nodeId, scale);
      return { image: { data: Buffer.from(r.png).toString("base64"), mimeType: "image/png" }, json: { width: r.width, height: r.height, scale: r.scale } };
    },
  }),

  define({
    name: "get_variables",
    title: "Variablen und Tokens",
    description: "Alle Variablen (Design-Tokens) einer Datei nach Collection, mit Werten je Mode und CSS-Variablennamen.",
    input: { fileId },
    async run(ctx, { fileId }) {
      // große Dateien: Variablen stehen im Kopf – keine Seite lesen (Strang AC)
      const { variables, variableCollections } = await headOrDocument(ctx, fileId);
      return {
        json: Object.values(variableCollections).map((c) => ({
          id: c.id, name: c.name, modes: c.modes, ...(c.breakpoints ? { breakpoints: c.breakpoints } : {}),
          variables: Object.values(variables).filter((v) => v.collectionId === c.id).map((v) => ({ id: v.id, name: v.name, type: v.type, cssVar: variableCssName(v), valuesByMode: v.valuesByMode, ...(v.codeSyntax ? { codeSyntax: v.codeSyntax } : {}), ...(v.scopes ? { scopes: v.scopes } : {}), ...(v.description ? { description: v.description } : {}) })),
        })),
      };
    },
  }),

  define({
    name: "get_variable_usage",
    title: "Verwendung von Variablen",
    description: "Zählt je Variable, wo sie verwendet wird: Ebenen (gebundene Felder, Farben auch in Textabschnitten und Overrides, Verläufe, Effekte, Prototyp-Aktionen), Stile, Variablen, die per Alias oder Ausdruck auf sie verweisen, und – bei einer veröffentlichten Bibliothek – Ebenen in den nutzenden Dateien (consumerUses). unused: true heißt nirgends gebraucht, auch nicht über Aliase oder Ausdrücke benutzter Variablen. Nur lesend. Vor dem Löschen prüfen: consumers.complete muss true sein (sonst sind nicht alle nutzenden Dateien gezählt), und gelöschte Bibliotheksvariablen fehlen nutzenden Dateien erst nach deren Aktualisierung.",
    input: {
      fileId,
      onlyUnused: z.boolean().default(false).describe("Nur unbenutzte Variablen liefern"),
      collection: z.string().optional().describe("Nur diese Collection (Name oder ID)"),
      includeLibraryCopies: z.boolean().default(false).describe("Auch aus anderen Bibliotheken übernommene Variablen"),
    },
    async run(ctx, { fileId, onlyUnused, collection, includeLibraryCopies }) {
      // große Dateien: je Seite nur die Zählung, nicht die Knoten behalten (Strang AK)
      const r = await currentPages(ctx, fileId, "variable-uses", (c) => countNodeVariableUses(Object.values(c.nodes)));
      const counts: Record<string, number> = {};
      let head: MoqliDocument;
      if (r) { head = r.head; for (const p of r.pages) for (const [k, v] of Object.entries(p.value)) counts[k] = (counts[k] ?? 0) + v; }
      else { const d = await ctx.loadDoc(fileId); head = d.document; countNodeVariableUses(Object.values(d.document.nodes), counts); }
      // veröffentlichte Bibliothek: Nutzung in den nutzenden Dateien (Schlüssel = ID in dieser Datei)
      const external: Record<string, number> = {};
      let consumers: { files: number; hiddenFiles: number; pending: number; complete: boolean } | undefined;
      if (await ctx.libraries.info(fileId)) {
        const u = await ctx.libraries.usage(ctx.principal, fileId);
        for (const v of u.variables) external[v.key] = v.uses;
        consumers = { files: u.files.length, hiddenFiles: u.hiddenFiles, pending: u.pending, complete: !u.pending && !u.hiddenFiles };
      }
      const usage = variableUsage(head, counts);
      const unused = unusedVariables(head, usage, external);
      const cols = Object.values(head.variableCollections).filter((c) => !collection || c.id === collection || c.name === collection);
      if (collection && !cols.length) throw notFound(`Collection „${collection}“`);
      const name = (id: string) => head.variables[id]?.name ?? id;
      const few = (ids: string[]) => ({ count: ids.length, ...(ids.length ? { names: ids.slice(0, 5).map(name) } : {}) });
      const out = cols.map((c) => {
        const vars = Object.values(head.variables).filter((v) => v.collectionId === c.id && (includeLibraryCopies || !v.library));
        const rows = vars.map((v) => {
          const u = usage.get(v.id)!;
          return {
            id: v.id, name: v.name, type: v.type, unused: unused.has(v.id), nodes: u.nodes,
            ...(u.styles.length ? { styles: { count: u.styles.length, names: u.styles.slice(0, 5).map((s) => head.styles?.[s]?.name ?? s) } } : {}),
            ...(u.referencedBy.length ? { referencedBy: few(u.referencedBy) } : {}),
            ...(u.replacementFor.length ? { replacementFor: few(u.replacementFor) } : {}),
            ...(consumers ? { consumerUses: external[v.id] ?? 0 } : {}),
            ...(v.library ? { library: v.library.name ?? v.library.id } : {}),
            ...(v.deprecated ? { deprecated: true } : {}),
          };
        });
        return { id: c.id, name: c.name, total: rows.length, unused: rows.filter((x) => x.unused).length, variables: onlyUnused ? rows.filter((x) => x.unused) : rows };
      }).filter((c) => c.total > 0);
      return { json: { total: out.reduce((n, c) => n + c.total, 0), unused: out.reduce((n, c) => n + c.unused, 0), ...(consumers ? { consumers } : {}), collections: out } };
    },
  }),

  define({
    name: "export_tokens",
    title: "Design-Tokens exportieren",
    export: true,
    description: "Exportiert alle Variablen als Datei für die Codebasis: \"css\" (Custom Properties, weitere Modes als [data-<collection>=\"<mode>\"]), \"tailwind\" (dieselben Variablen plus Tailwind-v4-@theme) oder \"json\" (W3C Design Tokens). Collections mit Breakpoints (Mode „Breite“) werden zu Media Queries (min-width) oder mit breakpoints=\"container\" zu Container Queries. Die Namen passen zu den var(--…)-Verweisen in generate_code. Warnungen nennen widersprüchliche Variablen in der Datei.",
    input: { fileId, format: z.enum(["css", "tailwind", "json"]).default("css"), breakpoints: z.enum(["media", "container"]).default("media") },
    async run(ctx, { fileId, format, breakpoints }) {
      // große Dateien: Kopf (Variablen) und Ebenen mit Sichtbarkeitsvariable, Seite für Seite (Strang AK)
      const d = await tokenDocument(ctx, fileId);
      const r = exportTokens(d.document, format, { breakpoints });
      const head = `/* ${r.count} Tokens aus „${d.meta.name}“ (v${d.meta.version}), Dateiname-Vorschlag: ${r.ext}${r.warnings.length ? `\n   Warnungen:\n   - ${r.warnings.slice(0, 20).join("\n   - ")}${r.warnings.length > 20 ? `\n   … und ${r.warnings.length - 20} weitere` : ""}` : ""} */\n`;
      return { text: format === "json" ? r.text : head + r.text };
    },
  }),

  define({
    name: "get_fonts",
    title: "Schriften einer Datei",
    description: "Listet die Schriftfamilien und Schnitte aller Texte einer Datei mit Anzahl der Texte und ob die Organisation sie hat (status: available, partial = einzelne Schnitte fehlen, missing = Familie fehlt). Fehlt eine Schrift, setzt Moqli geänderte Texte mit dem Ersatz (fallback, Inter) bzw. dem nächsten Schnitt; unveränderte Figma-Texte behalten ihre Glyphen. \"google\" sagt, ob die Familie bei Google Fonts erhältlich ist (nur wenn der Server sie nachladen darf). Hochladen: Verwaltung › Schriften oder POST /api/orgs/:orgId/fonts.",
    input: { fileId, onlyMissing: z.boolean().default(false).describe("Nur fehlende oder unvollständige Familien") },
    async run(ctx, { fileId, onlyMissing }) {
      const r = await ctx.fileFonts(fileId);
      return { json: onlyMissing ? { ...r, families: r.families.filter((f) => f.status !== "available") } : r };
    },
  }),

  define({
    name: "check_contrast",
    title: "Kontrast prüfen",
    description: "Prüft alle sichtbaren Texte in einem Frame oder Knoten auf Farbkontrast nach WCAG 2.2 (AA: 4,5:1, großer Text 3:1; AAA: 7:1 bzw. 4,5:1) und liefert zusätzlich den APCA-Wert (Lc). Der Hintergrund wird aus den darunterliegenden Ebenen berechnet; \"uncertain\" nennt Fälle, in denen das nur näherungsweise geht (Bilder, Verläufe, teilweise Überdeckung).",
    input: { fileId, nodeId, onlyFailing: z.boolean().default(false).describe("Nur Texte unter AA liefern") },
    async run(ctx, { fileId, nodeId, onlyFailing }) {
      const d = await ctx.loadDocFor(fileId, [nodeId]);
      const sub = nodeId.includes(";") ? findByAddress(d.document, nodeId, d.children) : resolveTree(d.document, nodeId, { children: d.children });
      if (!sub) throw notFound(`Knoten ${nodeId}`);
      const all = checkContrast(sub, { backdrop: backdropOf(d.document, nodeId.split(";")[0]!) });
      const results = all.filter((x) => !onlyFailing || x.level === "fail").map((x) => ({
        address: x.address, name: x.name, text: x.text, ratio: x.ratio, apca: x.apca, level: x.level, required: x.required,
        foreground: colorToCss(x.foreground), background: colorToCss(x.background), fontSize: x.fontSize, fontWeight: x.fontWeight, large: x.large,
        backgroundFrom: x.backgroundFrom, ...(x.uncertain ? { uncertain: x.uncertain } : {}),
      }));
      return { json: { checked: all.length, failing: all.filter((x) => x.level === "fail").length, aaa: all.filter((x) => x.level === "AAA").length, results } };
    },
  }),

  define({
    name: "check_accessibility",
    title: "Barrierefreiheit prüfen",
    description: "Prüft einen Frame auf Kontrast (WCAG 1.4.3), Zielgröße (2.5.8, 24 × 24 px), fehlende Namen an Bedienelementen (4.1.2), fehlende Alternativtexte (1.1.1), übersprungene Überschriftenebenen (1.3.1) und Fokusreihenfolge (2.4.3). Berücksichtigt Annotationen aus set_a11y. Liefert Befunde (error/warning/info) mit Adresse und die Fokusreihenfolge (annotiert, sonst Lesereihenfolge); liegt ein Dialog über einem Scrim (oder ist mit set_a11y als dialog annotiert), zählt nur er (modal). Gut vor und nach dem Umsetzen eines Frames.",
    input: { fileId, nodeId, includeInfo: z.boolean().default(false).describe("Auch Hinweise (z. B. 44-px-Empfehlung) liefern") },
    async run(ctx, { fileId, nodeId, includeInfo }) {
      const d = await ctx.loadDocFor(fileId, [nodeId]);
      const sub = nodeId.includes(";") ? findByAddress(d.document, nodeId, d.children) : resolveTree(d.document, nodeId, { children: d.children });
      if (!sub) throw notFound(`Knoten ${nodeId}`);
      const annotations = Object.fromEntries((await ctx.roundtrip.a11y(fileId)).map(({ address, updatedAt: _u, updatedBy: _b, updatedVia: _v, ...a }) => [address, a]));
      const r = checkAccessibility(d.document, sub, { annotations, backdrop: backdropOf(d.document, nodeId.split(";")[0]!) });
      const issues = r.issues.filter((i) => includeInfo || i.severity !== "info").map(({ bounds, ...i }) => ({ ...i, x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.w), height: Math.round(bounds.h) }));
      return { json: {
        summary: { errors: r.issues.filter((i) => i.severity === "error").length, warnings: r.issues.filter((i) => i.severity === "warning").length, texts: r.contrast.length, focusStops: r.focus.length },
        issues, focusOrder: r.focus.map((f) => ({ order: f.order, address: f.address, name: f.name, annotated: f.annotated })),
        ...(r.modal ? { modal: { ...r.modal, note: "Dialog über einem Scrim: Ebenen darunter sind inert und fehlen in der Fokusreihenfolge" } } : {}),
      } };
    },
  }),

  define({
    name: "check_text_expansion",
    title: "Textlängen für Übersetzungen prüfen",
    description: "Schätzt für alle Texte eines Frames ab, ob sie nach einer Übersetzung noch passen (Richtwerte: kurze Texte +100 %, lange +30 %; oder fester Faktor). Berücksichtigt Textverhalten (wächst in der Breite, in der Höhe, fest, gekürzt) und Auto-Layout-Eltern, die mitwachsen. Rechnerische Prüfung, keine neu gesetzten Glyphen.",
    input: { fileId, nodeId, factor: z.number().min(0).max(3).optional().describe("Feste Verlängerung, z. B. 0.35 für Deutsch") },
    async run(ctx, { fileId, nodeId, factor }) {
      const d = await ctx.loadDocFor(fileId, [nodeId]);
      const sub = nodeId.includes(";") ? findByAddress(d.document, nodeId, d.children) : resolveTree(d.document, nodeId, { children: d.children });
      if (!sub) throw notFound(`Knoten ${nodeId}`);
      const issues = checkTextExpansion(sub, factor !== undefined ? { factor } : {});
      return { json: { warnings: issues.filter((i) => i.severity === "warning").length, issues: issues.map(({ bounds: _b, ...i }) => i) } };
    },
  }),

  define({
    name: "extract_strings",
    title: "Texte für Übersetzung exportieren",
    description: "Alle Texte eines Frames mit vorgeschlagenen Schlüsseln (frame.bereich.ebene) und Platzangaben (maxWidth, lines bei festen Textfeldern) – als Grundlage für i18n-Dateien (z. B. i18next, ICU). format \"pseudo\" liefert pseudo-lokalisierte Werte zum Testen der App.",
    input: { fileId, nodeId, format: z.enum(["json", "pseudo"]).default("json") },
    async run(ctx, { fileId, nodeId, format }) {
      const d = await ctx.loadDocFor(fileId, [nodeId]);
      const sub = nodeId.includes(";") ? findByAddress(d.document, nodeId, d.children) : resolveTree(d.document, nodeId, { children: d.children });
      if (!sub) throw notFound(`Knoten ${nodeId}`);
      const list = extractStrings(d.document, sub);
      return { json: format === "pseudo" ? Object.fromEntries(list.map((e) => [e.key, pseudoLocalize(e.text)])) : list };
    },
  }),

  define({
    name: "lint_file",
    title: "Design-Linter",
    description: "Prüft eine Datei oder einen Frame mit dem Regelwerk von Organisation und Projekt (get_design_rules): Werte ohne Token (mit passendem Token-Vorschlag), vermutlich getrennte Instanzen, Standardnamen, Abstände außerhalb des Rasters, leere Frames und ausgeblendete Altlasten (hidden-layer; auf oberster Ebene jeder Art – auch Komponenten und Instanzen – als Warnung: löschen statt ausblenden). frame-overlap: sichtbare Rahmen, Komponenten, Sets, Sections, Instanzen und Gruppen auf oberster Ebene einer Seite, die sich überlappen (Partner und Maß; nicht: ganz in einer Section, Specs), mit fixes move {x, y} auf den freien Platz rechts daneben bzw. unter alles – ohne nodeId einmal je Paar an der vorderen Ebene, mit nodeId alle Partner dieses Rahmens. stale-binding: gebundener Wert passt nicht zur Variable (älterer Stand) – mit fixes sync-bindings bzw. sync_bindings abgleichen. Regeln abschaltbar, Schwere einstellbar, Ebenen per Name oder /Regex/ ausnehmbar; mit Regelwerk auch nicht erlaubte Schriften (font-not-allowed), Komponenten außerhalb des Designsets (foreign-component) und Pattern-Regeln (pattern: erlaubter Inhalt, Verschachtelung, Platzierung, Anzahl je Bildschirm). Angaben hier gehen dem Regelwerk vor. Dieselben Regeln wie `moqli lint` in der CI.",
    input: {
      fileId, nodeId: z.string().optional().describe("Nur dieser Frame; sonst alle Seiten"),
      rules: z.partialRecord(z.enum(LINT_RULES as [string, ...string[]]), z.enum(["off", "error", "warning", "info"])).optional(),
      grid: z.number().min(0).max(64).optional(), ignore: z.array(z.string()).optional(),
      limit: z.number().int().min(1).max(2000).default(200),
    },
    async run(ctx, { fileId, nodeId, rules, grid, ignore, limit }) {
      // Grundlage ist das Regelwerk von Organisation und Projekt; ausdrückliche Angaben gehen vor
      const base = (await ctx.api<{ lint: LintConfig }>("GET", `/api/files/${fileId}/design-rules`)).lint;
      const config: LintConfig = { ...base, ...(rules ? { rules: { ...base.rules, ...rules } } : {}), ...(grid !== undefined ? { grid } : {}), ...(ignore ? { ignore } : {}) };
      // ganze Datei: große Dateien Seite für Seite über Seitenpakete und den Katalog (Strang AK)
      const byPage = nodeId ? undefined : await lintByPage(ctx, fileId, config);
      if (byPage) return { json: { summary: summarizeLint(byPage), issues: byPage.slice(0, limit), truncated: byPage.length > limit } };
      const d = await ctx.loadDoc(fileId);
      let issues;
      if (nodeId) {
        const sub = nodeId.includes(";") ? findByAddress(d.document, nodeId, d.children) : resolveTree(d.document, nodeId, { children: d.children, includeHidden: true });
        if (!sub) throw notFound(`Knoten ${nodeId}`);
        issues = lintTree(d.document, sub, config);
      } else {
        const pages = d.meta.pages.filter((p) => !p.internal).map((p) => ({ id: p.id, name: p.name }));
        issues = lintDocument(d.document, (id) => resolveTree(d.document, id, { children: d.children, includeHidden: true }), pages, config);
      }
      return { json: { summary: summarizeLint(issues), issues: issues.slice(0, limit), truncated: issues.length > limit } };
    },
  }),

  define({
    name: "get_design_rules",
    title: "Regelwerk lesen",
    description: "Liefert das wirksame Regelwerk für einheitliche Designs (Organisation, vom Projekt verschärft): Leitfaden (guidelines, Markdown), erlaubte Schriften, Bibliotheken des Unternehmensdesignsets (libraries mit Namen), Prüfregeln mit Schwere und Raster, Pattern-Regeln je Komponente (patterns: allowedChildren, noNesting, inside, notInside, maxPerScreen, note) sowie die Freigabe-Sperre für „Bereit für Entwicklung“ (readyGate). Vor jedem Entwurf lesen und die Pattern-Regeln einhalten: nur Komponenten aus dem Designset (list_components) und Variablen statt fester Werte verwenden, danach lint_file.",
    input: { fileId: fileId.optional(), projectId: z.string().uuid().optional() },
    async run(ctx, { fileId, projectId }) {
      if (fileId) return { json: await ctx.api("GET", `/api/files/${fileId}/design-rules`) };
      if (projectId) return { json: await ctx.api("GET", `/api/projects/${projectId}/design-rules`) };
      throw httpError(400, "fileId oder projectId angeben");
    },
  }),

  define({
    name: "list_integrations",
    title: "Integrationen der Organisation",
    description: "Integrations-Plugins (Ticketsysteme wie Jira, OpenProject, Azure DevOps, GitLab; Chat wie Teams, Slack; Automationen wie GitHub-Workflows): je Plugin Fähigkeiten (issues, reviews, notify), ob es in der Organisation aktiviert ist, wie viele Verbindungen es nutzen und welche Felder eine Verbindung braucht. Verbindungen legt ein Projekt-Admin unter Projekteinstellungen → Webhooks mit format = Plugin-ID an.",
    input: { orgId: z.string().uuid() },
    async run(ctx, { orgId }) { return { json: await ctx.api("GET", `/api/orgs/${orgId}/integrations`) }; },
  }),

  define({
    name: "set_integration",
    title: "Integration aktivieren oder deaktivieren",
    description: "Aktiviert bzw. deaktiviert ein Integrations-Plugin für die ganze Organisation (nur Admins, steht im Protokoll). Verbindungen eines deaktivierten Plugins bleiben erhalten, werden aber nicht beliefert. Vorher die Person fragen.",
    input: { orgId: z.string().uuid(), plugin: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/), enabled: z.boolean() },
    async run(ctx, { orgId, plugin, enabled }) { return { json: await ctx.api("PUT", `/api/orgs/${orgId}/integrations/${plugin}`, { enabled }) }; },
  }),

  define({
    name: "get_design_coverage",
    title: "Abdeckung des Designsets",
    description: "Wie weit Dateien auf dem Unternehmensdesignset aufbauen: Anteil der Instanzen aus den Designset-Bibliotheken des Regelwerks (lokale und fremde Komponenten mit den häufigsten Namen), Anteil der Farben über Variablen oder Stile, Anteil der Texte mit Textstil und ein Gesamtwert (score, 0–100). Mit fileId der Live-Stand einer Datei, mit projectId alle Dateien des Projekts (höchstens 60). Gut für Berichte an das Designteam und um gezielt nachzubessern (lint_file zeigt die einzelnen Stellen).",
    input: { fileId: fileId.optional(), projectId: z.string().uuid().optional() },
    async run(ctx, { fileId, projectId }) {
      if (fileId) return { json: await ctx.api("GET", `/api/files/${fileId}/coverage`) };
      if (projectId) return { json: await ctx.api("GET", `/api/projects/${projectId}/coverage`) };
      throw httpError(400, "fileId oder projectId angeben");
    },
  }),

  define({
    name: "set_design_rules",
    title: "Regelwerk setzen",
    description: "Setzt das Regelwerk eines Projekts (projectId, Projekt-Admin) oder der Organisation (orgId, Org-Admin) vollständig: lint { rules: { Regel: off|error|warning|info }, grid, ignore }, fonts (erlaubte Familien), libraries (Datei-IDs des Designsets, siehe list_libraries), readyGate (off|warn|block), minCoverage (Mindestabdeckung in % für die Freigabe), localComponents (off|warn|justify|block: Nachbauten von Mustern beim Anlegen melden, nur mit Begründung zulassen oder sperren), codeTarget (Code-Ziel für generate_code), guidelines (Markdown), patterns (Pattern-Regeln je Komponente; eine Projektregel ersetzt die der Organisation für dieselbe Komponente). Projekte erben von der Organisation; Listen ersetzt das Projekt nur, wenn es sie setzt. Vorher get_design_rules lesen und nur ändern, worum gebeten wurde.",
    input: {
      projectId: z.string().uuid().optional(), orgId: z.string().uuid().optional(),
      rules: z.object({
        lint: z.object({ rules: z.partialRecord(z.enum(LINT_RULES as [string, ...string[]]), z.enum(["off", "error", "warning", "info"])).optional(), grid: z.number().min(0).max(64).optional(), ignore: z.array(z.string()).optional() }).optional(),
        fonts: z.array(z.string()).optional(), libraries: z.array(z.string()).optional(), readyGate: z.enum(["off", "warn", "block"]).optional(), guidelines: z.string().max(50_000).optional(),
        codeTarget: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/).optional().describe("Code-Ziel für generate_code ohne Angabe: react oder Plugin-ID (z. B. fluent-ui)"),
        minCoverage: z.number().int().min(1).max(100).optional().describe("Mindestabdeckung des Designsets in % bei der Freigabe (wirkt mit readyGate)"),
        localComponents: z.enum(["off", "warn", "justify", "block"]).optional().describe("Neue lokale Komponenten und Rahmen, die ein Muster des Designsets nachbauen, beim Anlegen melden (warn), nur mit Begründung zulassen (justify) oder sperren (block)"),
        patterns: z.array(z.object({
          component: z.string().min(1).max(200).describe("Komponente per Name, Varianten in eckigen Klammern, z. B. Button[Style=Primary]"),
          allowedChildren: z.array(z.string()).optional().describe("Nur diese Komponenten im Inhalt (Slots) der Instanz"),
          noNesting: z.boolean().optional().describe("Nicht in sich selbst verschachteln"),
          inside: z.array(z.string()).optional().describe("Nur innerhalb dieser Komponenten bzw. benannten Rahmen"),
          notInside: z.array(z.string()).optional().describe("Nie innerhalb dieser"),
          maxPerScreen: z.number().int().min(0).max(100).optional().describe("Höchstens so oft je Bildschirm"),
          note: z.string().max(500).optional().describe("Begründung, erscheint im Befund"),
        })).max(200).optional(),
      }),
    },
    action: "write",
    async run(ctx, { projectId, orgId, rules }) {
      if (projectId) return { json: await ctx.api("PUT", `/api/projects/${projectId}/design-rules`, rules) };
      if (orgId) return { json: await ctx.api("PUT", `/api/orgs/${orgId}/design-rules`, rules) };
      throw httpError(400, "projectId oder orgId angeben");
    },
  }),

  define({
    name: "generate_code",
    title: "Code erzeugen",
    description: "Erzeugt Code aus einem Frame. target: ohne Angabe das Code-Ziel aus dem Regelwerk (sonst \"react\") oder ein aktiviertes Code-Ziel der Organisation (z. B. \"fluent-ui\" für Fluent UI 2 mit @fluentui/react-components: Komponenten aus dem Fluent-2-Kit, mit Code verknüpfte eigene Komponenten – auch aus Bibliotheken – als Import, Layout mit makeStyles und tokens, Texte mit Schlüssel über t(); Liste mit list_integrations, Fähigkeit codeExport; options z. B. { i18n: \"off\" }). React: Styling mit Tailwind-Klassen oder CSS-Modulen; Instanzen als Komponentenaufrufe mit Props (Varianten, Text, Boolean) oder ausgeschrieben – Instanzen mit Overrides im Inneren werden ausgeschrieben. Mit components (Standard) kommen die verwendeten Komponenten als eigene Dateien mit (components/Name.tsx), mit Code verknüpfte werden importiert. Annotationen und Anforderungen (Abnahmekriterien) des Frames stehen als Kommentare im Code. Ganze Seiten als lauffähiges Projekt: export_react_project.",
    input: {
      fileId, nodeId,
      styling: z.enum(["tailwind", "css"]).default("tailwind"),
      instances: z.enum(["component", "inline"]).default("component"),
      components: z.boolean().default(true).describe("verwendete Komponenten mit Props als eigene Dateien mitliefern (bei instances = component)"),
      componentName: z.string().optional(),
      target: z.string().max(64).optional().describe("react oder Plugin-ID eines Code-Ziels (z. B. fluent-ui); ohne Angabe das Code-Ziel aus dem Regelwerk, sonst react"),
      options: z.record(z.string(), z.string().max(100)).optional().describe("Optionen des Code-Ziels"),
    },
    action: "inspect",
    async run(ctx, { fileId, nodeId, styling, instances, components, componentName, target: wanted, options }) {
      // ohne Angabe: Code-Ziel des Regelwerks, wenn es aktiviert ist
      let target = wanted ?? "react";
      let note = "";
      if (!wanted) {
        const preset = ((await ctx.api("GET", `/api/files/${fileId}/design-rules`)) as { effective?: { codeTarget?: string } }).effective?.codeTarget;
        if (preset && preset !== "react") {
          const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "read");
          if ((await ctx.integrations.enabled(orgId)).has(preset) && ctx.integrations.registry.get(preset)?.codeExport) target = preset;
          else note = `// Hinweis: Das Regelwerk gibt das Code-Ziel „${preset}“ vor, es ist aber nicht aktiviert – React erzeugt.\n`;
        }
      }
      // Code-Ziele aus Plugins lesen das ganze Dokument (Reihenfolge der Varianten); React über das Seitenpaket
      const { d, r: found } = await resolve(ctx, fileId, nodeId, 0, target !== "react");
      // ganzer Teilbaum (findByAddress liefert bei einfachen IDs nur die Ebene selbst); ausgeblendete nur mit Bindung
      const r = nodeId.includes(";") ? found : resolveTree(d.document, nodeId, { children: d.children, includeBoundHidden: true }) ?? found;
      // Mit Code verknüpfte Komponenten werden importiert statt neu erzeugt
      const codeLinks = await ctx.roundtrip.codeLinks(d.meta, d.document);
      const a11y = Object.fromEntries((await ctx.roundtrip.a11y(fileId)).map(({ address, updatedAt: _u, updatedBy: _b, updatedVia: _v, ...a }) => [address, a]));
      const notes: Record<string, string[]> = {};
      for (const a of await ctx.roundtrip.annotations(fileId, { address: nodeId })) if (a.kind === "note" && a.text) (notes[a.address] ??= []).push(a.category ? `[${a.category.name}] ${a.text}` : a.text);
      // Anforderungen am Frame als Kommentar über der Komponente
      for (const q of await ctx.requirements.list(ctx.principal, fileId, nodeId)) {
        (notes[nodeId] ??= []).push([`Anforderung: ${q.title}`, ...(q.story ? [q.story] : []), ...q.criteria.map((c) => `[${c.done ? "x" : " "}] ${c.text}`), ...q.issues.map((i) => i.url)].join("\n"));
      }
      if (target !== "react") {
        const plugin = ctx.integrations.registry.get(target);
        if (!plugin?.codeExport) throw httpError(400, `Unbekanntes Code-Ziel „${target}“ (react oder ein Plugin mit codeExport, siehe list_integrations)`);
        const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "read");
        if (!(await ctx.integrations.enabled(orgId)).has(plugin.id)) throw httpError(400, `${plugin.name} ist in der Organisation nicht aktiviert (Verwaltung → Integrationen).`);
        const out = plugin.codeExport.snippet({ document: d.document, tree: r, notes, componentName, codeLinks, options: options ?? {} }, io);
        return { text: note + `${out.code}${out.warnings?.length ? `\n// Hinweise:\n${out.warnings.map((w) => `// - ${w}`).join("\n")}\n` : ""}` };
      }
      const withFiles = components && instances === "component";
      const parts = generateReactParts(d.document, r, { styling, instances, codeLinks, a11y, notes, ...(componentName ? { componentName } : {}), ...(withFiles ? { instanceLayout: true, lists: true, componentImport: (c: string) => `./components/${c}` } : {}) });
      const main = parts.css !== undefined ? `${parts.tsx}\n/* ${parts.name}.module.css */\n${parts.css}\n` : parts.tsx;
      if (!withFiles || !parts.components.length) return { text: note + main };
      const extra = componentFiles(d.document, parts.components, { styling, codeLinks, children: d.children });
      const sections = Object.entries(extra.files).map(([path, text]) => `\n// ---- ${path} ----\n${text}`);
      return { text: note + `// ---- ${parts.name}.tsx ----\n${main}${sections.join("")}${extra.warnings.length ? `\n// Hinweise: ${extra.warnings.join("; ")}\n` : ""}` };
    },
  }),

  // ---- Roundtrip mit der Entwicklung (docs/08-entwickler-roundtrip.md) ----

  define({
    name: "list_versions",
    title: "Versionen einer Datei",
    description: "Versionen einer Datei (neueste zuerst) mit Zeitpunkt, Person, Bezeichnung und Statistik.",
    input: { fileId },
    async run(ctx, { fileId }) { return { json: await ctx.files.versions(fileId) }; },
  }),

  define({
    name: "get_changes",
    title: "Änderungen seit einer Version",
    description: "Was hat sich im Design geändert? Ohne Angabe: vorige → aktuelle Version. Liefert geänderte oberste Frames (mit Aspekten geometry/style/text/structure/component/prototype und Beispiel-Ebenen; prototype = Klickpfade: Interaktionen auch als Override in Instanzen, Ablauf-Start, Overlay-Einstellungen, Scrollen), unter prototype die Ebenen mit geänderten Klickpfaden (höchstens 50, summary.prototype zählt alle), geänderte Komponenten samt Frames, in denen sie benutzt werden, indirekt betroffene Frames und geänderte Variablen. Details danach mit get_node/get_screenshot/generate_code holen. Feldwerte vorher/nachher (auch gegen den Live-Stand oder einen eigenen Dump) liefert compare_versions.",
    input: { fileId, from: z.number().int().min(1).optional().describe("Ausgangsversion"), to: z.number().int().min(1).optional().describe("Zielversion, Standard aktuell") },
    async run(ctx, { fileId, from, to }) {
      const meta = (await ctx.files.get(fileId))!;
      return { json: await ctx.docs.changes(meta, from, to) };
    },
  }),

  define({
    name: "list_dev_items",
    title: "Aufgaben für die Entwicklung",
    description: "Frames und Komponenten mit Dev-Status (ready = bereit für Entwicklung, in_progress, done) und Code-Links. changedSince=true heißt: Das Design hat sich geändert, seit der Status gesetzt wurde – hier ist Nacharbeit nötig. Ohne fileId über alle sichtbaren Dateien. Filter status: ready | in_progress | done | changed.",
    input: { fileId: fileId.optional(), status: z.enum(["ready", "in_progress", "done", "changed"]).optional() },
    async run(ctx, { fileId, status }) {
      let files: (FileMeta & { project?: string })[] = fileId ? [(await ctx.files.get(fileId))!] : await ctx.visibleFiles();
      if (!fileId) { const has = await ctx.roundtrip.filesWithDevItems(files.map((f) => f.id)); files = files.filter((f) => has.has(f.id)); }
      const out = [];
      for (const f of files) for (const i of await ctx.roundtrip.devItems(f, { status })) out.push({ ...i, fileName: f.name, projectId: f.projectId, ...(f.project !== undefined ? { project: f.project } : {}) });
      return { json: out };
    },
  }),

  define({
    name: "set_dev_status",
    title: "Dev-Status setzen",
    description: "Setzt den Status eines Frames/einer Komponente: ready, in_progress, done oder none (entfernen). Nach der Umsetzung „done“ setzen – ändert sich das Design danach, erscheint der Eintrag als changedSince. Braucht Rolle Entwickeln und Scope write.",
    input: { fileId, nodeId: z.string().describe("Knoten-ID eines Frames oder einer Komponente"), status: z.enum(["ready", "in_progress", "done", "none"]), note: z.string().max(2000).optional().describe("z. B. PR-Link oder Hinweis") },
    action: "develop",
    async run(ctx, { fileId, nodeId, status, note }) {
      const item = await ctx.roundtrip.setDev(ctx.principal, fileId, nodeId, { status: status === "none" ? null : status, ...(note !== undefined ? { note } : {}) });
      return { json: item ?? { removed: true } };
    },
  }),

  define({
    name: "save_version",
    title: "Version speichern",
    description: "Speichert den aktuellen Stand (mit allen angewendeten Änderungssätzen) als neue Version – wie „Speichern“ im Editor, optional mit Bezeichnung. Nötig vor link_code, set_dev_status und Freigaben für neu angelegte Frames, denn diese beziehen sich auf gespeicherte Versionen. Braucht Bearbeitungsrecht und Scope write.",
    input: { fileId, label: z.string().max(200).optional().describe("z. B. „Übertragung aus SwiftUI“") },
    action: "write",
    async run(ctx, { fileId: id, label }) {
      const r = await ctx.api<{ file: { id: string; version: number }; changes: { summary: unknown } }>("POST", `/api/files/${id}/versions/live`, label ? { label } : {});
      return { json: { fileId: r.file.id, version: r.file.version, label: label ?? null, changes: r.changes.summary } };
    },
  }),

  define({
    name: "link_code",
    title: "Code verknüpfen",
    description: "Verknüpft einen Frame/eine Komponente mit Code: Pfad im Repository, Komponentenname, Repository, URL (z. B. PR oder Storybook). Leere Angaben mit remove=true löschen die Verknüpfung. Der Knoten muss in der gespeicherten Version stehen – neue Frames vorher mit save_version speichern. Braucht Rolle Entwickeln und Scope write.",
    input: {
      fileId, nodeId: z.string(),
      path: z.string().max(500).optional().describe("z. B. src/components/Button.tsx"),
      component: z.string().max(200).optional().describe("Exportierter Komponentenname, z. B. Button"),
      repo: z.string().max(300).optional().describe("z. B. github.com/firma/app"),
      url: z.string().url().max(1000).optional(),
      remove: z.boolean().default(false),
    },
    action: "develop",
    async run(ctx, { fileId, nodeId, path, component, repo, url, remove }) {
      const item = await ctx.roundtrip.setDev(ctx.principal, fileId, nodeId, { code: remove ? null : { path, component, repo, url } });
      return { json: item ?? { removed: true } };
    },
  }),

  define({
    name: "set_a11y",
    title: "Barrierefreiheit annotieren",
    description: "Setzt die Barrierefreiheits-Annotation einer Ebene (auch innerhalb von Instanzen, Adresse aus get_node): Rolle (WAI-ARIA), zugänglicher Name/Alternativtext, Beschreibung, Überschriftenebene, Position in der Fokusreihenfolge, dekorativ, Hinweis zum Tastaturverhalten. generate_code setzt das als passende HTML-Elemente und aria-Attribute um; get_node liefert die Annotationen mit. remove=true löscht. Braucht Rolle Entwickeln und Scope write.",
    input: { fileId, nodeId, ...a11yAnnotation.shape, remove: z.boolean().default(false) },
    action: "develop",
    async run(ctx, { fileId, nodeId, remove, ...annotation }) {
      const item = await ctx.roundtrip.setA11y(ctx.principal, fileId, nodeId, remove ? null : annotation);
      return { json: item ?? { removed: true } };
    },
  }),

  define({
    name: "list_annotations",
    title: "Annotationen und Maße",
    description: "Dev-Mode-Annotationen einer Datei oder eines Teilbaums (nodeId): Notizen an Ebenen mit angehefteten Eigenschaften (Werte aus der aktuellen Version, z. B. fill, padding, typography) und Maße zwischen zwei Ebenen (Abstände in px); category/categoryName = Kategorie (z. B. Entwicklung, Interaktion, Barrierefreiheit, Inhalt oder eigene der Datei). Hinweise der Gestaltung für die Umsetzung – vor generate_code lesen. missing=true: Ebene gibt es nicht mehr. source=\"figma\": beim .fig-Import aus Figmas Dev-Mode-Annotationen bzw. Maßen übernommen (Text als Markdown; ein erneuter Import ersetzt sie; ältere Importe haben sie nicht – dann die .fig als neue Version hochladen).",
    input: { fileId, nodeId: nodeId.optional() },
    async run(ctx, { fileId, nodeId }) { return { json: (await ctx.roundtrip.annotations(fileId, { address: nodeId })).map(compactAnnotation) }; },
  }),

  define({
    name: "add_annotation",
    title: "Annotation anlegen",
    description: `Legt eine Notiz an einer Ebene an (text und/oder properties aus ${ANNOTATION_PROPERTIES.join(", ")}) oder, mit measureTo, ein Maß zwischen zwei Ebenen; category = Kategorie-ID (development, interaction, accessibility, content oder eigene der Datei, siehe list_annotations). Adressen wie in get_node (auch in Instanzen). Braucht Rolle Entwickeln und Scope write.`,
    input: { fileId, nodeId, text: z.string().max(2000).optional(), properties: z.array(z.enum(ANNOTATION_PROPERTIES)).optional(), measureTo: z.string().optional().describe("Zweite Ebene für ein Maß"), category: z.string().max(64).regex(/^[a-z0-9-]*$/).optional().describe("Kategorie-ID, z. B. development") },
    action: "develop",
    async run(ctx, { fileId, nodeId, text, properties, measureTo, category }) {
      return { json: compactAnnotation(await ctx.roundtrip.createAnnotation(ctx.principal, fileId, { address: nodeId, text, properties, measureTo, category })) };
    },
  }),

  define({
    name: "delete_annotation",
    title: "Annotation löschen",
    description: "Löscht eine Annotation (ID aus list_annotations). Braucht Rolle Entwickeln und Scope write.",
    input: { fileId, id: z.string().uuid() },
    action: "develop",
    async run(ctx, { fileId, id }) { return { json: await ctx.roundtrip.deleteAnnotation(ctx.principal, id, fileId) }; },
  }),

  define({
    name: "list_reviews",
    title: "Freigaben",
    description: "Freigaben einer Datei (neueste zuerst): Frame oder ganze Version, Status (open, approved, changes_requested, cancelled), prüfende Personen mit Entscheidung und Kommentar, Frist, und ob sich das Design seit der Anfrage geändert hat (outdated). Vor dem Umsetzen prüfen, ob ein Frame freigegeben ist.",
    input: { fileId, status: z.enum(["open", "approved", "changes_requested", "cancelled"]).optional() },
    async run(ctx, { fileId, status }) { return { json: await ctx.roundtrip.reviews(fileId, { status }) }; },
  }),

  define({
    name: "request_review",
    title: "Freigabe anfordern",
    description: "Fordert eine Freigabe an – für einen Frame (nodeId) oder die ganze Version. Prüfende per E-Mail oder Personen-ID; sie bekommen eine E-Mail (mit Kalendereintrag zur Frist), angebundene Teams-, Jira- und Azure-DevOps-Webhooks werden benachrichtigt bzw. legen ein Ticket an. Braucht Rolle Bearbeiten und Scope write.",
    input: {
      fileId, title: z.string().min(1).max(200), description: z.string().max(5000).optional(), nodeId: z.string().optional(),
      reviewers: z.array(z.string().min(3).max(320)).min(1).max(50).describe("E-Mail-Adressen oder Personen-IDs"),
      dueAt: z.iso.datetime({ offset: true }).optional().describe("Frist (ISO 8601)"),
    },
    action: "write",
    async run(ctx, { fileId, title, description, nodeId, reviewers, dueAt }) {
      const ids = await ctx.roundtrip.resolveUsers(reviewers);
      if (!ids.length) throw Object.assign(new Error("Keine der prüfenden Personen ist bekannt"), { statusCode: 400 });
      return { json: await ctx.roundtrip.requestReview(ctx.principal, fileId, { title, description, nodeId, reviewers: ids, dueAt }) };
    },
  }),

  define({
    name: "add_comment",
    title: "Kommentar schreiben",
    description: "Kommentiert eine Ebene (nodeId) oder antwortet in einem Faden (threadId) – für Rückfragen an das Design oder Hinweise wie „umgesetzt in PR …“. Erscheint im Viewer als Kommentar über Agent. Braucht Rolle Kommentieren und Scope write.",
    input: {
      fileId, body: z.string().min(1).max(10_000), nodeId: z.string().optional().describe("Ebene, an die der Kommentar geheftet wird"), threadId: z.string().uuid().optional().describe("Antwort auf diesen Faden"),
      offsetX: z.number().finite().optional().describe("Pin-Versatz in px zur linken oberen Ecke der Ebene (Standard 0); der Pin wandert mit der Ebene"),
      offsetY: z.number().finite().optional().describe("Pin-Versatz in px zur linken oberen Ecke der Ebene (Standard 0)"),
    },
    action: "comment",
    async run(ctx, { fileId, body, nodeId, threadId, offsetX, offsetY }) {
      if (!nodeId && !threadId) throw Object.assign(new Error("nodeId oder threadId angeben"), { statusCode: 400 });
      const at = !threadId && (offsetX !== undefined || offsetY !== undefined) ? { offsetX: offsetX ?? 0, offsetY: offsetY ?? 0 } : {};
      return { json: await ctx.roundtrip.createComment(ctx.principal, fileId, { body, threadId, nodeAddress: threadId ? undefined : nodeId, ...at }) };
    },
  }),

  define({
    name: "search_nodes",
    title: "Ebenen suchen",
    description: "Sucht Ebenen nach Namen (Groß-/Kleinschreibung egal), optional nach Typ gefiltert. Ohne includeInstances: Liste echter Ebenen (wie bisher). Mit includeInstances: true auch Ebenen in Instanzen (Ergebnis { results, truncated? }; Treffer in Instanzen mit address \"<Instanz>;<Pfad>\", instance = ID der äußersten Instanz und path = Namen der Elternebenen) – nur Instanzen, deren Komponente einen passenden Namen enthält, werden aufgelöst; bei sehr vielen Ebenen bricht die Suche mit truncated ab.",
    input: {
      fileId, query: z.string().min(1), type: z.string().optional().describe("z. B. frame, component, instance, text"), limit: z.number().int().min(1).max(200).default(50),
      includeInstances: z.boolean().default(false).describe("Auch Ebenen in Instanzen durchsuchen"),
    },
    async run(ctx, { fileId, query, type, limit, includeInstances }) {
      const q = query.toLowerCase();
      // große Dateien: Seite für Seite (Strang AK); Ebenen in Instanzen brauchen die Komponenten anderer Seiten
      if (!includeInstances) {
        const r = await currentPages(ctx, fileId, `search:${type ?? ""}:${limit}:${q}`, (c) => searchPage(c, q, type, limit), { visibleOnly: true });
        if (r) {
          const hits: Record<string, unknown>[] = [];
          // Reihenfolge wie im zusammengesetzten Dokument: Kopf (Seitenknoten zählen wie jede Ebene – pageOf der Seite
          // ist sie selbst), dann Seite für Seite
          for (const page of Object.values(r.head.nodes)) {
            if (hits.length >= limit) break;
            if (page.type === "page" && !page.internal && page.parentId === r.head.rootId && (!type || page.type === type) && page.name.toLowerCase().includes(q)) hits.push({ ...summarize(page), pageId: page.id, pageName: page.name });
          }
          for (const { id, value } of r.pages) {
            const page = r.head.nodes[id];
            if (!page || page.internal) continue;
            for (const h of value) { if (hits.length >= limit) break; hits.push({ ...h, pageId: page.id, pageName: page.name }); }
          }
          return { json: hits };
        }
      }
      const d = await ctx.loadDoc(fileId);
      const internal = new Set(d.meta.pages.filter((p) => p.internal).map((p) => p.id));
      const hits: Record<string, unknown>[] = [];
      for (const n of Object.values(d.document.nodes)) {
        if (hits.length >= limit) break;
        if ((type && n.type !== type) || !n.name.toLowerCase().includes(q)) continue;
        const page = pageOf(d.document, n.id);
        if (!page || internal.has(page)) continue;
        hits.push({ ...summarize(n), pageId: page, pageName: d.document.nodes[page]?.name });
      }
      if (!includeInstances) return { json: hits };
      const r = searchInInstances(d, q, type, limit - hits.length, internal);
      return { json: { results: [...hits, ...r.hits], ...(r.truncated || hits.length >= limit ? { truncated: true } : {}) } };
    },
  }),

  define({
    name: "list_components",
    title: "Komponenten auflisten",
    description: "Komponenten und Komponentensets der Datei und der eingebundenen Bibliotheken (Feld library; beim ersten instance-Befehl werden sie automatisch übernommen) mit Varianten, Text-/Boolean-Eigenschaften, Größe, Beschreibung und den Pattern-Regeln des Regelwerks (rules: erlaubter Inhalt, Platzierung, Anzahl je Bildschirm – beim Bauen einhalten) – zum Bauen mit propose_changes (Befehl instance, component = name). Bibliotheken einbinden: use_library. Variantenwerte höchstens maxValues je Eigenschaft (Standard 12, 0 = alle). detail: true ergänzt je Eintrag detail {axes [{name, type variant|boolean|text|instance-swap, default, values, valueCount?, booleanLike?}], variants [{id, name, values, width, height, notLoaded?}], combinations {modelled, possible, vollstaendig, missing? (≤20), duplicates?, incomplete?, unparsed?}, sizes {widths, heights}, looseVariants? (Komponenten „A=x“ außerhalb des Sets auf derselben Seite), slots?, description (ungekürzt)} – größer, daher mit query eingrenzen.",
    input: {
      fileId, query: z.string().optional().describe("Filter auf den Namen"), limit: z.number().int().min(1).max(1000).default(300),
      detail: z.boolean().default(false).describe("Achsen, Varianten-IDs, Kombinationen, Größen, lose Varianten, Slots"),
      maxValues: z.number().int().min(0).max(1000).default(12).describe("Höchstzahl Werte je Eigenschaft (0 = alle)"),
    },
    async run(ctx, { fileId, query, limit, detail, maxValues }) {
      // große Dateien: nur Kopf und Katalogknoten aller Seiten, Seite für Seite gelesen (Strang AK)
      const r = await currentPages(ctx, fileId, "catalog", (c) => ({ cat: pageCatalog(c) }));
      const d = r ? (() => { const document = catalogDocument(r.head, r.pages); return { document, children: buildChildIndex(document) }; })() : await ctx.loadDoc(fileId);
      const q = query?.toLowerCase();
      // Deep-Link je lokaler Komponente (additiv; Bibliothekseinträge haben keinen)
      const local = localCatalog(d.document, d.children, maxValues).map((c) => ({ ...c, url: fileLink(ctx.baseUrl, fileId, pageOfAddress(d.document, c.id), c.id) }));
      const fromLibs = await libraryCatalog(ctx, fileId, d.document, new Set(local.map((c) => c.name.toLowerCase())), undefined, { maxValues, detail });
      // Pattern-Regeln des Regelwerks je Komponente (erlaubter Inhalt, Platzierung, Anzahl), damit Agenten sie beim Bauen kennen
      const patterns = (await ctx.api<{ lint: LintConfig }>("GET", `/api/files/${fileId}/design-rules`).catch(() => undefined))?.lint.patterns ?? [];
      const loose = detail ? looseVariants(d.document) : [];
      const list = [...local.filter((c) => !q || c.name.toLowerCase().includes(q)).map((c) => (detail ? { ...c, detail: componentDetail(d.document, d.children, c.id, maxValues, loose) } : c)), ...fromLibs.filter((c) => !q || c.name.toLowerCase().includes(q))].slice(0, limit);
      return { json: patterns.length ? list.map((c) => { const r = io.patternsFor(c.name, patterns); return r.length ? { ...c, rules: r.map(io.describePattern) } : c; }) : list };
    },
  }),

  define({
    name: "list_libraries",
    title: "Bibliotheken",
    description: "Veröffentlichte Bibliotheken, die du lesen darfst, mit Version, Zahl der Komponenten/Stile/Variablen und ob sie in der Datei eingebunden sind.",
    input: { fileId },
    async run(ctx, { fileId }) {
      return { json: (await ctx.libraries.list(ctx.principal, fileId)).map((l) => ({ id: l.fileId, name: l.name, version: l.version, enabled: l.enabled, ...(l.pinned ? { pinned: l.pinned } : {}), counts: l.counts, ...(l.upstream.length ? { upstream: l.upstream } : {}), ...(l.description ? { description: l.description } : {}) })) };
    },
  }),

  define({
    name: "get_library_graph",
    title: "Abhängigkeitsgraph",
    description: "Abhängigkeitsgraph der Bibliotheken einer Organisation: Knoten (Dateien, mit library.version bei veröffentlichten Bibliotheken und upstream = vorgelagerte Bibliotheken) und Kanten Nutzer → Bibliothek mit verwendeter, neuester und festgehaltener Version, outdated und indirect (nur über eine andere Bibliothek mitgekommen). Ohne orgId die eigene Organisation.",
    input: { orgId: z.uuid().optional() },
    async run(ctx, { orgId }) {
      const org = orgId ?? (await ctx.api<{ orgs: { id: string }[] }>("GET", "/api/me")).orgs[0]?.id;
      if (!org) throw notFound("Organisation");
      return { json: await ctx.api("GET", `/api/orgs/${org}/library-graph`) };
    },
  }),

  define({
    name: "list_library_versions",
    title: "Bibliotheksversionen",
    description: "Versionsverlauf einer veröffentlichten Bibliothek (fileId = Bibliotheksdatei) mit automatisch erzeugten Hinweisen: hinzugefügte, geänderte, entfernte Komponenten, Stile und Variablen; breaking markiert Änderungen, die Nutzer brechen können (entfernt, Eigenschaften oder Varianten weg).",
    input: { fileId },
    async run(ctx, { fileId }) {
      return { json: await ctx.libraries.versions(ctx.principal, fileId) };
    },
  }),

  define({
    name: "library_impact",
    title: "Wirkungsanalyse",
    description: "Vor dem Veröffentlichen einer Bibliothek (fileId): was sich gegenüber der letzten Version ändert und welche Dateien wie viele Instanzen geänderter oder entfernter Komponenten enthalten (mit verwendeter und festgehaltener Version).",
    input: { fileId },
    async run(ctx, { fileId }) {
      return { json: await ctx.libraries.impact(ctx.principal, fileId) };
    },
  }),

  define({
    name: "pin_library",
    title: "Bibliotheksversion festhalten",
    description: "Hält eine eingebundene Bibliothek (ID oder Name aus list_libraries) in der Datei auf einer Version fest (version) oder löst das (version: null). Festgehaltene Versionen werden bei Updates und in Ketten nicht überschrieben. Braucht Bearbeitungsrecht.",
    input: { fileId, library: z.string().min(1).max(300), version: z.number().int().min(1).nullable() },
    action: "write",
    async run(ctx, { fileId, library, version }) {
      const lib = await findLibrary(ctx, fileId, library);
      await ctx.libraries.setPin(ctx.principal, fileId, lib.fileId, version);
      return { json: { id: lib.fileId, name: lib.name, latest: lib.version, pinned: version } };
    },
  }),

  define({
    name: "publish_library",
    title: "Bibliothek veröffentlichen",
    description: "Veröffentlicht den Live-Stand der Datei als neue Bibliotheksversion (description = Versionshinweis). Verlangt das Projekt eine Freigabe und bist du kein Projekt-Admin, wird stattdessen ein Antrag eingereicht (requested: true), den ein Projekt-Admin mit decide_library_publish annimmt. Vorher library_impact prüfen. Braucht Bearbeitungsrecht.",
    input: { fileId, description: z.string().max(2000).optional() },
    action: "write",
    async run(ctx, { fileId, description }) {
      const r = await ctx.api<{ canPublish: boolean; canRequest: boolean; mode: string }>("GET", `/api/files/${fileId}/library`);
      if (r.canPublish) return { json: { published: await ctx.api("POST", `/api/files/${fileId}/library`, description ? { description } : {}) } };
      if (r.canRequest) return { json: { requested: true, request: await ctx.api("POST", `/api/files/${fileId}/library/requests`, description ? { description } : {}) } };
      throw Object.assign(new Error(r.mode === "admins" ? "In diesem Projekt veröffentlichen nur Projekt-Admins Bibliotheken." : "Keine Berechtigung zum Veröffentlichen"), { statusCode: 403 });
    },
  }),

  define({
    name: "decide_library_publish",
    title: "Veröffentlichung freigeben",
    description: "Offene Anträge auf eine neue Bibliotheksversion annehmen oder ablehnen (Projekt-Admins, nicht der Antragsteller). Ohne requestId: listet die offenen Anträge der Organisation, die du entscheiden darfst. Angenommen wird genau der eingereichte Stand.",
    input: { requestId: z.uuid().optional(), approve: z.boolean().optional(), note: z.string().max(2000).optional() },
    async run(ctx, { requestId, approve, note }) {
      if (!requestId || approve === undefined) {
        const org = (await ctx.api<{ orgs: { id: string }[] }>("GET", "/api/me")).orgs[0]?.id;
        if (!org) throw notFound("Organisation");
        return { json: await ctx.api("GET", `/api/orgs/${org}/library-requests`) };
      }
      return { json: await ctx.api("POST", `/api/library-requests/${requestId}/decide`, { approve, ...(note ? { note } : {}) }) };
    },
  }),

  define({
    name: "set_library_access",
    title: "Bibliothek freigeben",
    description: "Wer eine veröffentlichte Bibliothek verwenden darf, ohne die Arbeitsdatei zu sehen: grants mit subjectType org (alle Mitglieder außer Gästen; subjectId = Organisation), team oder project (Mitglieder des Projekts). Ohne grants: aktuelle Freigaben lesen. Ändern braucht Projekt-Admin-Rechte an der Bibliothek.",
    input: { fileId, grants: z.array(z.object({ subjectType: z.enum(["org", "team", "project"]), subjectId: z.uuid() })).max(200).optional() },
    async run(ctx, { fileId, grants }) {
      if (!grants) return { json: await ctx.api("GET", `/api/files/${fileId}/library/grants`) };
      return { json: await ctx.api("PUT", `/api/files/${fileId}/library/grants`, { grants }) };
    },
  }),

  define({
    name: "explain_access",
    title: "Zugriff erklären",
    description: "Warum hat eine Person Zugriff auf ein Projekt oder eine Datei? Liefert die wirksame Rolle und alle Quellen (Rolle in der Organisation, Standardrolle, Freigaben an Person oder Team, Dateifreigaben) mit Hinweisen (Gast, befristet, eingeschränkte Datei). user: ID oder E-Mail; ohne user: du selbst. Für andere Personen braucht es Projekt-Admin-Rechte.",
    input: { projectId: z.uuid().optional(), fileId: z.uuid().optional(), user: z.string().max(300).optional() },
    async run(ctx, { projectId, fileId: file, user }) {
      if (!projectId && !file) throw Object.assign(new Error("projectId oder fileId angeben"), { statusCode: 400 });
      const q = user ? `?user=${encodeURIComponent(user)}` : "";
      return { json: await ctx.api("GET", file ? `/api/files/${file}/access/explain${q}` : `/api/projects/${projectId}/access/explain${q}`) };
    },
  }),

  define({
    name: "get_code",
    title: "Quelltext lesen",
    description: "Liest den Quelltext aus dem mit dem Projekt verbundenen Repository (GitLab/GitHub, Projekt-Einstellungen › Repository): nodeId nimmt den Pfad aus dem Code-Link des Frames bzw. der Komponente (link_code), sonst path relativ zum Wurzelpfad. ref: Branch oder Commit (Standard: Standard-Branch). Zum Vergleich von Design und Umsetzung im selben Auftrag.",
    input: { fileId, nodeId: z.string().max(200).optional(), path: z.string().max(500).optional(), ref: z.string().max(200).optional() },
    action: "inspect",
    async run(ctx, { fileId, nodeId, path, ref }) {
      const q = new URLSearchParams({ ...(nodeId ? { nodeId } : {}), ...(path ? { path } : {}), ...(ref ? { ref } : {}) });
      const r = await ctx.api<{ path: string; ref: string; url: string; size: number; truncated: boolean; content: string }>("GET", `/api/files/${fileId}/repo/code?${q}`);
      return { text: `${r.path} @ ${r.ref} (${r.url})${r.truncated ? ` – gekürzt auf die ersten Zeichen von ${r.size}` : ""}\n\n${r.content}` };
    },
  }),

  define({
    name: "check_code_links",
    title: "Code-Links prüfen",
    description: "Prüft die Code-Links (Pfade) der Datei gegen das verbundene Repository: ok false = Pfad gibt es im Standard-Branch nicht (Link reparieren mit link_code), url = Deep-Link zur Datei.",
    input: { fileId },
    async run(ctx, { fileId }) {
      return { json: await ctx.api("GET", `/api/files/${fileId}/repo/links`) };
    },
  }),

  define({
    name: "list_merge_requests",
    title: "Merge Requests zum Design",
    description: "Merge Requests und Commits aus dem verbundenen Repository, die die Datei oder einen Frame nennen (Moqli-Link …/file/<id>?node=<id> oder moqli:<id>#<node> in Titel, Beschreibung oder Commit-Nachricht), mit Status und Pipeline. Gemergte MRs setzen genannte Frames automatisch auf „umgesetzt“. sync: true gleicht vorher mit dem Repository ab (ohne Webhook).",
    input: { fileId, nodeId: z.string().max(200).optional(), sync: z.boolean().optional() },
    async run(ctx, { fileId, nodeId, sync }) {
      if (sync) {
        const f = await ctx.api<{ projectId: string }>("GET", `/api/files/${fileId}`);
        await ctx.api("POST", `/api/projects/${f.projectId}/repo/sync`, {});
      }
      return { json: await ctx.api("GET", `/api/files/${fileId}/repo/mentions${nodeId ? `?nodeId=${encodeURIComponent(nodeId)}` : ""}`) };
    },
  }),

  define({
    name: "create_tokens_mr",
    title: "Tokens als Merge Request",
    description: "Schreibt die Tokens (Variablen) der Datei als Merge Request (GitLab) bzw. Pull Request (GitHub) ins verbundene Repository: neuer Branch vom Standard-Branch, ein Commit mit der Token-Datei (format json = W3C Design Tokens, css oder tailwind; path relativ zum Wurzelpfad, Standard tokens.json bzw. tokens.css). Nie direkt auf den Standard-Branch. Unverändert → unchanged: true, kein MR. Braucht Bearbeitungsrecht und ein Token mit Schreibrechten an der Verbindung.",
    input: { fileId, format: z.enum(["json", "css", "tailwind"]).optional(), path: z.string().max(500).optional(), title: z.string().max(200).optional() },
    action: "write",
    async run(ctx, { fileId, ...b }) {
      return { json: await ctx.api("POST", `/api/files/${fileId}/repo/tokens-mr`, b) };
    },
  }),

  define({
    name: "derive",
    title: "Ableiten",
    description: "Legt eine abgeleitete Anwendung an: mit fileId eine Datei als Ableitung (projectId: Zielprojekt, name optional), mit projectId allein ein abgeleitetes Projekt (name Pflicht; Rechte, Regeln und mit inheritRepo die Repository-Verbindung werden übernommen, jede Datei wird abgeleitet). Ableitungen weichen gezielt ab und holen Änderungen der Basis mit sync_derived nach.",
    input: {
      fileId: z.uuid().optional(), projectId: z.uuid(), name: z.string().trim().min(1).max(200).optional(),
      description: z.string().max(2000).optional(), inheritRepo: z.boolean().optional(),
    },
    action: "read",
    async run(ctx, { fileId, projectId, name, description, inheritRepo }) {
      if (fileId) return { json: await ctx.api("POST", `/api/files/${fileId}/derive`, { projectId, ...(name ? { name } : {}) }) };
      if (!name) throw Object.assign(new Error("name für das neue Projekt angeben"), { statusCode: 400 });
      return { json: await ctx.api("POST", `/api/projects/${projectId}/derive`, { name, ...(description ? { description } : {}), ...(inheritRepo ? { inheritRepo } : {}) }) };
    },
  }),

  define({
    name: "sync_derived",
    title: "Basis abgleichen",
    description: "Für eine abgeleitete Datei: dryRun zeigt Änderungen der Basis seit dem letzten Abgleich (baseChanges), die eigenen Abweichungen (deviations), Konflikte (key, derived, base) und das Ergebnis; ohne dryRun werden die Änderungen der Basis übernommen. Konflikte mit resolve {key: \"derived\" | \"base\"} entscheiden. Braucht ohne dryRun Bearbeitungsrecht.",
    input: { fileId, dryRun: z.boolean().optional(), resolve: z.record(z.string().max(500), z.enum(["derived", "base"])).optional() },
    async run(ctx, { fileId, dryRun, resolve }) {
      const body = { ...(resolve ? { resolve } : {}) };
      if (dryRun) {
        const r = await ctx.api<{ baseChanges: { nodes: unknown[] }; deviations: { nodes: unknown[] }; result: { nodes: unknown[] } }>("POST", `/api/files/${fileId}/derived/preview`, body);
        const cut = <T extends { nodes: unknown[] }>(d: T) => ({ ...d, nodes: d.nodes.slice(0, 200), ...(d.nodes.length > 200 ? { truncated: d.nodes.length } : {}) });
        return { json: { ...r, baseChanges: cut(r.baseChanges), deviations: cut(r.deviations), result: cut(r.result) } };
      }
      return { json: await ctx.api("POST", `/api/files/${fileId}/derived/sync`, body) };
    },
  }),

  define({
    name: "list_releases",
    title: "Projekt-Releases",
    description: "Releases eines Projekts (benannte Stände über mehrere Dateien: Version und Bibliotheksversion je Datei, optional Git-Tag). Mit releaseId: dieses Release samt heutigem Stand je Datei (changed = seither geändert; Unterschiede mit get_changes fileId/from=Version).",
    input: { projectId: z.uuid().optional(), releaseId: z.uuid().optional() },
    async run(ctx, { projectId, releaseId }) {
      if (releaseId) return { json: await ctx.api("GET", `/api/releases/${releaseId}`) };
      if (!projectId) throw Object.assign(new Error("projectId oder releaseId angeben"), { statusCode: 400 });
      return { json: await ctx.api("GET", `/api/projects/${projectId}/releases`) };
    },
  }),

  define({
    name: "create_release",
    title: "Release anlegen",
    description: "Legt ein Projekt-Release an: hält für alle (oder die in fileIds genannten) Dateien des Projekts die aktuelle Version und veröffentlichte Bibliotheksversion fest. saveLive: true sichert ungespeicherte Live-Stände vorher als Version mit dem Release-Namen. gitTag ordnet einen Tag im Repository zu; createTag: true legt ihn im verbundenen Repository gleich an (Standard-Branch; scheitert das, bleibt das Release und tagError nennt den Grund). Braucht Bearbeitungsrecht im Projekt.",
    input: { projectId: z.uuid(), name: z.string().min(1).max(100), description: z.string().max(5000).optional(), gitTag: z.string().max(200).optional(), fileIds: z.array(z.uuid()).max(500).optional(), saveLive: z.boolean().optional(), createTag: z.boolean().optional() },
    action: "write",
    async run(ctx, { projectId, ...b }) {
      return { json: await ctx.api("POST", `/api/projects/${projectId}/releases`, b) };
    },
  }),

  define({
    name: "update_library",
    title: "Bibliothek aktualisieren",
    description: "Bringt die aus einer Bibliothek übernommenen Komponenten, Stile und Variablen der Datei auf eine Version (ohne version: die festgehaltene, sonst die neueste). Festgehaltene vorgelagerte Bibliotheken bleiben; conflicts nennt, wo eine Kette eine andere Version verlangt hätte. Braucht Bearbeitungsrecht.",
    input: { fileId, library: z.string().min(1).max(300), version: z.number().int().min(1).optional() },
    action: "write",
    async run(ctx, { fileId, library, version }) {
      const lib = await findLibrary(ctx, fileId, library);
      return { json: { id: lib.fileId, name: lib.name, ...(await ctx.libraries.update(ctx.principal, fileId, lib.fileId, version)) } };
    },
  }),

  define({
    name: "deprecate",
    title: "Als veraltet markieren",
    description: "Markiert eine Komponente (bzw. ihr Set), eine Variable oder einen Stil der Datei als veraltet – mit Hinweis (note) und Ersatz (replacement: ID derselben Art). Nutzer sehen an Instanzen eine Warnung, die Prüfung (lint_file) meldet Verwendungen, Versionshinweise der Bibliothek nennen die Markierung, replace_deprecated stellt um. remove: true hebt die Markierung auf. Braucht Bearbeitungsrecht.",
    input: {
      fileId, kind: z.enum(["component", "variable", "style"]), id: z.string().min(1).max(200),
      note: z.string().max(1000).optional(), replacement: z.string().max(200).optional(), remove: z.boolean().optional(),
    },
    action: "write",
    async run(ctx, { fileId, kind, id, note, replacement, remove }) {
      return { json: await ctx.libraries.deprecate(ctx.principal, fileId, kind, id, remove ? null : { ...(note ? { note } : {}), ...(replacement ? { replacement } : {}) }) };
    },
  }),

  define({
    name: "replace_deprecated",
    title: "Veraltete ersetzen",
    description: "Listet Verwendungen veralteter Komponenten, Variablen und Stile in der Datei (dryRun: true, auch mit Leserecht) oder stellt sie auf den angegebenen Ersatz um: Instanzen werden getauscht (Variante mit den meisten gleichen Eigenschaften), Bindungen und Stile umgehängt; fehlender Ersatz wird aus der Bibliothek übernommen. ids beschränkt auf diese veralteten Einträge. Braucht sonst Bearbeitungsrecht.",
    input: { fileId, dryRun: z.boolean().optional(), ids: z.array(z.string().max(200)).max(200).optional() },
    action: "read",
    async run(ctx, { fileId, dryRun, ids }) {
      if (dryRun) return { json: (await ctx.libraries.deprecated(ctx.principal, fileId)).filter((u) => !ids || ids.includes(u.id)).map((u) => ({ ...u, uses: u.nodes.length, nodes: u.nodes.slice(0, 50) })) };
      return { json: await ctx.libraries.replaceDeprecated(ctx.principal, fileId, ids) };
    },
  }),

  define({
    name: "bind_library_variables",
    title: "Lokale Variablen an Bibliothek anbinden",
    description: "Hängt lokale Variablen der Datei (z. B. Kopien aus Fluent-Kits) an gleichnamige Variablen einer veröffentlichten Bibliothek (library: ID oder Name) – nur, wenn die aufgelösten Werte in jedem Mode übereinstimmen. Bindungen an Ebenen, in Overrides und Textabschnitten, Aliase und Stile zeigen danach auf die Bibliothek; die lokalen Kopien und leer gewordene Collections fallen weg, gesetzte Modes je Ebene wandern mit. dryRun: true (auch mit Leserecht) berichtet nur: zugeordnet, abweichend (gleicher Name, andere Werte – bleiben lokal), ohne Gegenstück, je Collection. collections beschränkt auf diese lokalen Collections (Name oder ID). Ohne version die neueste; die Datei hält sie danach fest. Bei großen Dateien vorher einen Branch anlegen (create_branch). Braucht sonst Bearbeitungsrecht.",
    input: { fileId, library: z.string().min(1).max(300), dryRun: z.boolean().optional(), version: z.number().int().min(1).optional(), collections: z.array(z.string().min(1).max(200)).max(200).optional() },
    action: "read",
    async run(ctx, { fileId, library, dryRun, version, collections }) {
      const lib = await findLibrary(ctx, fileId, library);
      return { json: await ctx.libraries.bindLocalVariables(ctx.principal, fileId, lib.fileId, { dryRun, version, collections }) };
    },
  }),

  define({
    name: "use_library",
    title: "Bibliothek einbinden",
    description: "Bindet eine veröffentlichte Bibliothek (ID oder Name aus list_libraries) in die Datei ein oder entfernt sie (enabled: false). Danach liefert list_components ihre Komponenten; instance-Befehle übernehmen sie automatisch. Braucht Bearbeitungsrecht.",
    input: { fileId, library: z.string().min(1).max(300), enabled: z.boolean().default(true) },
    action: "write",
    async run(ctx, { fileId, library, enabled }) {
      const lib = await findLibrary(ctx, fileId, library);
      await ctx.libraries.setEnabled(ctx.principal, fileId, lib.fileId, enabled);
      return { json: { id: lib.fileId, name: lib.name, version: lib.version, enabled } };
    },
  }),

  define({
    name: "propose_changes",
    title: "Änderungen vorschlagen",
    description: [
      "Schlägt Änderungen am Design als Änderungssatz vor. Nichts wird sofort geändert: Menschen sehen den Vorschlag im Editor als Vorschau und nehmen ihn an oder verwerfen ihn.",
      "ops ist eine Befehlsliste: create (type frame|component|rectangle|ellipse|text|section, parent, index, props; ref vergibt einen Namen, auf den spätere Befehle mit \"$name\" verweisen), instance (component: ID, Name aus list_components oder \"$ref\", parent, props mit variant {Eigenschaft: Wert} und properties {Text-/Boolean-Eigenschaft: Wert}), clone (id, parent?, props; Kinder der Kopie heißen \"$ref/<alte ID>\"), update (id, props; bei Instanzen auch variant/properties), move (id, parent, index), sort (parent, by position|name, direction asc|desc: Ebenenliste umsortieren, Lage bleibt), delete (id).",
      "Fläche: Neue Ebenen direkt auf einer Seite ohne x/y in props (create, instance, clone, variants aus so angelegten Komponenten) kommen auf einen freien Platz – auf Höhe der obersten Oberkante der Seite (Zeile 1) rechts neben allem, was dort liegt, mit 100 px Abstand (leere Seite: 0, 0; nach Auto Layout am Ende des Satzes). Mit x/y bleibt es bei der Angabe – Bausteine und Content-swap-Quellen daher mit x/y unter die Screens bzw. in eine Section (create type section) legen. Überdeckt ein oberster Rahmen durch den Satz neu einen Nachbarn (gewachsen durch Größe, Auto Layout, neue Kinder in hug-Rahmen, oder neu angelegt bzw. verschoben), steht das unter warnings – beheben, bevor Menschen annehmen.",
      "Eigene Komponenten: create type component (oder component id für einen Rahmen), darin Ebenen anlegen; property (component, name, type text|boolean, bind: Ebene darin) macht Texte bzw. Sichtbarkeit je Instanz einstellbar; Varianten: Komponente mit clone kopieren, Namen \"Status=Offen\"/\"Status=Erledigt\" geben, dann variants (ids). Instanzen danach mit instance und properties/variant. Slots (freie Inhaltsbereiche wie in Figma): property type slot mit bind auf einen Rahmen der Komponente; Inhalt je Instanz mit create/instance/clone/move und parent = Instanz, slot = Name – statt die Komponente zu klonen und Kinder zu löschen.",
      "props: Koordinaten relativ zum Elternknoten; fill/stroke als #rrggbb; fillVariable bindet an eine Farbvariable; autoLayout/layoutChild wie in Figma (Auto-Layout-Rahmen werden neu berechnet, Texte neu gesetzt).",
      "Ebenen in Instanzen: props.layers an der Instanz ({\"Inhalt/Titel\": {\"text\": …}}) oder update mit id \"<Instanz>;<Pfad>\" (Segmente als Namen oder IDs, auch gemischt) – wird zum Override, die Instanz bleibt mit der Komponente verbunden. Symbole und andere verschachtelte Instanzen tauschen: properties mit der Instance-Swap-Eigenschaft (list_components nennt sie, z. B. {\"Icon\": \"Search\"}) oder layers mit swap ({\"Suche/Icon\": {\"swap\": {\"component\": \"Search\", \"variant\": {\"Theme\": \"Filled\"}}}}); fehlende Ziele werden aus eingebundenen Bibliotheken übernommen. Mit apply liefert die Antwort refs und nodes (ID, Name, Typ, Eltern der neuen Ebenen, auch der Kinder von Kopien; ab 40 gekürzt, verbose: true nennt alle). Die Antwort enthält ein Bild des betroffenen Rahmens (screenshot: false spart es) und unter rules die Befunde des Regelwerks an den neuen bzw. geänderten Ebenen (fremde Komponenten, nicht erlaubte Schriften, Farben ohne Token …) – vorher get_design_rules lesen, Befunde mit weiteren Änderungen beheben. Braucht Rolle Entwickeln und Scope write.",
      "Pflege von Bibliotheken: updatePage (id, name, background, index) und deletePage (id, confirmName = genauer Seitenname; nie die letzte Seite, interne Seiten und Seiten mit anderswo benutzten Komponenten nur mit force); updateProperty (component, name, newName, default, preferred, description) und deleteProperty (component, name – Bindungen und Instanzwerte fallen weg); variables je Variable zusätzlich alias/aliases (Alias auf andere Variable), scopes, codeSyntax {WEB, ANDROID, iOS}, rename und delete (nur unbenutzte); style (type paint|text|effect, name, from: Ebene oder color bzw. text {fontFamily, fontSize, …}; gleicher Name ändert den Stil, delete löscht einen unbenutzten) – danach mit fillStyle/textStyle verknüpfen. props.bindVariables bindet Zahlen an Variablen ({\"gap\": \"Spacing/md\", \"cornerRadius\": \"Radius/sm\", \"padding\": \"Spacing/lg\"}), props.runs setzt Textabschnitte ([{start, end, fontWeight, fontStyle, fill, textDecoration, link}]). props.description setzt die Beschreibung einer Komponente bzw. eines Komponentensets (null entfernt), props.modes den Variablen-Mode je Ebene ({\"Thema\": \"Dunkel\"}, null = wieder erben; nicht an Ebenen in Instanzen).",
      "apply: true wendet den Satz sofort an (braucht Bearbeitungsrecht) – für eigene Entwürfe ohne Abnahme; in geteilten Dateien lieber vorschlagen.",
    ].join(" "),
    input: {
      fileId, title: z.string().min(1).max(200), description: z.string().max(5000).optional(), ops: z.array(op).min(1).max(500),
      apply: z.boolean().optional().describe("sofort anwenden statt vorschlagen (Bearbeitungsrecht)"),
      screenshot: z.boolean().optional().describe("Bild des betroffenen obersten Rahmens mitliefern (Ergebnis bzw. Vorschau); über MCP standardmäßig an"),
      verbose: z.boolean().optional().describe(`alle neuen Ebenen in nodes nennen; sonst höchstens ${NODE_LIST_LIMIT} (refs sind immer vollständig)`),
    },
    action: "develop",
    async run(ctx, { fileId, title, description, ops, apply, screenshot: wantShot, verbose }) {
      const screenshot = wantShot ?? !!ctx.mcp;
      // Regelwerk beim Anlegen: Nachbauten von Mustern melden, nur mit Begründung zulassen oder sperren
      const created = await createGate(ctx, fileId, ops as never);
      const gateJson = created ? { localComponents: { gate: created.gate, findings: created.findings.map(({ blocking: _b, ...f }) => f) } } : {};
      if (created?.findings.some((f) => f.justification)) {
        const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "read");
        await ctx.audit(ctx.principal, { orgId, action: "design_rules.exception", targetType: "file", targetId: fileId, data: { title, exceptions: created.findings.filter((f) => f.justification).map((f) => ({ kind: f.kind, name: f.name, justification: f.justification, similar: f.similar.map((x) => x.name) })) } });
      }
      if (apply) {
        // in einem Zug: nur einmal planen (Vorschlag, Vorschau und Annahme einzeln planen je neu – bei großen Dateien teuer)
        const { changeSet: done, plan } = await ctx.changeSets.proposeApplied(ctx.principal, fileId, { title, description, ops: ops as never });
        const touched = [...plan.created.map((n) => n.id), ...Object.keys(plan.updated)];
        // an geänderte Variablen gebundene Ebenen, die danach nachgezogen wurden (Strang Y)
        const r = { preview: { ...summarizePlan(plan), refs: plan.refs, ...(plan.boundValues ? { boundValues: plan.boundValues } : {}), ...(plan.boundValuesError ? { boundValuesError: plan.boundValuesError } : {}) } };
        // große Dateien: nur die Seiten der geänderten Ebenen samt Hülle (Strang V); Prüfregeln mit Katalog der ganzen Datei
        const after = touched.length ? await ctx.loadDocFor(fileId, touched) : undefined;
        // Regelwerk: Befunde an den neuen bzw. geänderten Ebenen (IDs nach dem Anwenden)
        const appliedIds = [...(done.summary.nodes ?? []).map((n) => n.id), ...touched];
        const rules = after ? await ruleFindings(ctx, fileId, after.document, appliedIds) : undefined;
        if (after) reportAgent(ctx, fileId, after.document, `baut ${screenLabel(after.document, touched) ?? title}`, touched);
        const json = { id: done.id, status: done.status, ...r.preview, refs: done.summary.refs, ...nodeList(done.summary.nodes ?? [], verbose), ...(rules ? { rules } : {}), ...gateJson };
        const shot = screenshot && after ? await changeSetImage(after, after.document, touched) : undefined;
        return shot
          ? { image: shot.image, json: { ...json, screenshot: shot.nodeId, hint: "Angewendet; das Bild zeigt den Rahmen danach. Rückgängig im Editor oder mit neuen Befehlen." } }
          : { json: { ...json, hint: "Angewendet. Ergebnis: get_screenshot (nodeId); Rückgängig im Editor oder mit neuen Befehlen." } };
      }
      const r = await ctx.changeSets.propose(ctx.principal, fileId, { title, description, ops: ops as never });
      // berührte Ebenen aus der Planung (für das Bild)
      const pv = await ctx.changeSets.preview(ctx.principal, fileId, r.changeSet.id);
      const touched = pv.plan ? [...pv.plan.created.map((n) => n.id), ...Object.keys(pv.plan.updated)] : [];
      const planned = pv.plan ? applyPlan(pv.doc, pv.plan) : undefined;
      const rules = planned ? await ruleFindings(ctx, fileId, planned, touched) : undefined;
      // Agenten-Präsenz: am betroffenen Rahmen (neue Ebenen gibt es erst nach dem Annehmen – dann am Elternrahmen)
      const anchor = pv.plan ? [...Object.keys(pv.plan.updated), ...pv.plan.created.map((n) => n.parentId ?? "").filter((id) => pv.doc.nodes[id])] : [];
      reportAgent(ctx, fileId, pv.doc, `schlägt vor: ${title}`, anchor);
      const json = { id: r.changeSet.id, status: r.changeSet.status, ...r.preview, ...(rules ? { rules } : {}), ...gateJson };
      // Bilder: bei großen Dateien nur die des Pakets (Strang AJ), sonst wie bisher aus dem ganzen Stand
      const shot = screenshot && planned ? await changeSetImage(isPartial(planned) ? { images: await ctx.docs.imagesFor(fileId, planned) } : await ctx.loadDoc(fileId), planned, touched) : undefined;
      return shot
        ? { image: shot.image, json: { ...json, screenshot: shot.nodeId, hint: "Das Bild zeigt die Vorschau; angenommen wird im Editor (oder mit apply_change_set, wenn du bearbeiten darfst)." } }
        : { json: { ...json, hint: "Vorschau: get_screenshot mit changeSetId; angenommen wird im Editor (oder mit apply_change_set, wenn du bearbeiten darfst)." } };
    },
  }),

  define({
    name: "apply_change_set",
    title: "Änderungssatz anwenden",
    description: "Wendet einen offenen Änderungssatz auf den Live-Stand an (wie „Annehmen“ im Editor) – gegen den aktuellen Stand neu geplant. Braucht Bearbeitungsrecht und Scope write.",
    input: { fileId, id: changeSetId },
    action: "write",
    async run(ctx, { fileId, id }) { const { ops: _o, ...c } = await ctx.changeSets.apply(ctx.principal, fileId, id); return { json: c }; },
  }),

  define({
    name: "list_change_sets",
    title: "Änderungssätze",
    description: "Vorgeschlagene Änderungssätze einer Datei (neueste zuerst) mit Status open, applied oder discarded, Zusammenfassung und Entscheidung.",
    input: { fileId, status: z.enum(["open", "applied", "discarded"]).optional() },
    async run(ctx, { fileId, status }) {
      return { json: (await ctx.changeSets.list(ctx.principal, fileId, status)).map(({ ops, ...c }) => ({ ...c, opCount: ops.length })) };
    },
  }),

  define({
    name: "get_change_set",
    title: "Änderungssatz im Detail",
    description: "Ein Änderungssatz mit Befehlen und der Prüfung gegen den aktuellen Stand (passt er noch? was würde angelegt/geändert/gelöscht?).",
    input: { fileId, id: changeSetId },
    async run(ctx, { fileId, id }) {
      const pv = await ctx.changeSets.preview(ctx.principal, fileId, id);
      return { json: { ...pv.changeSet, check: pv.plan ? { ok: true, created: pv.plan.created.map((n) => n.id), updated: Object.keys(pv.plan.updated), deleted: pv.plan.deleted, refs: pv.plan.refs } : { ok: false, error: pv.error } } };
    },
  }),

  define({
    name: "discard_change_set",
    title: "Änderungssatz zurückziehen",
    description: "Zieht einen eigenen offenen Vorschlag zurück (fremde nur mit Bearbeitungsrecht), z. B. um ihn durch einen besseren zu ersetzen. Braucht Rolle Entwickeln und Scope write.",
    input: { fileId, id: changeSetId, reason: z.string().max(1000).optional() },
    action: "develop",
    async run(ctx, { fileId, id, reason }) { const { ops: _o, ...c } = await ctx.changeSets.discard(ctx.principal, fileId, id, reason); return { json: c }; },
  }),

  // ---- Rückmeldungen aus der Anwendung (nur Instanz-Administration) ----
  define({
    name: "list_feedback",
    title: "Rückmeldungen auflisten",
    description: "Fehlermeldungen, Funktionswünsche und Fragen, die Nutzer über „Feedback senden“ geschickt haben – neueste zuerst. Standard: offene (new, in_progress). Details mit get_feedback. Nur für die Administration der Instanz.",
    input: {
      status: z.enum([...FEEDBACK_STATUS, "open", "all"]).optional().describe("open (Standard) = new + in_progress; all = alle"),
      kind: z.enum(FEEDBACK_KINDS).optional().describe("bug = Fehler, feature = Funktion, question = Frage"),
      limit: z.number().int().min(1).max(500).optional(),
    },
    async run(ctx, { status, kind, limit }) {
      ctx.feedback.requireHandler(ctx.principal);
      return { json: await ctx.feedback.list({ status: status === "all" ? undefined : status ?? "open", kind, limit }) };
    },
  }),

  define({
    name: "get_feedback",
    title: "Rückmeldung im Detail",
    description: "Eine Rückmeldung mit Beschreibung, Kontext (Seite, Datei, Seite im Dokument, Auswahl, Ansicht, Browser, App-Version), Protokoll der letzten Fehler und Warnungen und dem Bildschirmfoto. Mit fileId/selection im Kontext lassen sich get_node und get_screenshot direkt anschließen.",
    input: { id: z.uuid().describe("ID aus list_feedback") },
    async run(ctx, { id }) {
      ctx.feedback.requireHandler(ctx.principal);
      const item = await ctx.feedback.get(id);
      const shot = item.hasScreenshot ? await ctx.feedback.screenshot(id) : undefined;
      // MCP-Bilder: PNG erwartet; JPEG wird mit eigenem Typ geliefert
      if (shot) return { image: { data: Buffer.from(shot.bytes).toString("base64"), mimeType: shot.type as "image/png" | "image/jpeg" }, json: item };
      return { json: item };
    },
  }),

  define({
    name: "update_feedback",
    title: "Rückmeldung bearbeiten",
    description: "Setzt den Stand einer Rückmeldung (in_progress beim Beginnen, done nach der Umsetzung, rejected mit Begründung) und optional eine Antwort/Lösung, die die meldende Person in der Anwendung sieht. Braucht Scope write.",
    input: {
      id: z.uuid(),
      status: z.enum(FEEDBACK_STATUS).optional(),
      resolution: z.string().max(20_000).optional().describe("Was umgesetzt wurde (z. B. Commit) oder warum nicht"),
    },
    action: "write",
    async run(ctx, { id, status, resolution }) {
      const by = ctx.feedback.requireHandler(ctx.principal, true);
      return { json: await ctx.feedback.update(id, by, { status, resolution }) };
    },
  }),
  ...l10nQueries,
  ...responsiveQueries,
  ...bindingQueries,
  ...codeQueries,
  ...agentPresenceQueries,
  ...dataQueries,
  ...usabilityQueries,
  ...protoQueries,
  ...branchQueries,
  ...requirementQueries,
  ...specQueries,
  ...inspectQueries,
  ...readQueries,
  ...dumpQueries,
  ...backupQueries,
  ...adminQueries,
];

export type AnyQuery = (typeof queries)[number];

/** Führt eine Abfrage mit Rechteprüfung aus – einziger Einstieg für REST und MCP. */
export async function runQuery(ctx: QueryContext, q: AnyQuery, input: Record<string, unknown>): Promise<QueryResult> {
  if (typeof input["fileId"] === "string") {
    const { role } = await ctx.access.requireFile(ctx.principal, input["fileId"], q.action ?? "read");
    if ((q as { export?: boolean }).export && !exportAllowed(role, (await ctx.files.get(input["fileId"]))?.viewerExport ?? true)) {
      throw Object.assign(new Error("Export ist für diese Datei gesperrt."), { statusCode: 403 });
    }
  }
  else if (!ctx.principal.user) throw Object.assign(new Error("Anmeldung erforderlich"), { statusCode: 401 });
  return (q.run as (c: QueryContext, i: unknown) => Promise<QueryResult>)(ctx, input);
}
