/**
 * Geladene Dokumente im Speicher (LRU) und Import-Pipeline.
 */
import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { promisify } from "node:util";
import { gunzipSync, gzip, gzipSync } from "node:zlib";
import { importFig, readFigArchive } from "@moqli/io-figma";
import { documentFontFamilies, importPenpot, importSketch, isPenpotFile, isSketchFile, layoutImportedTexts, type FormatImportResult } from "@moqli/io-formats";
import { buildChildIndex, collectPathsAndImages, isMotionMime, migrateDocument, MODEL_VERSION, packGlyphs, type MoqliDocument, type Node, type NodeId, type TextLayouter } from "@moqli/model";
import { computeDigest, diffDigests, type ChangeSet, type Digest } from "./changes.ts";
import type { FileContent, FileMeta, FileStore, ImportedAnnotationRow, NewFile } from "./storage.ts";
import type { ImportTask } from "./importworker.ts";
import { clientDocument, splitDocument } from "./storagev2.ts";
import { copyLiveDocument, type LiveSnapshot } from "./livecopy.ts";
import { isLiveParts, runSave, takeLiveCommit, type LiveParts, type StoredDoc } from "./savecompute.ts";

export interface LoadedDocument {
  meta: FileMeta;
  document: MoqliDocument;
  images: Map<string, Uint8Array>;
  children: Map<NodeId, Node[]>;
}

export { CLIENT_EXT } from "./storagev2.ts";

/** Dokument für den Browser (liegt in storagev2.ts, damit der Speicher-Worker es ohne documents.ts nutzen kann) */
export { clientDocument } from "./storagev2.ts";

/** Gespeichertes Browser-Dokument: gzip, Glyphen gepackt (gleiche Folgen nur einmal, siehe glyphpack.ts) */
export function clientDocumentGz(doc: MoqliDocument): Uint8Array {
  return gzipSync(JSON.stringify(packGlyphs(clientDocument(doc))));
}
const gzipAsync = promisify(gzip);
/** wie `clientDocumentGz`, gepackt im Thread-Pool (Speichern großer Dateien hält den Hauptthread sonst Sekunden auf) */
export function clientDocumentGzAsync(doc: MoqliDocument): Promise<Uint8Array> {
  return gzipAsync(JSON.stringify(packGlyphs(clientDocument(doc))));
}

/** Format einer hochgeladenen Datei am Namen und Inhalt */
export function uploadFormat(name: string, bytes: Uint8Array): "figma" | "sketch" | "penpot" | "moqli" | undefined {
  if (/\.moqli$/i.test(name)) return "moqli";
  if (/\.fig$/i.test(name)) return "figma";
  if (/\.sketch$/i.test(name) && isSketchFile(bytes)) return "sketch";
  if (/\.penpot$/i.test(name) && isPenpotFile(bytes)) return "penpot";
  return undefined;
}

/** Quelle einer Datei im Figma-Format? (Sketch und Penpot liefern Bilder als eigene Assets) */
const isFig = (meta: Pick<FileMeta, "source">) => (meta.source?.format ?? "figma") === "figma";

/** Textsatz mit den Schriften, die ein Dokument braucht */
export type ImportLayouter = (families: Set<string>) => Promise<TextLayouter>;

/** Bilder einer .fig (ZIP-Einträge images/…), ohne die Nachricht zu dekodieren; leer bei Dateien ohne Archiv */
function figImages(src: Uint8Array): Map<string, Uint8Array> {
  try { return readFigArchive(src).images; } catch { return new Map(); }
}

/** Liest eine .fig und bereitet alles vor, was gespeichert wird (läuft im Server im Worker, siehe importworker.ts). */
export function prepareFigImport(originalName: string, bytes: Uint8Array): PreparedFig {
  const { document, images, report, thumbnail, annotations } = importFig(bytes);
  const name = originalName.replace(/\.fig$/i, "").replace(/^Draft[_:]\s*/, "") || document.name;
  return {
    meta: {
      name,
      source: { format: "figma", originalName, bytes: bytes.length, figVersion: report.source.version },
      stats: { nodes: report.nodeCount, pages: report.pages.length, variables: report.variables, images: images.size },
      pages: report.pages,
    },
    content: {
      source: bytes, report, thumbnail,
      clientDocGz: clientDocumentGz(document),
      digestGz: gzipSync(JSON.stringify(computeDigest(document))),
      // Ablage v2 schon im Worker zerlegen (Client-Form; die Vollform bleibt die .fig)
      v2: splitDocument(document, { ext: false }),
    },
    annotations,
  };
}

/** Vorbereiteter .fig-Import: Metadaten, gespeicherte Inhalte und Dev-Mode-Annotationen (für die Datenbank) */
export interface PreparedFig { meta: NewFile; content: FileContent & { clientDocGz: Uint8Array }; annotations: ImportedAnnotationRow[] }

/** Speicher für einen Import-Worker (MB); große Figma-Dateien brauchen beim Dekodieren kurzzeitig rund 3 GB */
export const IMPORT_MEMORY_MB = Number(process.env["MOQLI_IMPORT_MEMORY_MB"]) || 6144;

export interface DocumentServiceOptions {
  /** .fig-Importe in einem Worker-Thread mit eigenem Heap ausführen (Serverbetrieb) */
  isolateImports?: boolean;
  /** Speicherbudget der geladenen Volldokumente in Bytes (geschätzt; Standard DOC_CACHE_MB_DEFAULT) */
  budgetBytes?: number;
  /** Version aus dem Live-Stand im Worker-Thread rechnen (Standard wie `isolateImports`; savecompute.ts, Strang AF) */
  saveWorker?: boolean;
  /** Fehler im Hintergrund bzw. Details zu Fehlern, die die Person nur verständlich gemeldet bekommt */
  log?: (msg: string, err?: unknown) => void;
}

/** Meldung, wenn eine Version nicht gerechnet werden konnte (Worker und Wiederholung gescheitert) */
export const SAVE_FAILED_MESSAGE = "Die Version konnte nicht gespeichert werden. Deine Änderungen bleiben erhalten – bitte später noch einmal versuchen.";

/** Standardbudget der geladenen Volldokumente (MB, geschätzter Heap), einstellbar mit MOQLI_DOC_CACHE_MB */
export const DOC_CACHE_MB_DEFAULT = 2048;

/**
 * Geschätzter Heap eines geladenen Dokuments: JSON-Länge × 5 (gemessen: 176 MB JSON ≈ 0,9 GB nach `JSON.parse`),
 * ohne bekannte Länge ≈ 4 KB je Knoten, dazu die Bilder.
 */
function loadedBytes(d: LoadedDocument, jsonLength: number | undefined): number {
  let images = 0;
  for (const b of d.images.values()) images += b.length;
  return (jsonLength ? jsonLength * 5 : Object.keys(d.document.nodes).length * 4096) + images;
}

/** Kennzahlen zum Speicher der geladenen Volldokumente (Verwaltung, Messung) */
export interface DocCacheStats { docs: number; maxDocs: number; budgetBytes: number; estimatedBytes: number; files: { fileId: string; estimatedBytes: number }[] }

export class DocumentService {
  private cache = new Map<string, Promise<LoadedDocument>>();
  /** geschätzte Größe fertig geladener Dokumente im Merkspeicher */
  private cacheBytes = new Map<string, number>();
  /** Importe nacheinander: zwei große Dateien gleichzeitig würden den Speicher verdoppeln */
  private importQueue: Promise<unknown> = Promise.resolve();
  constructor(private readonly store: FileStore, private readonly maxCached = 4, private readonly options: DocumentServiceOptions = {}) {}

  /** Aufgabe im Import-Worker (oder ohne Isolation direkt) ausführen */
  private runImport<T>(task: ImportTask, inline: () => T): Promise<T> {
    if (!this.options.isolateImports) return Promise.resolve().then(inline);
    const run = () => new Promise<T>((resolve, reject) => {
      const w = new Worker(new URL("./importworker.ts", import.meta.url), { workerData: task, resourceLimits: { maxOldGenerationSizeMb: IMPORT_MEMORY_MB } });
      let done = false;
      w.once("message", (m: T) => { done = true; resolve(m); void w.terminate(); });
      w.once("error", (e: Error & { code?: string }) => {
        done = true;
        reject(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? new Error(`zu wenig Arbeitsspeicher für den Import (Grenze ${IMPORT_MEMORY_MB} MB, einstellbar mit MOQLI_IMPORT_MEMORY_MB)`) : e);
      });
      w.once("exit", (code) => { if (!done) reject(new Error(`Import abgebrochen (Code ${code})`)); });
    });
    const p = this.importQueue.then(run, run);
    this.importQueue = p.catch(() => undefined);
    return p;
  }

  /** .fig vorbereiten (Worker): Metadaten und alles, was gespeichert wird */
  private async prepare(originalName: string, bytes: Uint8Array): Promise<PreparedFig> {
    const r = await this.runImport<PreparedFig>({ task: "prepare", name: originalName, bytes }, () => prepareFigImport(originalName, bytes));
    return { meta: r.meta, content: { ...r.content, source: bytes }, annotations: r.annotations ?? [] };
  }

  /** .fig vollständig importieren, um sie zu laden (Worker): Dokument und Bilder */
  private async importDocument(bytes: Uint8Array): Promise<{ document: MoqliDocument; images: Map<string, Uint8Array> }> {
    if (!this.options.isolateImports) { const r = importFig(bytes); return { document: r.document, images: r.images }; }
    const r = await this.runImport<{ json: Uint8Array; images: [string, Uint8Array][] }>({ task: "load", bytes }, () => { throw new Error("unerreichbar"); });
    return { document: JSON.parse(Buffer.from(r.json.buffer, r.json.byteOffset, r.json.byteLength).toString("utf8")) as MoqliDocument, images: new Map(r.images) };
  }

  async importFig(projectId: string, createdBy: string | null, originalName: string, bytes: Uint8Array): Promise<FileMeta> {
    const { meta, content, annotations } = await this.prepare(originalName, bytes);
    const file = await this.store.create(randomUUID(), projectId, createdBy, meta, content);
    if (annotations.length) await this.store.syncImportedAnnotations(file.id, createdBy, annotations);
    return file;
  }

  /**
   * Import aus einem anderen Werkzeug (Sketch, Penpot): Das Dokument wird einmal abgebildet, die Texte werden mit
   * den Schriften der Organisation gesetzt und als bearbeitetes Dokument gespeichert; Bilder liegen als Assets
   * neben der Datei, die Originaldatei bleibt als Quelle erhalten.
   */
  async importForeign(projectId: string, createdBy: string | null, originalName: string, bytes: Uint8Array, format: "sketch" | "penpot", layouter: ImportLayouter): Promise<FileMeta> {
    const r: FormatImportResult = format === "sketch" ? importSketch(bytes, { fileName: originalName }) : importPenpot(bytes, { fileName: originalName });
    const document = r.document;
    const layout = layoutImportedTexts(document, await layouter(documentFontFamilies(document)));
    if (layout.failed) r.report.warnings.push(`${layout.failed} Texte ließen sich nicht setzen`);
    const name = originalName.replace(/\.(sketch|penpot)$/i, "") || document.name;
    const id = randomUUID();
    for (const [h, b] of r.images) await this.store.writeAsset(id, h, b, document.assets[h]?.mime ?? "application/octet-stream");
    return this.store.create(id, projectId, createdBy, {
      name,
      source: { format, originalName, bytes: bytes.length, figVersion: r.report.source.version },
      stats: { nodes: r.report.nodeCount, pages: r.report.pages.length, variables: r.report.variables, images: r.images.size },
      pages: r.report.pages,
    }, {
      source: bytes, report: r.report, thumbnail: r.thumbnail, document,
      documentGz: () => gzipAsync(JSON.stringify(document)),
      clientDocGz: () => clientDocumentGzAsync(document),
      digestGz: await gzipAsync(JSON.stringify(computeDigest(document))),
    });
  }

  /** Neue Version einer bestehenden Datei aus einer .fig. */
  async importVersion(fileId: string, createdBy: string | null, originalName: string, bytes: Uint8Array, label?: string): Promise<FileMeta> {
    const { meta: { name: _name, ...meta }, content, annotations } = await this.prepare(originalName, bytes);
    const out = await this.store.addVersion(fileId, createdBy, meta, content, label);
    // übernommene Annotationen der vorigen .fig ersetzen (von Hand angelegte bleiben)
    await this.store.syncImportedAnnotations(fileId, createdBy, annotations);
    this.evict(fileId);
    return out;
  }

  /** Fingerabdruck einer Version; fehlt er (ältere Importe), wird er aus der Quelle berechnet und gespeichert. */
  async digest(fileId: string, version: number, current: number): Promise<Digest> {
    const gz = await this.store.readDigest(fileId, version, current);
    const stored = gz ? JSON.parse(gunzipSync(gz).toString("utf8")) as Digest : undefined;
    if (stored && stored.version >= 2) return stored;
    const native = await this.store.readVersionDocument(fileId, version, current);
    // älterer Fingerabdruck ohne Prototyp-Aspekt: aus dem gespeicherten Dokument neu berechnen (Figma-Quellen nicht neu importieren)
    if (stored) {
      if (!native) return stored;
      const doc = version === current ? (await this.load(fileId)).document : migrateDocument(JSON.parse(gunzipSync(native).toString("utf8")) as MoqliDocument);
      const d = computeDigest(doc);
      await this.store.writeDigest(fileId, version, current, gzipSync(JSON.stringify(d)));
      return d;
    }
    if (native && version !== current) {
      const d = computeDigest(migrateDocument(JSON.parse(gunzipSync(native).toString("utf8")) as MoqliDocument));
      await this.store.writeDigest(fileId, version, current, gzipSync(JSON.stringify(d)));
      return d;
    }
    const src = await this.store.readVersionSource(fileId, version, current);
    if (!src) throw Object.assign(new Error(`Version ${version} ist nicht mehr vorhanden`), { statusCode: 404 });
    const meta = await this.store.get(fileId);
    if (meta && !isFig(meta) && version !== current) throw Object.assign(new Error(`Version ${version} ist nicht mehr vorhanden`), { statusCode: 404 });
    const d = version === current ? computeDigest((await this.load(fileId)).document) : computeDigest((await this.importDocument(src)).document);
    await this.store.writeDigest(fileId, version, current, gzipSync(JSON.stringify(d)));
    return d;
  }

  /** Änderungen zwischen zwei Versionen (Standard: vorige → aktuelle). */
  async changes(meta: FileMeta, from?: number, to?: number): Promise<ChangeSet> {
    const b = to ?? meta.version;
    const a = from ?? Math.max(1, b - 1);
    if (a < 1 || b > meta.version || a > b) throw Object.assign(new Error(`Versionen ${a}…${b} gibt es nicht (aktuell: ${meta.version})`), { statusCode: 400 });
    // beim Speichern im Worker schon gerechnet (Strang AF) – einmal abholen
    const pre = this.savedChanges.get(`${meta.id}:${a}:${b}`);
    if (pre) { this.savedChanges.delete(`${meta.id}:${a}:${b}`); return pre; }
    if (a === b) return diffDigests({ version: 1, nodes: {}, variables: {} }, { version: 1, nodes: {}, variables: {} }, a, b);
    return diffDigests(await this.digest(meta.id, a, meta.version), await this.digest(meta.id, b, meta.version), a, b);
  }

  /**
   * Neue Version aus einem in Moqli bearbeiteten Dokument (Live-Stand). Das Live-Dokument kennt nur die
   * Browser-Fassung der Knoten; Figma-Rohdaten (`ext`) kommen aus der bisherigen Fassung dazu.
   */
  async saveDocumentVersion(fileId: string, createdBy: string | null, edited: MoqliDocument | LiveParts, label?: string, source?: Uint8Array, auto = false): Promise<FileMeta> {
    if (isLiveParts(edited)) return this.saveLiveParts(fileId, createdBy, edited, label, auto);
    const liveBase = takeLiveCommit(edited);
    const base = await this.load(fileId);
    const nodes: Record<NodeId, Node> = {};
    for (const [id, n] of Object.entries(edited.nodes)) {
      const old = base.document.nodes[id]?.ext?.figma;
      nodes[id] = old ? { ...n, ext: { ...n.ext, figma: { ...old, ...n.ext?.figma } } } : n;
    }
    const document: MoqliDocument = { ...edited, nodes, modelVersion: MODEL_VERSION };
    const children = buildChildIndex(document);
    const count = (id: NodeId): number => (children.get(id) ?? []).reduce((a, c) => a + 1 + count(c.id), 0);
    const pages = (children.get(document.rootId) ?? []).filter((p) => p.type === "page").map((p) => ({
      id: p.id, name: p.name, nodeCount: count(p.id),
      internal: p.internal ?? base.meta.pages.find((q) => q.id === p.id)?.internal ?? false,
    }));
    const meta = {
      source: base.meta.source, pages,
      stats: { nodes: Object.keys(nodes).length, pages: pages.length, variables: Object.keys(document.variables).length, images: Object.keys(document.assets).length },
    };
    const out = await this.store.addVersion(fileId, createdBy, meta, {
      ...(source ? { source } : {}),
      report: (await this.store.readReport(fileId)) ?? {},
      document,
      documentGz: () => gzipAsync(JSON.stringify(document)),
      clientDocGz: () => clientDocumentGzAsync(document),
      digestGz: await gzipAsync(JSON.stringify(computeDigest(document))),
    }, label, auto, liveBase !== undefined ? { liveBase } : {});
    this.evict(fileId);
    return out;
  }

  /** Änderungslisten aus `saveLiveParts` bis zum Abholen durch `changes` (Datei:von:bis) */
  private savedChanges = new Map<string, ChangeSet>();

  /**
   * Wie `saveDocumentVersion`, aber der Live-Stand kommt in Teilen (seitenweise Dateien) und gerechnet wird im
   * Worker-Thread (savecompute.ts, Strang AF): Zusammensetzen, Figma-Rohdaten, Fingerabdruck, Zerlegen, v1-Objekte und
   * die Änderungen zur Basis. Der Hauptthread liest und schreibt nur Blobs. Ergebnis gleich dem bisherigen Weg.
   */
  private saveLiveParts(fileId: string, createdBy: string | null, parts: LiveParts, label: string | undefined, auto: boolean): Promise<FileMeta> {
    return this.saveComputed(fileId, createdBy, parts, label, auto);
  }

  /** Version aus Live-Teilen bzw. einem gespeicherten Dokument (Wiederherstellen), gerechnet in `runSave` */
  private async saveComputed(fileId: string, createdBy: string | null, parts: LiveParts | StoredDoc, label: string | undefined, auto: boolean, source?: Uint8Array): Promise<FileMeta> {
    const liveBase = parts.kind === "live-parts" ? takeLiveCommit(parts) : undefined;
    const base = await this.store.get(fileId);
    if (!base) throw Object.assign(new Error("Datei nicht gefunden"), { statusCode: 404 });
    let r: Awaited<ReturnType<typeof runSave>>;
    try {
      r = await runSave({
        edited: parts,
        flags: { v1Compat: this.store.v1Compat, v2: this.store.v2 },
        base: { version: base.version, meta: { pages: base.pages, source: base.source } },
        existing: this.store.v2 ? await this.store.v2Names(fileId) : [],
      }, await this.store.saveIO(fileId), { worker: this.options.saveWorker ?? !!this.options.isolateImports, memoryMb: IMPORT_MEMORY_MB, log: this.options.log });
    } catch (e) {
      // Worker und Wiederholung gescheitert (bzw. Speichermangel): Details ins Log, der Person eine verständliche
      // Meldung – noch ist nichts angelegt, der Live-Stand bleibt unverändert (Review-Korrekturen, Befund 4c)
      this.options.log?.(`Version von ${fileId} nicht gerechnet`, e);
      throw Object.assign(new Error(SAVE_FAILED_MESSAGE), { statusCode: 503, cause: e });
    }
    const out = await this.store.addVersion(fileId, createdBy, r.meta, {
      ...(source ? { source } : {}),
      report: (await this.store.readReport(fileId)) ?? {},
      clientDocGz: r.v1?.clientGz ?? new Uint8Array(),
      digestGz: r.digestGz,
      prepared: { ...(r.v1 ? { v1: r.v1 } : {}), ...(r.v2 ? { v2: r.v2 } : {}) },
    }, label, auto, liveBase !== undefined ? { liveBase } : {});
    this.evict(fileId);
    // nur, wenn die neue Version direkt auf die Basis folgt (sonst rechnet `changes` wie bisher)
    if (out.version === base.version + 1) {
      if (r.baseDigestGz) await this.store.writeDigest(fileId, base.version, out.version, r.baseDigestGz);
      if (r.changes) {
        this.savedChanges.set(`${fileId}:${base.version}:${out.version}`, r.changes);
        while (this.savedChanges.size > 16) this.savedChanges.delete(this.savedChanges.keys().next().value!);
      }
    }
    return out;
  }

  /** Neue, leere Datei (in Moqli angelegt): eine Seite, keine Quelldatei */
  async createBlank(projectId: string, createdBy: string | null, name: string, pageName = "Seite 1"): Promise<FileMeta> {
    const base = { visible: true, locked: false, opacity: 1, blendMode: "normal" as const, transform: [1, 0, 0, 1, 0, 0] as Node["transform"], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false };
    const document: MoqliDocument = {
      modelVersion: MODEL_VERSION, name, rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
      nodes: {
        "0:0": { ...base, id: "0:0", type: "document", name, parentId: null, position: "a" },
        "0:1": { ...base, id: "0:1", type: "page", name: pageName, parentId: "0:0", position: "a" },
      },
    };
    return this.store.create(randomUUID(), projectId, createdBy, {
      name, source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: 2, pages: 1, variables: 0, images: 0 }, pages: [{ id: "0:1", name: pageName, internal: false, nodeCount: 0 }],
    }, {
      source: new Uint8Array(), report: {}, document,
      documentGz: () => gzipAsync(JSON.stringify(document)),
      clientDocGz: () => clientDocumentGzAsync(document),
      digestGz: await gzipAsync(JSON.stringify(computeDigest(document))),
    });
  }

  /**
   * Neue Datei aus einem Dokumentstand einer anderen Datei (Branch): Quelle (.fig mit Bildern), Figma-Rohdaten und
   * in Moqli hinzugekommene Bilder kommen von der Ursprungsdatei.
   */
  async createFromDocument(fromId: string, projectId: string, createdBy: string | null, name: string, edited: MoqliDocument): Promise<FileMeta> {
    const base = await this.load(fromId);
    const nodes: Record<NodeId, Node> = {};
    for (const [id, n] of Object.entries(edited.nodes)) {
      const old = base.document.nodes[id]?.ext?.figma;
      nodes[id] = old ? { ...n, ext: { ...n.ext, figma: { ...old, ...n.ext?.figma } } } : n;
    }
    const document: MoqliDocument = { ...edited, nodes, modelVersion: MODEL_VERSION };
    const id = randomUUID();
    for await (const h of this.store.listAssets(fromId)) { const b = await this.store.readAsset(fromId, h); if (b) await this.store.writeAsset(id, h, b, document.assets[h]?.mime ?? "application/octet-stream"); }
    return this.store.create(id, projectId, createdBy, {
      name, source: base.meta.source, pages: base.meta.pages,
      stats: { ...base.meta.stats, nodes: Object.keys(nodes).length, variables: Object.keys(document.variables).length },
    }, {
      source: await this.store.readSource(fromId),
      report: (await this.store.readReport(fromId)) ?? {}, document,
      documentGz: () => gzipAsync(JSON.stringify(document)),
      clientDocGz: () => clientDocumentGzAsync(document),
      digestGz: await gzipAsync(JSON.stringify(computeDigest(document))),
    });
  }

  /**
   * Wie `createFromDocument` für den Live-Stand einer Datei (Branch, Ableitung; Strang X): Liegt die Quelle in der
   * Ablage v2 mit Vollform, wird Seite für Seite kopiert (livecopy.ts) – unveränderte Seiten als gepackte Blobs, ohne
   * das gespeicherte Dokument zu laden. Sonst wie bisher.
   */
  async createFromLive(fromId: string, projectId: string, createdBy: string | null, name: string, snap: LiveSnapshot): Promise<FileMeta> {
    const id = randomUUID();
    // Rückfall/Vergleich: MOQLI_LIVECOPY=0 lädt wie bisher das ganze gespeicherte Dokument
    if (/^(0|false|aus|off)$/i.test(process.env["MOQLI_LIVECOPY"] ?? "")) return this.createFromDocument(fromId, projectId, createdBy, name, snap.doc);
    const copied = await copyLiveDocument(this.store, fromId, id, snap).catch(async (e: unknown) => {
      // halb geschriebene Blobs der neuen Datei entfernen, dann wie bisher
      await this.store.blobs.removePrefix(`files/${id}/`).catch(() => {});
      console.warn(`Seitenweises Kopieren von ${fromId} fehlgeschlagen (${(e as Error).message}); lade das ganze Dokument`);
      return undefined;
    });
    if (!copied) return this.createFromDocument(fromId, projectId, createdBy, name, snap.doc);
    const meta = await this.store.get(fromId);
    if (!meta) throw Object.assign(new Error("Datei nicht gefunden"), { statusCode: 404 });
    const document = copied.document;
    for await (const h of this.store.listAssets(fromId)) { const b = await this.store.readAsset(fromId, h); if (b) await this.store.writeAsset(id, h, b, document.assets[h]?.mime ?? "application/octet-stream"); }
    return this.store.createPrepared(id, projectId, createdBy, {
      name, source: meta.source, pages: meta.pages,
      stats: { ...meta.stats, nodes: Object.keys(document.nodes).length, variables: Object.keys(document.variables).length },
    }, {
      source: await this.store.readSource(fromId),
      report: (await this.store.readReport(fromId)) ?? {},
      digestGz: copied.digestGz, manifest: copied.manifest, ...(copied.v1 ? { v1: copied.v1 } : {}),
    });
  }

  /** Bilder aus einer anderen Datei übernehmen, die hier noch fehlen (nach einem Merge) */
  async copyAssets(fromId: string, toId: string, assets: Record<string, { mime: string }>) {
    for (const [h, a] of Object.entries(assets)) {
      if (await this.store.readAsset(toId, h)) continue;
      const b = await this.store.readAsset(fromId, h);
      if (b) await this.store.writeAsset(toId, h, b, a.mime);
    }
    this.evict(toId);
  }

  /**
   * Frühere Version als neue Version wiederherstellen (nichts geht verloren). Bearbeitete Versionen bringen ihr
   * Dokument mit, dazu die damalige .fig für die Bilder; reine Figma-Versionen werden aus ihrer .fig neu importiert.
   */
  async restoreVersion(fileId: string, createdBy: string | null, version: number, label: string): Promise<FileMeta> {
    const meta = await this.store.get(fileId);
    if (!meta) throw Object.assign(new Error("Datei nicht gefunden"), { statusCode: 404 });
    if (!Number.isInteger(version) || version < 1 || version >= meta.version) throw Object.assign(new Error(`Version ${version} lässt sich nicht wiederherstellen (aktuell: ${meta.version})`), { statusCode: 400 });
    const source = await this.store.readVersionSource(fileId, version, meta.version);
    if (!source) throw Object.assign(new Error(`Version ${version} ist nicht mehr vorhanden`), { statusCode: 404 });
    const native = await this.store.readVersionDocument(fileId, version, meta.version);
    if (native) {
      // mit Speicher-Worker: Entpacken, Zerlegen und Fingerabdruck dort, der Hauptthread liest und schreibt nur Blobs
      if (this.options.saveWorker ?? !!this.options.isolateImports) return this.saveComputed(fileId, createdBy, { kind: "stored-doc", gz: native }, label, false, source);
      const document = migrateDocument(JSON.parse(gunzipSync(native).toString("utf8")) as MoqliDocument);
      return this.saveDocumentVersion(fileId, createdBy, document, label, source);
    }
    if (!isFig(meta)) throw Object.assign(new Error(`Version ${version} hat kein gespeichertes Dokument`), { statusCode: 404 });
    return this.importVersion(fileId, createdBy, meta.source?.originalName ?? `${meta.name}.fig`, source, label);
  }

  /**
   * Vollständiges Dokument (mit Figma-Rohdaten) ohne Bilder – für Server-Migrationen von Live-Ständen. Nutzt den
   * Cache von `load`, sonst das gespeicherte Dokument; nur reine Figma-Dateien werden neu importiert.
   */
  async fullDocument(id: string): Promise<MoqliDocument> {
    const cached = this.cache.get(id);
    if (cached) return (await cached).document;
    const native = await this.store.readDocument(id);
    if (native) return migrateDocument(JSON.parse(gunzipSync(native).toString("utf8")) as MoqliDocument);
    const meta = await this.store.get(id);
    if (!meta || !isFig(meta)) throw Object.assign(new Error("Kein vollständiges Dokument"), { statusCode: 404 });
    return migrateDocument((await this.importDocument(await this.store.readSource(id))).document);
  }

  load(id: string): Promise<LoadedDocument> {
    let p = this.cache.get(id);
    if (!p) {
      p = (async () => {
        const meta = await this.store.get(id);
        if (!meta) throw Object.assign(new Error("Datei nicht gefunden"), { statusCode: 404 });
        const native = await this.store.readDocument(id);
        // mit gespeichertem Dokument nur die Bilder aus dem Archiv lesen – der volle Import großer Dateien kostet Gigabytes
        const src = isFig(meta) || !native ? await this.store.readSource(id) : undefined;
        const imported = src && !native ? await this.importDocument(src) : undefined;
        const images = imported?.images ?? (src && isFig(meta) ? figImages(src) : new Map<string, Uint8Array>());
        const json = native ? gunzipSync(native) : undefined;
        const document = migrateDocument(json ? (JSON.parse(json.toString("utf8")) as MoqliDocument) : imported!.document);
        if (document.modelVersion !== MODEL_VERSION) throw new Error("Modellversion passt nicht");
        // in Moqli hinzugekommene Bilder (Datenquellen) liegen neben der Datei
        for (const h of Object.keys(document.assets)) if (!images.has(h) && !isMotionMime(document.assets[h]?.mime)) { const b = await this.store.readAsset(id, h); if (b) images.set(h, b); }
        await this.libraryImages(id, document, images);
        const out = { meta, document, images, children: buildChildIndex(document) };
        if (this.cache.get(id) === p) { this.cacheBytes.set(id, loadedBytes(out, json?.length)); this.evictCache(id); }
        this.settled.set(p!, out);
        return out;
      })();
      const mine = p;
      p.catch(() => { if (this.cache.get(id) === mine) { this.cache.delete(id); this.cacheBytes.delete(id); } });
      this.cache.set(id, p);
      this.evictCache(id);
    } else {
      // LRU: ans Ende verschieben
      this.cache.delete(id);
      this.cache.set(id, p);
    }
    return p;
  }

  /** fertig geladene Dokumente je Ladevorgang (für `peekSettled`) */
  private settled = new WeakMap<Promise<LoadedDocument>, LoadedDocument>();

  /**
   * Gespeicherter Stand aus dem Merkspeicher, ohne zu laden (undefined: nicht geladen bzw. noch im Laden). Für
   * seitenweise Live-Stände: unveränderte Seiten teilen dann die Knoten mit diesem Dokument (docs/19 Phase 4, Strang O2).
   */
  peekSettled(id: string): LoadedDocument | undefined {
    const p = this.cache.get(id);
    return p ? this.settled.get(p) : undefined;
  }

  private cacheBudget() { return this.options.budgetBytes ?? DOC_CACHE_MB_DEFAULT * 1024 * 1024; }

  /**
   * Am längsten unbenutzte Dokumente aus dem Merkspeicher nehmen, bis Anzahl und geschätzter Speicher im Rahmen
   * sind; `keep` (gerade angefragt) bleibt. Wer ein verdrängtes Dokument noch hält, arbeitet damit weiter.
   */
  private evictCache(keep: string) {
    const budget = this.cacheBudget();
    let total = 0;
    for (const b of this.cacheBytes.values()) total += b;
    for (const id of [...this.cache.keys()]) {
      if (this.cache.size <= this.maxCached && total <= budget) break;
      if (id === keep) continue;
      total -= this.cacheBytes.get(id) ?? 0;
      this.cache.delete(id);
      this.cacheBytes.delete(id);
    }
  }

  /** Kennzahlen für die Verwaltung: geschätzter Speicher der geladenen Volldokumente */
  cacheStats(): DocCacheStats {
    const files = [...this.cache.keys()].flatMap((fileId) => { const b = this.cacheBytes.get(fileId); return b === undefined ? [] : [{ fileId, estimatedBytes: b }]; });
    return { docs: this.cache.size, maxDocs: this.maxCached, budgetBytes: this.cacheBudget(), estimatedBytes: files.reduce((a, f) => a + f.estimatedBytes, 0), files };
  }

  /** Eingebundene Bibliotheken einer Datei (setzt der Server, sobald die Bibliotheken bereitstehen) */
  librariesOf?: (fileId: string) => Promise<string[]>;

  /**
   * Bilder aus Bibliotheks-Komponenten (z. B. ein Logo im Designsystem) liegen in der Bibliothek, nicht in der Datei, die sie
   * verwendet. Fehlende Bilder dort holen – sonst zeichnet der Renderer (Bildschirmfotos, Vorschauen) graue Flächen.
   */
  private async libraryImages(id: string, document: MoqliDocument, images: Map<string, Uint8Array>) {
    const missing = Object.keys(document.assets).filter((h) => !images.has(h) && !isMotionMime(document.assets[h]?.mime));
    if (!missing.length || !this.librariesOf) return;
    const libs = (await this.librariesOf(id).catch(() => [] as string[])).filter((l) => l !== id);
    for (const h of missing) for (const lib of libs) {
      const b = await this.archiveImage(lib, h).catch(() => undefined) ?? await this.store.readAsset(lib, h);
      if (b) { images.set(h, b); break; }
    }
  }

  evict(id: string) { this.cache.delete(id); this.cacheBytes.delete(id); this.archiveImages.delete(id); }

  /** Bereits geladenes Dokument, ohne es zu laden oder die LRU-Reihenfolge zu ändern (Seitenpakete, ADR 0006) */
  peek(id: string): Promise<LoadedDocument> | undefined { return this.cache.get(id); }

  private archiveImages = new Map<string, Promise<Map<string, Uint8Array> | undefined>>();
  /**
   * Bild einer Datei, ohne sie vollständig zu laden: ist sie schon geladen, aus dem Speicher, sonst bei Figma-Dateien
   * direkt aus dem .fig-Archiv (Bruchteil einer Sekunde statt eines vollen Imports). Fehlt es dort, lädt der Aufrufer
   * die Datei ganz.
   */
  async archiveImage(id: string, hash: string): Promise<Uint8Array | undefined> {
    const loaded = this.cache.get(id);
    if (loaded) return (await loaded).images.get(hash);
    let p = this.archiveImages.get(id);
    if (!p) {
      p = (async () => {
        const meta = await this.store.get(id);
        return meta && isFig(meta) ? figImages(await this.store.readSource(id)) : undefined;
      })();
      p.catch(() => this.archiveImages.delete(id));
      this.archiveImages.set(id, p);
      while (this.archiveImages.size > this.maxCached) this.archiveImages.delete(this.archiveImages.keys().next().value!);
    }
    return (await p)?.get(hash);
  }

  /**
   * Aktueller Stand für Agenten: mit ungespeicherten Änderungen der Live-Stand, sonst die letzte Version. So sehen
   * lesende Werkzeuge (Struktur, Bild, Code) sofort, was gerade bearbeitet oder per Änderungssatz angewendet wurde.
   */
  async loadCurrent(id: string, live: { dirty(id: string): Promise<boolean>; document(id: string): Promise<{ doc: MoqliDocument; rev: number; key: object; transient?: boolean }> }): Promise<LoadedDocument> {
    const base = await this.load(id);
    if (!(await live.dirty(id))) return base;
    // Live-Stand als Dokument (seitenweise ohne Gesamtsicht und ohne alle Seiten-Docs zu laden, docs/19 Phase 4)
    const snap = await live.document(id);
    // gemerkt je Live-Stand (Änderungszähler) und Basisstand: große Dateien nicht je Anfrage neu lesen und indizieren;
    // seitenweise nur schwach (das Dokument soll nicht dauerhaft im Speicher bleiben)
    const hit = this.currentCache.get(snap.key);
    const kept = hit && hit.rev === snap.rev && hit.base === base ? hit.out ?? hit.ref?.deref() : undefined;
    if (kept) return kept;
    const document = snap.doc;
    const images = new Map(base.images);
    for (const h of Object.keys(document.assets)) if (!images.has(h) && !isMotionMime(document.assets[h]?.mime)) { const b = await this.store.readAsset(id, h); if (b) images.set(h, b); }
    await this.libraryImages(id, document, images);
    const out = { meta: base.meta, document, images, children: buildChildIndex(document) };
    this.currentCache.set(snap.key, snap.transient ? { rev: snap.rev, base, ref: new WeakRef(out) } : { rev: snap.rev, base, out });
    return out;
  }
  private currentCache = new WeakMap<object, { rev: number; base: LoadedDocument; out?: LoadedDocument; ref?: WeakRef<LoadedDocument> }>();

  /**
   * Bilder für ein Teil-Dokument (Seitenpaket, docs/19 Phase 4, Strang S), ohne das gespeicherte Dokument zu laden:
   * dieselben Bytes wie in `load`/`loadCurrent` für die Hashes, die das Paket benutzt (Archiv der .fig, sonst
   * abgelegtes Asset, fehlende aus eingebundenen Bibliotheken).
   */
  async imagesFor(id: string, document: MoqliDocument): Promise<Map<string, Uint8Array>> {
    const hashes = new Set<string>(Object.keys(document.assets));
    const paths = new Set<string>();
    for (const n of Object.values(document.nodes)) collectPathsAndImages(n, paths, hashes);
    for (const st of Object.values(document.styles ?? {})) collectPathsAndImages(st, paths, hashes);
    const loaded = this.peekSettled(id);
    const images = new Map<string, Uint8Array>();
    for (const h of hashes) {
      const b = loaded ? loaded.images.get(h) : await this.archiveImage(id, h);
      if (b) { images.set(h, b); continue; }
      if (isMotionMime(document.assets[h]?.mime) || !document.assets[h]) continue;
      const a = await this.store.readAsset(id, h);
      if (a) images.set(h, a);
    }
    await this.libraryImages(id, document, images);
    return images;
  }

  private versionCache = new Map<string, Promise<LoadedDocument>>();
  /** Frühere (oder aktuelle) Version vollständig laden – für Vergleich und Bilder einer Version */
  loadVersion(id: string, version: number): Promise<LoadedDocument> {
    const key = `${id}@${version}`;
    let p = this.versionCache.get(key);
    if (!p) {
      p = (async () => {
        const meta = await this.store.get(id);
        if (!meta) throw Object.assign(new Error("Datei nicht gefunden"), { statusCode: 404 });
        if (version === meta.version) return this.load(id);
        if (version < 1 || version > meta.version) throw Object.assign(new Error(`Version ${version} gibt es nicht`), { statusCode: 404 });
        const src = await this.store.readVersionSource(id, version, meta.version);
        if (!src) throw Object.assign(new Error(`Version ${version} ist nicht mehr vorhanden`), { statusCode: 404 });
        const native = await this.store.readVersionDocument(id, version, meta.version);
        const imported = !native ? await this.importDocument(src) : undefined;
        const document = migrateDocument(native ? (JSON.parse(gunzipSync(native).toString("utf8")) as MoqliDocument) : imported!.document);
        const images = imported?.images ?? (isFig(meta) ? figImages(src) : new Map<string, Uint8Array>());
        for (const h of Object.keys(document.assets)) if (!images.has(h) && !isMotionMime(document.assets[h]?.mime)) { const b = await this.store.readAsset(id, h); if (b) images.set(h, b); }
        await this.libraryImages(id, document, images);
        return { meta, document, images, children: buildChildIndex(document) };
      })();
      p.catch(() => this.versionCache.delete(key));
      this.versionCache.set(key, p);
      while (this.versionCache.size > 2) this.versionCache.delete(this.versionCache.keys().next().value!);
    }
    return p;
  }
}
