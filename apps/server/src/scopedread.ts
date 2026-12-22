/**
 * Lesen einzelner Knoten großer Dateien über das Seitenpaket ihrer Seite (docs/19 Phase 4, Strang S).
 *
 * MCP-Werkzeuge wie `get_node`, `get_screenshot` oder die Prüfungen brauchen nur die Seite des Knotens samt
 * Abhängigkeitshülle (Komponenten anderer Seiten), Kopf und Tabellen. `DocumentService.loadCurrent` lädt dafür das
 * ganze gespeicherte Dokument (bei 100k Knoten ≈ 0,9 GB Spitze) und setzt bei Live-Änderungen zusätzlich das ganze
 * Live-Dokument zusammen (≈ 1,1 GB). Hier entsteht stattdessen nur das Seitenpaket:
 *
 *   - mit Live-Änderungen (seitenweise): `LiveDocs.packageDocument` – Kopf live, unveränderte Seiten aus der Ablage v2,
 *     geladene bzw. geänderte Seiten aus ihrem Doc;
 *   - ohne Live-Änderungen: dasselbe Paket aus der Ablage v2 des gespeicherten Stands (wie `/package` für den Browser).
 *
 * Das Paket ist ein gültiges MoqliDocument (Wurzel, alle Seiten flach, Seite(n) ganz, Hülle, alle Tabellen); was auf
 * der Seite gerechnet wird, ergibt dasselbe wie auf dem ganzen Dokument (`pagePackage`, Orakeltests). Kleine Dateien
 * und Fälle ohne Ablage v2 bzw. mit unbekanntem Änderungsstand gehen wie bisher über `loadCurrent`.
 */
import { buildChildIndex, pagePackage, type MoqliDocument, type NodeId, type PartialDocument } from "@moqli/model";
import type { DocumentService, LoadedDocument } from "./documents.ts";
import type { LiveDocs } from "./livedoc.ts";
import { PAGE_DOCS_MIN_NODES } from "./livepaged.ts";
import { manifestFor, v2SourceFor } from "./pagepackage.ts";
import type { FileMeta, FileStore } from "./storage.ts";
import { locationIndex } from "./storagev2.ts";

export interface ScopedReadDeps { docs: DocumentService; live: LiveDocs; files: FileStore }

/** Nur Tests: Dateien, die immer über `loadCurrent` lesen (Vergleich Seitenpaket == ganzes Dokument) */
export const scopedReadOff = new Set<string>();
/** Nur Tests: auch kleine Dateien über das Seitenpaket lesen */
export const scopedReadOn = new Set<string>();

/** Zuschnitt des Pakets für `loadForNodes` */
export interface ScopedReadOptions {
  /** benutzte Komponenten in Sets mit allen Varianten (Code erzeugen, Code Connect; Strang V) */
  fullSets?: boolean;
}

/** Zähler für Tests und Messungen: wie oft ein Seitenpaket statt des ganzen Dokuments gelesen wurde */
export const scopedReadStats = { packages: 0, fallbacks: 0 };

/** Ist die Datei groß genug für Seitenpakete? (wie die Schwelle für Seiten-Y.Docs, oder schon seitenweise geöffnet) */
export function wantsPackages(d: Pick<ScopedReadDeps, "live">, fileId: string, meta: { stats?: { nodes?: number } }): boolean {
  if (scopedReadOff.has(fileId)) return false;
  return scopedReadOn.has(fileId) || d.live.isPaged(fileId) === true || (meta.stats?.nodes ?? 0) >= PAGE_DOCS_MIN_NODES;
}

/**
 * Aktueller Stand (wie `loadCurrent`) für Abfragen an einzelnen Knoten: enthält die ganzen Seiten der Knoten `ids`
 * (Adressen in Instanzen: erster Teil), deren Hülle, alle Seitenknoten flach und alle Tabellen – andere Seiten fehlen.
 * Nicht für Abfragen über die ganze Datei (Suche, Gliederung, Kataloge).
 */
export async function loadForNodes(d: ScopedReadDeps, fileId: string, ids: string[], opts: ScopedReadOptions = {}): Promise<LoadedDocument> {
  const nodes = [...new Set(ids.map((a) => a.split(";")[0]!).filter(Boolean))];
  const r = nodes.length ? await packageFor(d, fileId, nodes, opts) : undefined;
  if (r) { scopedReadStats.packages++; return r; }
  scopedReadStats.fallbacks++;
  return d.docs.loadCurrent(fileId, d.live);
}

/**
 * Nur das Seitenpaket der Knoten (wie `loadForNodes`), ohne Rückfall: undefined bei kleinen Dateien bzw. ohne Ablage
 * v2 – dann liest der Aufrufer wie bisher (z. B. `loadLiveDocument`).
 */
export async function packageForNodes(d: ScopedReadDeps, fileId: string, ids: string[], opts: ScopedReadOptions = {}): Promise<LoadedDocument | undefined> {
  const nodes = [...new Set(ids.map((a) => a.split(";")[0]!).filter(Boolean))];
  const r = nodes.length ? await packageFor(d, fileId, nodes, opts) : undefined;
  if (r) scopedReadStats.packages++;
  return r;
}

async function packageFor(d: ScopedReadDeps, fileId: string, nodes: NodeId[], opts: ScopedReadOptions): Promise<LoadedDocument | undefined> {
  const r = await packageDocumentFor(d, fileId, nodes, opts);
  if (!r) return undefined;
  const { meta, document } = r;
  return { meta, document, images: await d.docs.imagesFor(fileId, document), children: buildChildIndex(document) };
}

/**
 * Nur das Seitenpaket der Knoten (aktueller Stand) ohne Bilder und ohne Rückfall – für Abfragen, die Seite für Seite
 * über viele Pakete laufen (Prüfen der ganzen Datei, Strang AK). undefined: kleine Datei bzw. kein Paket möglich.
 */
export async function packageDocumentFor(d: ScopedReadDeps, fileId: string, nodes: NodeId[], opts: ScopedReadOptions = {}): Promise<{ meta: FileMeta; document: PartialDocument } | undefined> {
  const meta = await d.files.get(fileId);
  if (!meta || !wantsPackages(d, fileId, meta)) return undefined;
  const document = await d.live.dirty(fileId)
    ? (await d.live.packageDocument(fileId, { pagesOf: nodes, ...(opts.fullSets ? { fullSets: true } : {}) }))?.doc
    : await storedPackage(d, fileId, meta.version, nodes, opts);
  return document && { meta, document };
}

/** Seitenpaket der Knoten aus der Ablage v2 eines gespeicherten Stands (undefined: Stand schon geladen bzw. kein v2) */
async function storedPackage(d: ScopedReadDeps, fileId: string, version: number, nodes: NodeId[], opts: ScopedReadOptions = {}): Promise<PartialDocument | undefined> {
  // gespeicherter Stand schon geladen: dann ist er billiger als ein Paket
  if (d.docs.peekSettled(fileId)) return undefined;
  const m = await manifestFor(d.files, fileId, version).catch(() => undefined);
  if (!m) return undefined;
  const loc = locationIndex(m);
  const pageIds = new Set(m.pages.map((p) => p.id));
  const pages = [...new Set(nodes.map((id) => (pageIds.has(id) ? id : m.pages[loc.get(id)?.[0] ?? -1]?.id)).filter((p): p is string => !!p))];
  const po = opts.fullSets ? { fullSets: true } : {};
  const src = await v2SourceFor(d.files, fileId, version, { pages, nodes: [] }, po);
  if (!src) return undefined;
  const pkg = pagePackage(src.doc, src.children, pages, [], po);
  return { ...pkg, partial: { pages, nodeCounts: src.nodeCounts ?? {} } };
}

/**
 * Gespeicherter Stand (wie `DocumentService.load`) für Abfragen an einzelnen Knoten, z. B. die Verankerung neuer
 * Kommentare: bei großen Dateien nur das Seitenpaket der Knoten aus der Ablage v2, sonst das ganze Dokument.
 */
export async function savedForNodes(d: ScopedReadDeps, fileId: string, ids: string[]): Promise<MoqliDocument> {
  const nodes = [...new Set(ids.map((a) => a.split(";")[0]!).filter(Boolean))];
  const meta = await d.files.get(fileId);
  const pkg = meta && nodes.length && wantsPackages(d, fileId, meta) ? await storedPackage(d, fileId, meta.version, nodes) : undefined;
  if (pkg) { scopedReadStats.packages++; return pkg; }
  scopedReadStats.fallbacks++;
  return (await d.docs.load(fileId)).document;
}
