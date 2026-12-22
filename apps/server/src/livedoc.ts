/**
 * Live-Dokumente für gemeinsames Bearbeiten (ADR 0004, Yjs; seitenweise nach ADR 0006/docs/19a).
 *
 * Zwei Formen je Datei:
 *   - **ein Y.Doc je Datei** (bisher, `live_docs.paged` = null): Basisstand `files/<id>/live.yjs.gz`, Updates in
 *     `live_updates` (doc_id „file“), Abgleich über `/api/files/:id/sync`.
 *   - **Kopf + Seiten-Y.Docs** (`paged` = 1, ab 20.000 Ebenen bzw. Schalter je Datei, siehe `wantPaged`): je Doc ein
 *     Basisstand unter `files/<id>/live/` und eigene Updates (doc_id „head“ bzw. „page:<id>“); Seiten werden erst bei
 *     Bedarf geladen und einzeln verdrängt. Abgleich je Doc über `/api/files/:id/sync/:docId`; ältere Clients und
 *     Server-Funktionen, die die ganze Datei als ein Y.Doc brauchen, arbeiten auf der **Gesamtsicht** (Arbeits-Doc mit
 *     `PageDocBridge`, Änderungen werden auf Kopf und Seiten verteilt) – solange sie gebraucht wird.
 * Verteilt wird über die Ereignisstrecke (SSE): `yupdate` (Datei-Y.Doc bzw. Gesamtsicht), `ydoc` (je Doc, nur an
 * Abonnenten), `yclosure` (Hülle einer abonnierten Seite hat sich geändert).
 */
import { gunzipSync, gzip as gzipCb, gzipSync } from "node:zlib";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import {
  applyCrossPageOp, applyNodePatches, collectPathIds, ComponentUsageIndex, deletePage, duplicatePage, encodeUpdate, findCycles, followComponentsAcrossPages,
  forwardMovedChanges, fromYDoc, geometryFromFull, metaMap, migrateDocument, migrateYDoc, MODEL_VERSION, moveComponentToPage, movedMap, moveNodesToPage,
  newPageDoc, nodeRefs, nodesMap, PageDocBridge, pageClosure, pageStatsMap, pathsMap, planPageSplit, purgeMoved, readPageNodes, readYNode, repairCycles,
  repairPageCycles, setDerivedGeometry, toYDoc, updatePageStats, Y,
  type CrossPageOp, type MoqliDocument, type Node, type NodeId, type PartialDocument,
} from "@moqli/model";
import { compactPagesOf, decodeCompactField, decodeUpdate, isCompactDoc, rememberCompactReads } from "@moqli/model";
import { httpError, type Access, type Principal } from "./access.ts";
import type { BlobStore } from "./blobs.ts";
import type { Sql } from "./db.ts";
import type { EventHub } from "./events.ts";
import type { FileStore } from "./storage.ts";
import { runSplit, type RawDoc, type SplitMessage, type SplitSource, type SplitTask } from "./pagesplit.ts";
import {
  dirtyBlobKey, docBlobKey, docBytes, indexStaleBlobKey, FULL_IN, HEAD_DOC, INDEX_SAVE_PAGES, indexBlobKey, LEGACY, liveDir, PAGE_DOCS_MIN_NODES, pageDocId, pageOfDocId, viewSubId,
  type DocEntry, type DocId, type FullView, type PagedLive,
} from "./livepaged.ts";
import { BeforeStore, FORMAT_CHANGED_CODE, formatChanged, isStaleUpdate, stateTag } from "./liveformat.ts";
import { dormantBytes, dormantSync, DormantWorkers, freezeEntry, fullSync, PAGE_IDLE_S_DEFAULT, type DormantDoc } from "./livedormant.ts";
import { abbildConfig, PageSnapshots, yieldLoop } from "./livesnapshot.ts";
import { claimCrossOp, forgetRestoreOps, rememberCrossOp, type StoredCrossOp } from "./livecrossops.ts";
import type { ClaimedOp } from "./serverops.ts";
import { decodeIndex, encodeIndex, indexSeq } from "./liveindex.ts";
import { markLiveCommit, type LiveParts } from "./savecompute.ts";
import { assembleLean, filteredLean, headNodeIds, isStoredClean, leanClosure, liveNodes, livePageCounts, liveParts, livePackage, mapPage, mapPageDeferred, readPage, storedPages, type LivePackageRequest, type PageContent, type PagedAccess, type SavedDocument } from "./livepages.ts";

interface Live {
  kind: "file";
  ydoc: Y.Doc; baseVersion: number; pending: number; lastUse: number; changed: boolean;
  /**
   * Voller Stand für Clients ohne eigenen Stand (Bearbeiten beginnen): einmal kodiert und gepackt, bis zur nächsten
   * Änderung für alle wiederverwendet. Bei großen Dateien kostet das Kodieren sonst je Verbindung Hunderte
   * Millisekunden, in denen der Server für alle anderen steht.
   */
  full?: { update: Uint8Array; gz: Uint8Array; stateVector: Uint8Array };
  /** Zähler der Änderungen am Y.Doc (für Merkspeicher abgeleiteter Dokumente, siehe livedocument.ts) */
  rev: number;
  /** Länge des kodierten Stands (Bytes) beim Laden bzw. letzten Verdichten plus seither angewendete Updates */
  encoded: number;
  /** Knoten, deren Eltern sich seit der letzten Zyklusprüfung geändert haben (oder die neu sind) */
  moved: Set<string>;
  /** Zyklusprüfung über alle Knoten steht noch aus (nach dem Laden einmal, danach nur über `moved`) */
  fullCycleCheck: boolean;
}
type AnyLive = Live | PagedLive;

/**
 * Heap eines Y.Doc je Byte seines kodierten Stands (gemessen an 50.000 Knoten: ≈ 17); Schätzung für das
 * Speicherbudget der Live-Dokumente.
 */
export const YDOC_HEAP_PER_BYTE = 16;
/**
 * Heap eines Seiten-Docs je Byte kodierten Stands (Strang G, gemessen am Testkörper 100k): Bibliotheksseite 70k Knoten
 * 99,8 MB kodiert → ≈ 940 MB (≈ 9,4), kompakt 97,9 MB → ≈ 475 MB (≈ 4,9); kleinere Seiten etwas weniger.
 */
export const PAGE_HEAP_PER_BYTE = 9.5;
export const PAGE_HEAP_PER_BYTE_COMPACT = 5;
/** Große Stände (gepackt ab dieser Größe) im Worker vorbereiten und in Abschnitten aufbauen (Strang G) */
const OFFLOAD_MIN_GZ = 128 * 1024;
/** Abschnittsgröße beim Aufbauen großer Seiten-Docs (≈ 5–20 ms je Abschnitt; 1 MB gab kompakt bis 109 ms) */
const LOAD_CHUNK_BYTES = 512 * 1024;
/** Voller Abgleich geladener Seiten ab dieser Größe aus Basisstand + Updates (Worker) statt aus dem Y.Doc */
const OFFLOAD_MIN_RAW = 1 << 20;

/** Standardbudget der Live-Dokumente (MB, geschätzter Heap), einstellbar mit MOQLI_LIVE_CACHE_MB */
export const LIVE_CACHE_MB_DEFAULT = 2048;

const gzipAsync = promisify(gzipCb);

/** Geschätzter Speicher eines Live-Dokuments: Y.Doc(s) plus gemerkte Vollstände */
function liveBytes(l: AnyLive): number {
  if (l.kind === "paged") {
    let n = docBytes(l.head, YDOC_HEAP_PER_BYTE);
    for (const e of l.pages.values()) n += docBytes(e, YDOC_HEAP_PER_BYTE);
    if (l.dormant) for (const d of l.dormant.values()) n += dormantBytes(d);
    if (l.full) n += docBytes(l.full, YDOC_HEAP_PER_BYTE);
    return n;
  }
  return docBytes(l, YDOC_HEAP_PER_BYTE);
}

/** Kennzahlen zum Speicher der Live-Dokumente (Verwaltung, Messung) */
export interface LiveCacheStats {
  docs: number; maxDocs: number; budgetBytes: number; estimatedBytes: number;
  files: { fileId: string; estimatedBytes: number; connections: number; busy: boolean; idleSeconds: number; paged?: { pages: number; full: boolean; dormant: number } }[];
}

/** Ab dieser Größe wird ein Update für den Versand gepackt (wie in der Route) */
export const SYNC_GZIP_MIN = 4096;

/** Ab so vielen Updates wird der Basisstand neu geschrieben (je Doc) */
const COMPACT_AFTER = 500;
/** Speichern des Index nach vielen geänderten Seiten so lange sammeln (Review-Befund 9) */
const INDEX_SAVE_DELAY_MS = 5_000;
/** Gesamtsicht ohne Nutzung so lange behalten (danach bei Speicherdruck bzw. spätestens nach FULL_MAX_IDLE_MS verwerfen) */
const FULL_IDLE_MS = 30_000;
const FULL_MAX_IDLE_MS = 10 * 60_000;
/** Unter Speicherdruck: abonnierte Seiten ohne ausstehende Updates ruhen lassen, wenn so lange unbenutzt */
const SHRINK_SLEEP_MS = 30_000;
/** Umkehrungen seitenübergreifender Vorgänge, die für Rückgängig gemerkt werden */
const MAX_OPS = 100;
/** Herkunft seitenübergreifender Server-Operationen */
const CROSS = "crosspage";
/** Höchstzahl geänderter Knoten je Knoten-Update an Zuschauer; darüber holt der Client die Ansicht neu (Strang AH) */
export const VIEW_PATCH_MAX = 2000;
/**
 * Nummern der Knoten-Updates an Zuschauer (Strang AH): steigen über den ganzen Prozess und über Neustarts hinweg (Start
 * bei der Uhrzeit in µs), damit ein Client nach einem Neustart keine Nummer für „schon gesehen“ hält.
 */
let viewSeqCounter = Date.now() * 1000;
const nextViewSeq = () => ++viewSeqCounter;

/** Seitenübergreifender Vorgang (REST `POST /api/files/:id/live/ops`) */
export type CrossPageRequest =
  | { op: "move"; from: NodeId; to: NodeId; items: { id: NodeId; parentId?: NodeId | undefined; position?: string | undefined }[] }
  | { op: "move-component"; from: NodeId; to: NodeId; componentId: NodeId; parentId?: NodeId | undefined; position?: string | undefined }
  | { op: "duplicate-page"; pageId: NodeId; name?: string | undefined }
  | { op: "delete-page"; pageId: NodeId }
  | { op: "undo"; opId: string };

export interface CrossPageResult {
  opId: string;
  /** Beschriftung des Rückgängig-Eintrags, z. B. „Verschieben auf Seite Muster“ */
  label: string;
  /** beteiligte Seiten */
  pages: NodeId[];
  /** neue Seite (Duplizieren, Wiederherstellen) */
  pageId?: NodeId;
  /** verschobene Knoten */
  moved?: NodeId[];
}

export interface LiveInfo {
  paged: 0 | 1;
  /** Seiten-Docs im kompakten Knotenformat (Schalter MOQLI_COMPACT_PAGES, Strang R); fehlt = bisheriges Format */
  compactPages?: 1;
  /** Server verteilt Knoten-Updates an Zuschauer angesehener Seiten (Abo `view:`, Ereignis `yview`, Strang AH) */
  viewPatches?: 1;
  baseVersion: number;
  changed: boolean;
  pages: { id: NodeId; name: string; internal: boolean; nodes: number }[];
}

/** MOQLI_PAGE_IDLE_S aus der Umgebung (wenn die Option fehlt): Ruhezeit der Seiten-Docs, 0 = nie ruhen */
const PAGE_IDLE_MS_ENV = (() => {
  const v = process.env["MOQLI_PAGE_IDLE_S"];
  const n = v === undefined || v === "" ? PAGE_IDLE_S_DEFAULT : Number(v);
  return Number.isFinite(n) && n >= 0 ? n * 1000 : PAGE_IDLE_S_DEFAULT * 1000;
})();

/**
 * MOQLI_COMPACT_PAGES aus der Umgebung (wenn die Option fehlt): Standard **an** seit Strang Z (ADR 0007 angenommen);
 * `0` schaltet ab – bestehende kompakte Live-Stände werden dann beim Laden zurückgewandelt.
 */
const COMPACT_PAGES_ENV = (() => {
  const v = process.env["MOQLI_COMPACT_PAGES"];
  return v === undefined || v === "" ? true : /^(1|true|yes|ja|on|an)$/i.test(v);
})();

/**
 * Merkspeicher gelesener Knoten kompakter Seiten (Strang Z, `rememberCompactReads`): nur mit MOQLI_READ_MEMO=1.
 * Gemessen (docs/19 „Stand Strang Z“): die Abläufe lesen eine große Seite je Vorgang meist nur einmal; der Merkspeicher
 * kostete bei der Bibliotheksseite 100k +54 bis +290 MB ohne messbaren Zeitgewinn – deshalb standardmäßig aus.
 */
const READ_MEMO = process.env["MOQLI_READ_MEMO"] === "1";

/** Formate, die ein Browser-Client versteht (Kopfzeile `x-moqli-formats`); fehlt = Aufruf im Server (alles erlaubt) */
export interface ClientFormats { compact: boolean }

/**
 * Ältere Clients kennen das kompakte Knotenformat nicht und würden Knoten falsch lesen: Seiten-Docs in diesem Format
 * bekommen sie nicht (409 → der Editor lädt neu und holt sich dabei den aktuellen Stand der Oberfläche).
 */
function requireFormat(yd: Y.Doc, formats: ClientFormats | undefined) {
  if (formats && !formats.compact && isCompactDoc(yd)) throw formatChanged();
}

/** Knotenänderungen samt alter Feldwerte während `fn` (für das Nachziehen: Stand der Komponente vor der Änderung) */
function captureChanges(yd: Y.Doc, fn: () => void): { changes: Map<NodeId, Set<string> | null>; old: Map<NodeId, Map<string, unknown>> } {
  const changes = new Map<NodeId, Set<string> | null>();
  const old = new Map<NodeId, Map<string, unknown>>();
  const nodes = nodesMap(yd);
  const obs = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    for (const e of events) {
      if (e.target === nodes) { for (const k of (e as Y.YMapEvent<unknown>).keysChanged) changes.set(k, null); continue; }
      const id = e.path[0];
      if (typeof id !== "string" || !(e instanceof Y.YMapEvent)) continue;
      const o = old.get(id) ?? new Map<string, unknown>();
      for (const [k, ch] of e.changes.keys) if (!o.has(k)) o.set(k, ch.action === "add" ? undefined : ch.oldValue);
      old.set(id, o);
      if (changes.get(id) === null) continue;
      const s = (changes.get(id) as Set<string> | undefined) ?? new Set<string>();
      for (const k of e.keysChanged) s.add(k);
      changes.set(id, s);
    }
  };
  nodes.observeDeep(obs);
  try { fn(); } finally { nodes.unobserveDeep(obs); }
  return { changes, old };
}

/** Felder, die Instanzen nicht zeigen: deren Änderung an einer Komponente zieht keine Instanzen nach (Strang AC) */
const UNSEEN_IN_INSTANCES = new Set<string>(["name", "locked", "docs", "deprecated", "pluginData", "prototype"]);
/**
 * Felder, deren Änderung nur Verweise auf Variablen bzw. Stile austauscht: gleiche Werte → keine sichtbare Änderung,
 * Instanzen werden nicht neu gelegt (bind_library_variables, Merge eines solchen Branches). `bindings` allein ändert
 * nichts Sichtbares – ein anderer Wert stünde zusätzlich im Feld selbst.
 */
const REF_FIELDS = new Set<string>(["bindings", "fills", "stroke", "effects", "text", "fillStyleId", "strokeStyleId", "effectStyleId", "textStyleId", "variableModes"]);
const REF_KEYS = new Set<string>(["variable", "variableId", "boundVariables", "bindings", "styleId"]);
function withoutRefs(v: unknown): string {
  return JSON.stringify(v ?? null, (k, x) => (REF_KEYS.has(k) ? undefined : x));
}
/** Modes je Ebene: neue Einträge (z. B. für die angebundene Bibliotheks-Collection) ändern nichts, solange keine bisherige Festlegung wegfällt oder wechselt */
function sameModes(before: unknown, after: unknown): boolean {
  const b = (before ?? {}) as Record<string, unknown>, a = (after ?? {}) as Record<string, unknown>;
  return Object.entries(b).every(([k, v]) => a[k] === v);
}
/** Markierung der Komponenten mit sichtbaren Änderungen an der Liste aus `changedComponents` */
const SEEN = Symbol("seen");
/** Zähler für Tests und Messungen: Nachziehen über Seiten gelaufen bzw. entfallen (nur unsichtbare Felder) */
export const followStats = { runs: 0, skipped: 0 };

/**
 * Vorladen großer Seiten beim Anhängen zum Bearbeiten (`preloadForEdit`): ab `minBytes` ungepackter Stand
 * (Standard 1 MB ≈ einige Tausend Knoten), Schalter `MOQLI_ATTACH_PRELOAD=0`; `loaded` zählt für Tests und Messungen.
 */
export const attachPreload = { on: !/^(0|false|no|nein|off|aus)$/i.test(process.env["MOQLI_ATTACH_PRELOAD"] ?? ""), minBytes: 1 << 20, loaded: 0 };
/**
 * Große Dateien nach dem Hochladen bzw. einer neuen Version im Hintergrund vorbereiten (Strang AE): Live-Stand öffnen und
 * dabei in Seiten-Docs aufteilen, damit das erste „Bearbeiten“ nicht darauf wartet (100k ≈ 7–10 s). Eine Datei nach der
 * anderen über alle Dateien; hängt danach niemand an der Datei, verlässt der Live-Stand gleich wieder den Speicher.
 * Schalter `MOQLI_LIVE_PREPARE=0`; in Vitest standardmäßig aus (Tests prüfen Laden und Aufteilen selbst).
 */
export const livePrepare = {
  on: process.env["MOQLI_LIVE_PREPARE"] !== undefined ? !/^(0|false|no|nein|off|aus)$/i.test(process.env["MOQLI_LIVE_PREPARE"]) : !process.env["VITEST"],
  delayMs: 2000, done: 0,
  /**
   * Strang AF: Formatwechsel im Hintergrund – Stände im falschen Knotenformat bzw. älterer Modellversion (`converted`
   * zählt sie). Nach dem Serverstart prüft `prepareAfterStart` nach `startDelayMs` alle seitenweisen Stände, je Datei
   * nur den Kopf (`checkPauseMs` Pause dazwischen), und stellt um, was nicht passt – eine Datei nach der anderen.
   */
  converted: 0, startDelayMs: 60_000, checkPauseMs: 200,
};

export class LiveDocs {
  /** Reihenfolge = zuletzt benutzt zuletzt (LRU); verdrängt wird von vorn */
  private docs = new Map<string, Promise<AnyLive>>();
  /** fertig geladene Live-Dokumente (für Größe und Verdrängung) */
  private loaded = new Map<string, AnyLive>();
  private chains = new Map<string, Promise<unknown>>();
  /** laufende oder wartende Vorgänge je Datei (solange > 0 wird nicht verdrängt) */
  private busy = new Map<string, number>();
  /** Nachziehen über Seiten: Warteschlange je Datei (außerhalb der Anfrage) */
  private follows = new Map<string, Promise<void>>();
  /** Hüllen je Datei und Seite, gemerkt bis zur nächsten Änderung der Datei (nur für dasselbe geladene Live-Dokument) */
  // `live` nur schwach: ein verdrängter Live-Stand (samt Seiten-Docs) darf nicht über die Hülle im Speicher bleiben (Strang Z:
  // nach `unload` blieben bei 100k ≈ 0,5 GB)
  private closures = new Map<string, { live: WeakRef<PagedLive>; rev: number; pkg: { nodes: Node[]; paths: Record<string, string> } }>();
  /** Hülle der Startseite, die das Aufteilen gerade noch rechnet (`closure` wartet darauf statt selbst zu rechnen) */
  private pendingClosures = new Map<string, { pageId: NodeId; done: Promise<void> }>();

  /** Schalter kompakte Seiten-Docs: Option, sonst Umgebung (Standard an; MOQLI_COMPACT_PAGES=0 = bisheriges Format, so laufen Tests auch darin) */
  private get compactPages(): boolean { return this.d.compactPages ?? COMPACT_PAGES_ENV; }
  /** Format für das nächste Laden einzelner Dateien (Verwaltung: `convertFormat`) */
  private formatOnce = new Map<string, boolean>();
  private compactFor(fileId: string): boolean { return this.formatOnce.get(fileId) ?? this.compactPages; }

  /** Vorstände nach einem Formatwechsel (liveformat.ts): veraltete Updates offener Tabs übersetzen statt verlieren */
  private beforeInst: BeforeStore | undefined;
  private get before(): BeforeStore {
    return (this.beforeInst ??= new BeforeStore({
      blobs: this.d.blobs,
      // geschätzter Heap wie bei Seiten-Docs (kodierte Länge × Heap je Byte), damit Vorstände ins Speicherbudget zählen
      build: async (fileId, docId, base, updates) => {
        const r = await this.readDoc(fileId, docId, base, updates);
        return r ? { ydoc: r.ydoc, bytes: r.encoded * (isCompactDoc(r.ydoc) ? PAGE_HEAP_PER_BYTE_COMPACT : PAGE_HEAP_PER_BYTE) } : { ydoc: new Y.Doc(), bytes: 0 };
      },
      log: (m, e) => this.d.log?.(m, e),
    }));
  }

  constructor(private readonly d: {
    sql: Sql; blobs: BlobStore; files: FileStore; access: Access; hub: EventHub;
    /** höchstens so viele Live-Dokumente im Speicher (Standard 8) */
    maxCached?: number;
    /** Speicherbudget aller Live-Dokumente in Bytes (geschätzt; Standard LIVE_CACHE_MB_DEFAULT) */
    budgetBytes?: number;
    /** vollständiges Dokument der Datei (mit Figma-Rohdaten) – für Geometrie, die Live-Stände nicht ableiten können */
    fullDocument?: (fileId: string) => Promise<MoqliDocument>;
    /** Seiten-Y.Docs: „auto“ (ab 20.000 Ebenen bzw. Schalter je Datei), „on“, „off“ (MOQLI_PAGE_DOCS) */
    pageDocs?: "auto" | "on" | "off";
    /**
     * Seiten-Docs im kompakten Knotenformat anlegen (compactnodes.ts, ADR 0007 – angenommen; Standard an,
     * MOQLI_COMPACT_PAGES=0 aus). Bestehende seitenweise Live-Stände im anderen Format werden beim Laden neu aufgeteilt
     * (hin und zurück); veraltete Updates offener Tabs übersetzt der Vorstand (`BeforeStore`, liveformat.ts, Strang Z).
     */
    compactPages?: boolean;
    /**
     * Ruhezeit der Seiten-Docs in ms (Strang G, livedormant.ts): ohne Zugriff so lange → verdichten und nur noch
     * kodiert halten. 0 = nie. Standard MOQLI_PAGE_IDLE_S bzw. 60 s.
     */
    pageIdleMs?: number;
    /**
     * Große Stände außerhalb des Hauptthreads vorbereiten (Strang G): Worker (Standard wie `splitWorker`), ab welcher
     * gepackten Größe (`minGz`) bzw. ungepackten Größe für den vollen Abgleich (`minRaw`), Abschnittsgröße beim Aufbauen.
     */
    offload?: { worker?: boolean; minGz?: number; minRaw?: number; chunkBytes?: number };
    /** Fehler im Hintergrund (Nachziehen) melden */
    log?: (msg: string, err?: unknown) => void;
    /**
     * Aufteilen in Seiten-Docs in einem Worker-Thread (Server); sonst im Hauptthread mit Abgabe an die Ereignisschleife
     * zwischen den Seiten (Tests). Siehe pagesplit.ts.
     */
    splitWorker?: boolean;
    /** Heap-Grenze des Aufteil-Workers in MB */
    splitMemoryMb?: number;
    /**
     * gespeicherter Stand (DocumentService): schon geladen bzw. mit `load` laden – unveränderte Seiten teilen dessen
     * Knoten statt die Seiten-Blobs zu parsen (docs/19 Phase 4, Strang O2)
     */
    savedDocument?: (fileId: string, load: boolean) => Promise<SavedDocument | undefined>;
    /**
     * „Version speichern“ übergibt seitenweise Live-Stände in Teilen (`liveParts`), zusammengesetzt und gerechnet wird
     * im Speicher-Worker (savecompute.ts, Strang AF). Standard MOQLI_SAVE_WORKER (an; `0` = bisher: `assembleLean`).
     */
    saveParts?: boolean;
  }) {}

  /**
   * Modellversion 4 → 5: Live- und Browser-Dokumente haben kein Vektornetz; Geometrie für Vektoren ohne Zeichnung
   * aus dem vollständigen Dokument übernehmen. Fehler hier verhindern das Laden nicht.
   */
  private async fillGeometry(fileId: string, ydoc: Y.Doc): Promise<boolean> {
    if (!this.d.fullDocument) return false;
    try {
      const patch = geometryFromFull(await this.d.fullDocument(fileId), fromYDoc(ydoc));
      if (!patch) return false;
      setDerivedGeometry(ydoc, patch, "migration");
      return true;
    } catch { return false; }
  }

  private key(fileId: string) { return `files/${fileId}/live.yjs.gz`; }

  /** Nacheinander je Datei (Laden, Anwenden, Verdichten dürfen sich nicht überholen) */
  private serial<T>(fileId: string, fn: () => Promise<T>): Promise<T> {
    this.busy.set(fileId, (this.busy.get(fileId) ?? 0) + 1);
    const prev = this.chains.get(fileId) ?? Promise.resolve();
    const next = prev.then(fn, fn).finally(() => {
      const n = (this.busy.get(fileId) ?? 1) - 1;
      if (n > 0) this.busy.set(fileId, n);
      else { this.busy.delete(fileId); this.chains.delete(fileId); this.evict(); }
    });
    this.chains.set(fileId, next.catch(() => {}));
    return next;
  }

  private async open(fileId: string): Promise<AnyLive> {
    let p = this.docs.get(fileId);
    if (!p) {
      const loading = this.load(fileId).then((live) => {
        if (this.docs.get(fileId) === loading) this.loaded.set(fileId, live);
        return live;
      });
      p = loading;
      this.docs.set(fileId, p);
      p.catch(() => { if (this.docs.get(fileId) === loading) this.docs.delete(fileId); });
    } else {
      // LRU: zuletzt benutzt ans Ende
      this.docs.delete(fileId);
      this.docs.set(fileId, p);
    }
    const live = await p;
    live.lastUse = Date.now();
    this.evict();
    return live;
  }

  private async openFile(fileId: string): Promise<Live | PagedLive> { return this.open(fileId); }

  private async openPaged(fileId: string): Promise<PagedLive> {
    const live = await this.open(fileId);
    if (live.kind !== "paged") throw httpError(409, "Die Datei wird nicht seitenweise bearbeitet – bitte neu laden");
    return live;
  }

  /** v1-Beobachter: Vollstand ungültig, Änderungszähler, geänderte Eltern (Zyklusprüfung) */
  private watchV1(live: Live) {
    live.ydoc.on("afterTransaction", () => { live.full = undefined; live.rev++; });
    live.ydoc.getMap<Y.Map<unknown>>("nodes").observeDeep((events) => {
      for (const e of events) {
        const keys = (e as Y.YMapEvent<unknown>).keysChanged;
        if (e.path.length === 0) for (const k of keys) live.moved.add(k);
        else if (keys.has("parentId")) { const id = e.path[0]; if (typeof id === "string") live.moved.add(id); }
      }
    });
    return live;
  }

  private limits() {
    return { budget: this.d.budgetBytes ?? LIVE_CACHE_MB_DEFAULT * 1024 * 1024, max: this.d.maxCached ?? 8 };
  }

  /**
   * Datei festgehalten: laufende Vorgänge (`serial`) oder „Version speichern“ (`commit`, auch während des Speicherns
   * außerhalb der Warteschlange). Solange darf weder der Live-Stand noch eine seiner Seiten den Speicher verlassen
   * bzw. ruhen – der Abschluss des Speicherns schreibt die neuen Basisstände der geladenen Seiten (Review-Korrekturen
   * Server-Speichern, Befund 1).
   */
  private held(fileId: string): boolean {
    return !!this.busy.get(fileId) || this.commits.has(fileId);
  }

  /** Darf das Live-Dokument aus dem Speicher? Nicht bei offenen Verbindungen oder laufenden Vorgängen. */
  private evictable(fileId: string) {
    return !this.held(fileId) && this.d.hub.connections(fileId) === 0;
  }

  /** Abonnenten eines Docs (Seiten-Y.Docs); nicht mehr verbundene Clients werden dabei vergessen */
  private subscribers(live: PagedLive, docId: DocId): string[] {
    const connected = new Set(this.d.hub.clientIds(live.fileId));
    const out: string[] = [];
    for (const [c, docs] of live.subs) {
      if (!connected.has(c)) { live.subs.delete(c); continue; }
      if (docId === HEAD_DOC || docs.has(docId)) out.push(c);
    }
    return out;
  }

  /** Zuschauer einer Seite (Abo `view:`, Strang AH): bekommen Knoten-Updates statt Seiten-Doc-Updates */
  private viewers(live: PagedLive, pageId: NodeId): string[] { return this.subscribers(live, viewSubId(pageId)); }

  /** Empfänger von `yclosure` einer Seite: mit Seiten-Doc und als Ansicht */
  private closureSubscribers(live: PagedLive, pageId: NodeId): string[] {
    return [...new Set([...this.subscribers(live, pageDocId(pageId)), ...this.viewers(live, pageId)])];
  }

  /**
   * Knoten-Updates an die Zuschauer einer Seite (Strang AH): geänderte Knoten als einfache Objekte (wie `/live/view`),
   * entfernte bzw. auf andere Seiten verschobene als Kennungen, dazu neue Pfade. Fortlaufende Nummer je Seite (`seq`,
   * mit Vorgänger `prev`): Der Client erkennt so verpasste bzw. schon in seiner Ansicht enthaltene Updates. Ohne Angabe
   * der geänderten Knoten bzw. bei sehr vielen holt der Client die Ansicht neu (`reload`).
   */
  private emitViewPatch(live: PagedLive, e: DocEntry, ids: Set<NodeId> | undefined) {
    const pid = pageOfDocId(e.docId);
    if (!pid) return;
    // Nummer auch ohne Zuschauer weiterzählen (Review 28.11.): Wer die Ansicht vor seinem Abo holte, erkennt sonst eine
    // Änderung dazwischen nicht als Lücke
    const seqs = (live.viewSeq ??= new Map());
    const prev = seqs.get(pid) ?? 0;
    const seq = nextViewSeq();
    seqs.set(pid, seq);
    const to = this.viewers(live, pid);
    if (!to.length) return;
    if (!ids || ids.size > VIEW_PATCH_MAX || live.deleted.has(pid)) {
      this.d.hub.emitTo(live.fileId, to, "yview", { pageId: pid, seq, prev, reload: true });
      return;
    }
    const nodes = nodesMap(e.ydoc), moved = movedMap(e.ydoc), pm = pathsMap(e.ydoc);
    const upsert: Node[] = [], remove: NodeId[] = [];
    const used = new Set<string>();
    for (const id of ids) {
      if (id === pid) continue;
      const m = nodes.get(id);
      if (!m || moved.has(id)) { remove.push(id); continue; }
      const n = readYNode(m);
      upsert.push(n);
      collectPathIds(n, used);
    }
    const paths: Record<string, string> = {};
    for (const k of used) { const v = pm.get(k); if (v !== undefined) paths[k] = v; }
    this.d.hub.emitTo(live.fileId, to, "yview", { pageId: pid, seq, prev, upsert, remove, ...(Object.keys(paths).length ? { paths } : {}) });
  }

  private dropFull(live: PagedLive) {
    const f = live.full;
    if (!f) return;
    live.full = undefined;
    f.off();
    f.bridge.destroy();
    f.work.destroy();
  }

  /** Teile einer seitenweisen Datei verdrängen: Gesamtsicht, dann nicht abonnierte Seiten (LRU) */
  private shrink(fileId: string, live: PagedLive, need: number): number {
    if (this.held(fileId)) return 0;
    let freed = 0;
    const now = Date.now();
    if (live.full && now - live.full.lastUse > FULL_IDLE_MS) { freed += docBytes(live.full, YDOC_HEAP_PER_BYTE); this.dropFull(live); }
    if (freed >= need || live.full) return freed;
    const subscribed = new Set<DocId>();
    this.subscribers(live, HEAD_DOC);
    for (const s of live.subs.values()) for (const d of s) subscribed.add(d);
    const pages = [...live.pages.values()].filter((e) => !subscribed.has(e.docId)).sort((a, b) => a.lastUse - b.lastUse);
    for (const e of pages) {
      if (freed >= need) break;
      freed += docBytes(e, YDOC_HEAP_PER_BYTE);
      const pid = pageOfDocId(e.docId)!;
      live.pages.delete(pid);
      e.ydoc.destroy();
      this.snapshotLater(live, pid, e.encoded);
    }
    // ruhende Seiten: gemerkte Basisstände und Löschmengen freigeben (bei Bedarf wieder aus der Ablage bzw. neu berechnet)
    for (const d of live.dormant?.values() ?? []) {
      if (freed >= need) break;
      if (d.gz && !d.unsaved) { freed += d.gz.length; d.gz = undefined; }
      if (d.tail && d.tail.length > 4096) { freed += d.tail.length; d.tail = undefined; }
    }
    // abonnierte, länger unbenutzte Seiten ohne ausstehende Updates ruhen lassen (sonst verdichtet sie `sleepIdle`)
    const idle = [...live.pages.values()].filter((e) => e.pending === 0 && now - e.lastUse > SHRINK_SLEEP_MS && this.canSleep(live, e)).sort((a, b) => a.lastUse - b.lastUse);
    for (const e of idle) {
      if (freed >= need) break;
      freed += docBytes(e, YDOC_HEAP_PER_BYTE);
      this.putToSleep(live, e);
      this.snapshotLater(live, pageOfDocId(e.docId)!, e.encoded);
    }
    return freed;
  }

  /**
   * Am längsten unbenutzte Live-Dokumente verdrängen, bis Anzahl und geschätzter Speicher wieder im Rahmen sind.
   * Dokumente mit offenen Verbindungen oder laufenden Vorgängen bleiben (notfalls über dem Budget); bei seitenweisen
   * Dateien werden dann wenigstens Gesamtsicht und nicht abonnierte Seiten verdrängt. Verdrängte werden beim nächsten
   * Zugriff aus Basisstand und Updates neu geladen – es geht nichts verloren.
   */
  private evict() {
    const { budget, max } = this.limits();
    const now = Date.now();
    let total = 0;
    for (const id of this.docs.keys()) {
      const l = this.loaded.get(id);
      if (l?.kind === "paged" && l.full && now - l.full.lastUse > FULL_MAX_IDLE_MS && !this.held(id)) this.dropFull(l);
      if (l) total += liveBytes(l);
    }
    // Vorstände nach einem Formatwechsel (nur gemerkt, 100k ≈ 0,9 GB je Seite): zählen mit und gehen unter Druck zuerst
    // (Review-Befund 3)
    if (this.beforeInst) {
      total += this.beforeInst.bytes();
      if (total > budget) total -= this.beforeInst.release(now);
    }
    const ids = [...this.docs.keys()];
    // das zuletzt benutzte bleibt immer (auch wenn es allein das Budget sprengt), sonst würde es je Zugriff neu geladen
    for (const id of ids.slice(0, -1)) {
      if (this.docs.size <= max && total <= budget) break;
      const l = this.loaded.get(id);
      if (!l) continue;
      if (!this.evictable(id)) {
        if (l.kind === "paged" && total > budget) total -= this.shrink(id, l, total - budget);
        continue;
      }
      total -= liveBytes(l);
      if (l.kind === "paged") { this.dropFull(l); this.snapshotPages(l); }
      this.docs.delete(id);
      this.loaded.delete(id);
    }
    // auch beim zuletzt benutzten: Seiten ohne Abonnenten dürfen gehen
    const last = ids.at(-1);
    const ll = last ? this.loaded.get(last) : undefined;
    if (total > budget && ll?.kind === "paged") this.shrink(last!, ll, total - budget);
  }

  /** Kennzahlen für die Verwaltung: geschätzter Speicher je Live-Dokument, Budget, Verbindungen */
  stats(): LiveCacheStats {
    const { budget, max } = this.limits();
    const now = Date.now();
    const files = [...this.docs.keys()].flatMap((fileId) => {
      const l = this.loaded.get(fileId);
      return l ? [{
        fileId, estimatedBytes: liveBytes(l), connections: this.d.hub.connections(fileId), busy: this.held(fileId), idleSeconds: Math.round((now - l.lastUse) / 1000),
        ...(l.kind === "paged" ? { paged: { pages: l.pages.size, full: !!l.full, dormant: l.dormant?.size ?? 0 } } : {}),
      }] : [];
    });
    return { docs: this.docs.size, maxDocs: max, budgetBytes: budget, estimatedBytes: files.reduce((a, f) => a + f.estimatedBytes, 0), files };
  }

  // ---------- Laden und Format ----------

  /** Seiten-Y.Docs für diese Datei? Umgebungsvariable vor Schalter je Datei vor Knotengrenze */
  private async wantPaged(fileId: string, meta: { stats?: { nodes?: number } }): Promise<boolean> {
    const mode = this.d.pageDocs ?? "auto";
    if (mode === "off") return false;
    const r = await this.d.sql.one<{ page_docs: boolean | null }>("select page_docs from files where id = $1", [fileId]);
    if (r?.page_docs === false) return false;
    if (r?.page_docs === true || mode === "on") return true;
    return (meta.stats?.nodes ?? 0) >= PAGE_DOCS_MIN_NODES;
  }

  private async load(fileId: string): Promise<AnyLive> {
    const meta = await this.d.files.get(fileId);
    if (!meta) throw httpError(404, "Datei nicht gefunden");
    const row = await this.d.sql.one<{ base_version: number; changed: boolean; paged: number | null }>("select base_version, changed, paged from live_docs where file_id = $1", [fileId]);
    const want = await this.wantPaged(fileId, meta);
    const current = !!row && row.base_version === meta.version;
    if (current && row!.paged) {
      const live = await this.loadPaged(fileId, row!);
      return want ? live : this.pagedToV1(live);
    }
    if (!want) return this.loadV1(fileId, meta.version, row);
    if (current) return this.v1ToPaged(fileId, meta.version, row!);
    return this.newPaged(fileId, meta.version);
  }

  private async loadV1(fileId: string, version: number, row: { base_version: number; changed: boolean } | undefined): Promise<Live> {
    const blob = row ? await this.blobs.get(this.key(fileId)) : undefined;
    let ydoc: Y.Doc;
    let baseVersion: number;
    let changed = false;
    let encoded: number;
    if (row && blob && row.base_version === version) {
      ydoc = new Y.Doc();
      const base = gunzipSync(blob);
      encoded = base.length;
      Y.applyUpdate(ydoc, base, "load");
      baseVersion = row.base_version;
      changed = row.changed;
    } else {
      // Neu (oder neue Version hochgeladen): vom aktuellen Browser-Dokument ausgehen
      const gz = await this.d.files.readClientDocument(fileId);
      if (!gz) throw httpError(500, "Dokument fehlt im Speicher");
      const stored = JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument;
      ydoc = toYDoc(migrateDocument(stored));
      if ((stored.modelVersion ?? 0) < 5) await this.fillGeometry(fileId, ydoc);
      baseVersion = version;
      await this.d.sql.query("delete from live_updates where file_id = $1", [fileId]);
      encoded = await this.writeBase(fileId, ydoc, baseVersion);
      // seitenweiser Stand einer früheren Version: verwerfen
      if (row) { await this.blobs.removePrefix(liveDir(fileId)); this.before.forget(fileId); }
    }
    const ups = await this.d.sql.query<{ data: Uint8Array }>("select data from live_updates where file_id = $1 and doc_id = 'file' order by seq", [fileId]);
    for (const u of ups) { Y.applyUpdate(ydoc, u.data, "load"); encoded += u.data.length; }
    // Live-Stand aus einer älteren Modellversion: anheben und als neuen Basisstand festhalten
    const was = (ydoc.getMap<unknown>("meta").get("modelVersion") as number | undefined) ?? 0;
    const migrated = migrateYDoc(ydoc);
    if (migrated && was < 5) await this.fillGeometry(fileId, ydoc);
    const common = { kind: "file" as const, ydoc, baseVersion, lastUse: Date.now(), changed: changed || ups.length > 0, rev: 0, moved: new Set<string>(), fullCycleCheck: true };
    if (migrated) {
      encoded = await this.writeBase(fileId, ydoc, baseVersion, changed || ups.length > 0);
      await this.d.sql.query("delete from live_updates where file_id = $1", [fileId]);
      return this.watchV1({ ...common, pending: 0, encoded });
    }
    return this.watchV1({ ...common, pending: ups.length, encoded });
  }

  /** Basisstand schreiben; liefert die Länge des kodierten Stands (für die Speicherschätzung) */
  private async writeBase(fileId: string, ydoc: Y.Doc, baseVersion: number, changed = false): Promise<number> {
    const state = Y.encodeStateAsUpdate(ydoc);
    await this.blobs.put(this.key(fileId), gzipSync(state), "application/gzip");
    await this.d.sql.query(
      `insert into live_docs (file_id, base_version, changed, updated_at, paged) values ($1, $2, $3, now(), null)
       on conflict (file_id) do update set base_version = $2, changed = $3, updated_at = now(), paged = null,
         changed_since = case when $3 then live_docs.changed_since else null end`, [fileId, baseVersion, changed]);
    return state.length;
  }

  // ---------- seitenweise: Laden, Umwandeln ----------

  private newEntry(live: PagedLive | undefined, docId: DocId, ydoc: Y.Doc, encoded: number, pending: number): DocEntry {
    const heapPerByte = isCompactDoc(ydoc) ? PAGE_HEAP_PER_BYTE_COMPACT : PAGE_HEAP_PER_BYTE;
    const e: DocEntry = { docId, ydoc, pending, encoded, heapPerByte, lastUse: Date.now(), moved: new Set(), fullCycleCheck: true };
    // Gelesenes großer kompakter Seiten merken (Strang Z) – nur auf Wunsch, siehe READ_MEMO
    if (docId !== HEAD_DOC && READ_MEMO && isCompactDoc(ydoc)) rememberCompactReads(ydoc);
    if (live) this.watchEntry(live, e);
    return e;
  }

  /** Beobachter je Doc: Vollstand, Zähler, Eltern (Zyklen), Sammeln der Updates eines Vorgangs */
  private watchEntry(live: PagedLive, e: DocEntry) {
    e.ydoc.on("afterTransaction", () => { e.full = undefined; e.stored = undefined; live.rev++; });
    nodesMap(e.ydoc).observeDeep((events) => {
      for (const ev of events) {
        const keys = (ev as Y.YMapEvent<unknown>).keysChanged;
        if (ev.path.length === 0) for (const k of keys) e.moved.add(k);
        else if (keys.has("parentId")) { const id = ev.path[0]; if (typeof id === "string") e.moved.add(id); }
      }
    });
    e.ydoc.on("update", (u: Uint8Array, origin: unknown) => {
      if (origin === "load") return;
      const c = live.collecting;
      if (!c) { this.d.log?.(`Update außerhalb eines Vorgangs (${live.fileId} ${e.docId}) – wird mit dem nächsten gespeichert`); }
      const target = c ?? (live.stray ??= new Map());
      const a = target.get(e) ?? [];
      a.push(u);
      target.set(e, a);
    });
  }

  /** Doc aus Basisstand und Updates laden (undefined, wenn es keins gibt) */
  private async readDoc(fileId: string, docId: DocId, baseGz?: Uint8Array, updates?: Uint8Array[]): Promise<{ ydoc: Y.Doc; encoded: number; pending: number } | undefined> {
    // erst die Updates, dann den Basisstand: Verdichten bzw. Ruhen (`compactDoc`, `mergeDormant`) legt den neuen Basisstand
    // ab und löscht danach die Updates. Umgekehrt gelesen fehlten dazwischen beide (alter Basisstand, keine Updates) –
    // so überlappen sie höchstens (Yjs wendet Doppeltes nicht zweimal an). Lesen ohne Laden (`peek`, Strang T) trifft das öfter.
    // `updates` vorgegeben (Vorstand eines Formatwechsels, Strang Z): Basisstand nur aus `baseGz`, nichts aus Ablage/DB
    const ups = updates ? updates.map((data) => ({ data })) : await this.d.sql.query<{ data: Uint8Array }>("select data from live_updates where file_id = $1 and doc_id = $2 order by seq", [fileId, docId]);
    const blob = updates ? baseGz : baseGz ?? await this.blobs.get(docBlobKey(fileId, docId));
    if (!blob && !ups.length) return undefined;
    const ydoc = new Y.Doc();
    // großer Stand (Bibliotheksseite): im Worker entpacken, mit den Updates verschmelzen und zerlegen; hier nur Abschnitte
    // anwenden, mit Abgabe an die Ereignisschleife dazwischen (Strang G: sonst 0,5–1,8 s Blockade)
    const r = blob && blob.length >= (this.d.offload?.minGz ?? OFFLOAD_MIN_GZ)
      // Worker gescheitert (z. B. Speichergrenze): wie bisher im Hauptthread laden statt die Seite unbenutzbar zu machen
      ? await this.workers.run({ op: "load", gz: blob, updates: ups.map((u) => u.data), slice: this.d.offload?.chunkBytes ?? LOAD_CHUNK_BYTES })
        .catch((err: unknown) => { this.d.log?.(`Seiten-Doc im Worker nicht vorbereitet (${fileId} ${docId}) – lade im Hauptthread`, err); return undefined; })
      : undefined;
    if (r) {
      for (let i = 0; i < r.chunks.length; i++) {
        if (i) await new Promise((res) => setImmediate(res));
        Y.applyUpdate(ydoc, r.chunks[i]!, "load");
      }
      const store = (ydoc as unknown as { store: { pendingStructs: unknown; pendingDs: unknown } }).store;
      if (store.pendingStructs || store.pendingDs) {
        // sollte nicht vorkommen (Abschnitte sind nach Abhängigkeiten geordnet) – dann ungeteilt
        this.d.log?.(`Abschnittsweises Laden unvollständig (${fileId} ${docId}) – lade ungeteilt`);
        ydoc.destroy();
        const again = new Y.Doc();
        Y.applyUpdate(again, Y.mergeUpdates(r.chunks), "load");
        return { ydoc: again, encoded: r.size, pending: ups.length };
      }
      return { ydoc, encoded: r.size, pending: ups.length };
    }
    let encoded = 0;
    if (blob) { const base = gunzipSync(blob); encoded = base.length; Y.applyUpdate(ydoc, base, "load"); }
    for (const u of ups) { Y.applyUpdate(ydoc, u.data, "load"); encoded += u.data.length; }
    return { ydoc, encoded, pending: ups.length };
  }

  private workersInst: DormantWorkers | undefined;
  /** Rechenschritte großer Stände (Worker im Server, Hauptthread in Tests) */
  private get workers(): DormantWorkers {
    return (this.workersInst ??= new DormantWorkers({ worker: this.d.offload?.worker ?? !!this.d.splitWorker, memoryMb: this.d.splitMemoryMb }));
  }

  private blobsInst: BlobStore | undefined;
  /**
   * Ablage der Live-Stände: wie `d.blobs`, meldet aber jedes Schreiben und Entfernen an die Abbilder – sie merken sich
   * Prüfsummen der Basisstände und dürfen keine veraltete verwenden (Review-Befund 8). Vorher und nachher gemeldet, damit
   * eine währenddessen berechnete Prüfsumme nicht gemerkt wird.
   */
  private get blobs(): BlobStore {
    if (!this.blobsInst) {
      const b = this.d.blobs;
      const changed = (k: string) => this.snapsInst?.baseChanged(k);
      this.blobsInst = {
        kind: b.kind,
        put: async (k, bytes, type) => { changed(k); try { await b.put(k, bytes, type); } finally { changed(k); } },
        get: (k) => b.get(k),
        removePrefix: async (prefix) => { changed(prefix); try { await b.removePrefix(prefix); } finally { changed(prefix); } },
        list: (prefix) => b.list(prefix),
        sizes: (prefix) => b.sizes(prefix),
      };
    }
    return this.blobsInst;
  }

  private snapsInst: PageSnapshots | undefined;
  /**
   * Schlanke Abbilder geänderter Seiten (livesnapshot.ts, Strang T): eigener Worker, damit das Erzeugen (Bibliotheksseite
   * 100k: einige Sekunden) Abgleich-Anfragen ruhender Seiten nicht aufhält
   */
  private get snaps(): PageSnapshots {
    if (!this.snapsInst) {
      const w = new DormantWorkers({ worker: this.d.offload?.worker ?? !!this.d.splitWorker, memoryMb: this.d.splitMemoryMb });
      this.snapsInst = new PageSnapshots({ sql: this.d.sql, blobs: this.d.blobs, run: (task) => w.run(task), log: this.d.log });
    }
    return this.snapsInst;
  }

  /** Abbild einer nicht geladenen Seite für die Lesepfade (undefined: geladen, gelöscht, klein oder gescheitert) */
  private async snapshotOf(live: PagedLive, pageId: NodeId) {
    if (live.pages.has(pageId) || live.deleted.has(pageId)) return undefined;
    return this.snaps.get(live.fileId, pageId, { create: true });
  }

  /**
   * Geänderte Seite verlässt den Speicher (Ruhen, Verdrängen, Entladen): Abbild im Hintergrund vorbereiten, damit
   * Lesepfade sie danach ohne Y.Doc lesen. Nur für Seiten, die sich lohnen (`abbildConfig.minBytes`).
   */
  private snapshotLater(live: PagedLive, pageId: NodeId, encoded: number) {
    if (encoded < abbildConfig.minBytes || live.deleted.has(pageId)) return;
    if (live.dirtyPages && !live.dirtyPages.has(pageId)) return;
    this.snaps.later(live.fileId, pageId);
  }

  /**
   * Abbild einer Seite aufräumen (livesnapshot.ts `drop`), außerhalb des Antwortpfads; Fehler kosten nur Platz.
   * Laufende Aufräumarbeiten wartet `snapshotsSettled` ab.
   */
  private dropSnapshot(fileId: string, pageId: NodeId | undefined) {
    const p = (pageId === undefined ? this.snaps.dropAll(fileId) : this.snaps.drop(fileId, pageId))
      .catch((e: unknown) => this.d.log?.(`Abbild nicht aufgeräumt (${fileId} ${pageId ?? "alle"})`, e));
    this.drops.add(p);
    void p.finally(() => this.drops.delete(p));
  }
  private readonly drops = new Set<Promise<unknown>>();

  /** Erzeugen der Abbilder im Hintergrund abwarten (Tests, Messungen) */
  async snapshotsSettled() { await this.snapsInst?.settled(); while (this.drops.size) await Promise.all([...this.drops]); }

  /** Basisstand eines Docs schreiben; gepackt im Thread-Pool (Bibliotheksseite 100k: ≈ 0,8–2,6 s, Strang G). `keep` bekommt die gepackten Bytes. */
  private async writeDocBase(fileId: string, docId: DocId, ydoc: Y.Doc, keep?: (gz: Uint8Array) => void): Promise<number> {
    const state = Y.encodeStateAsUpdate(ydoc);
    const gz = await gzipAsync(state);
    await this.blobs.put(docBlobKey(fileId, docId), gz, "application/gzip");
    keep?.(gz);
    return state.length;
  }

  /**
   * Neuer Basisstand einer großen Seite ohne `encodeStateAsUpdate` im Hauptthread (Strang AF: 70k-Seite ≈ 0,5 s am
   * Stück beim Abschluss des Speicherns): bisheriger Basisstand + ausstehende Updates (+ `extra`, z. B. Grabsteine
   * räumen) im Worker verschmolzen wie beim Ruhen (`mergeDormant`). Nur in der Warteschlange der Datei und nur, wenn
   * die abgelegten Updates genau die ausstehenden sind und der Zustandsvektor zum Y.Doc passt; sonst undefined → wie
   * bisher aus dem Y.Doc. Liefert die ungepackte Größe.
   */
  /** Zähler für Tests: neue Basisstände nach dem Speichern im Worker bzw. Rückfall auf das Y.Doc */
  readonly rebaseStats = { worker: 0, fallback: 0 };
  private async rebaseOffMain(live: PagedLive, e: DocEntry, extra: Uint8Array[]): Promise<number | undefined> {
    if (!this.saveParts || !pageOfDocId(e.docId) || e.encoded < (this.d.offload?.minRaw ?? OFFLOAD_MIN_RAW)) return undefined;
    const key = docBlobKey(live.fileId, e.docId);
    const base = await this.blobs.get(key);
    const rows = await this.d.sql.query<{ data: Uint8Array }>("select data from live_updates where file_id = $1 and doc_id = $2 order by seq", [live.fileId, e.docId]);
    if (rows.length !== e.pending || !base) return undefined;
    const r = await this.workers.run({ op: "merge", gz: base, updates: [...rows.map((x) => x.data), ...extra] });
    if (Buffer.compare(Buffer.from(r.sv), Buffer.from(Y.encodeStateVector(e.ydoc))) !== 0) { this.rebaseStats.fallback++; return undefined; }
    await this.blobs.put(key, r.gz, "application/gzip");
    this.rebaseStats.worker++;
    return r.size;
  }

  private async loadPaged(fileId: string, row: { base_version: number; changed: boolean }): Promise<PagedLive> {
    const h = await this.readDoc(fileId, HEAD_DOC);
    if (!h) throw httpError(500, "Kopf des Live-Stands fehlt");
    const live = this.pagedShell(fileId, row.base_version, row.changed || h.pending > 0);
    live.head = this.newEntry(live, HEAD_DOC, h.ydoc, h.encoded, h.pending);
    const pendingPages = await this.d.sql.one<{ n: number }>("select count(*)::int as n from live_updates where file_id = $1 and doc_id <> 'head'", [fileId]);
    if ((pendingPages?.n ?? 0) > 0) live.changed = true;
    live.dirtyPages = await this.readDirty(fileId, row.base_version, live.changed);
    // ältere Modellversion: über das Dokument anheben und neu aufteilen (verbundene Clients laden neu); Zusammensetzen,
    // Anheben und Aufteilen laufen wie beim ersten Öffnen außerhalb des Hauptthreads (`storeSplit`)
    const oldModel = ((metaMap(h.ydoc).get("modelVersion") as number | undefined) ?? 0) < MODEL_VERSION;
    // Knotenformat der Seiten-Docs passt nicht zum Schalter (Strang R): genauso zusammensetzen und neu aufteilen
    const wantCompact = this.compactFor(fileId);
    if (oldModel || compactPagesOf(h.ydoc) !== wantCompact) {
      const pages: { pageId: NodeId; doc?: RawDoc | undefined }[] = [];
      for (const pageId of this.headPages(live)) pages.push({ pageId, doc: await this.readRaw(fileId, pageDocId(pageId)) });
      const head = (await this.readRaw(fileId, HEAD_DOC))!;
      // eigener Seed je Wechsel (Format und bisheriger Stand, Strang Z): Clients mit dem Stand von vorher passen nicht
      // mehr (Zustandsvektor) und laden neu – auch bei mehrfachem Hin und Her ohne neue Version
      const tag = stateTag(h.ydoc);
      h.ydoc.destroy();
      const seed = `${fileId}@${live.baseVersion}@m${MODEL_VERSION}${oldModel ? "" : `@k${wantCompact ? 1 : 0}@${tag}`}`;
      // reiner Formatwechsel: Vorstand aufheben, damit noch nicht gesendete Änderungen offener Tabs nicht verloren gehen
      if (!oldModel) {
        await this.before.keep(fileId, tag, [{ docId: HEAD_DOC, raw: head }, ...pages.map((x) => ({ docId: pageDocId(x.pageId), raw: x.doc }))])
          .catch((e: unknown) => this.d.log?.(`Vorstand des Formatwechsels nicht abgelegt (${fileId})`, e));
      }
      const fresh = await this.storeSplit(fileId, { source: { kind: "paged", head, pages }, seed, compact: wantCompact }, live.baseVersion, live.changed);
      this.d.log?.(`Live-Stand ${fileId} ${oldModel ? "auf die aktuelle Modellversion gehoben" : `ins ${wantCompact ? "kompakte" : "bisherige"} Knotenformat umgestellt`}`);
      this.d.hub.emit(fileId, "livestate", { reset: true, changed: live.changed, paged: true, ...(oldModel ? {} : { format: wantCompact ? "compact1" : "v1" }) });
      return fresh!;
    }
    return live;
  }

  /**
   * Seiten mit Änderungen seit dem Basisstand (livepages.ts): gemerkte Liste (geschrieben vor dem Verdichten) plus Seiten
   * mit Updates. Ohne Liste und ohne Änderungen ist nichts geändert; ohne Liste mit Änderungen unbekannt.
   */
  private async readDirty(fileId: string, baseVersion: number, changed: boolean): Promise<Set<NodeId> | undefined> {
    const blob = await this.blobs.get(dirtyBlobKey(fileId));
    let set: Set<NodeId> | undefined;
    if (blob) {
      try {
        const j = JSON.parse(Buffer.from(blob).toString("utf8")) as { version: number; pages: NodeId[] };
        if (j.version === baseVersion) set = new Set(j.pages);
      } catch { /* unlesbar: unbekannt */ }
    }
    if (!set && !changed) set = new Set();
    if (!set) return undefined;
    const rows = await this.d.sql.query<{ doc_id: string }>("select distinct doc_id from live_updates where file_id = $1 and doc_id like 'page:%'", [fileId]);
    for (const r of rows) set.add(pageOfDocId(r.doc_id)!);
    return set;
  }

  private async saveDirty(live: PagedLive) {
    if (!live.dirtyPages) return;
    await this.blobs.put(dirtyBlobKey(live.fileId), Buffer.from(JSON.stringify({ version: live.baseVersion, pages: [...live.dirtyPages] })), "application/json");
  }

  /** Zugriff für livepages.ts */
  private access(live: PagedLive): PagedAccess {
    return {
      live, files: this.d.files,
      pages: () => this.headPages(live),
      load: async (pid) => (await this.pageEntry(live, pid)).ydoc,
      peek: async (pid) => (await this.readDoc(live.fileId, pageDocId(pid)))?.ydoc,
      snapshot: (pid) => this.snapshotOf(live, pid),
      ...(this.d.savedDocument ? { saved: (load: boolean) => this.d.savedDocument!(live.fileId, load) } : {}),
    };
  }

  /** Basisstand (gzip) und Updates eines Docs, wie abgelegt – zum Aufbauen außerhalb des Hauptthreads */
  private async readRaw(fileId: string, docId: DocId): Promise<RawDoc | undefined> {
    const base = await this.blobs.get(docBlobKey(fileId, docId));
    const ups = await this.d.sql.query<{ data: Uint8Array }>("select data from live_updates where file_id = $1 and doc_id = $2 order by seq", [fileId, docId]);
    return base || ups.length ? { base, updates: ups.map((u) => u.data) } : undefined;
  }

  /**
   * Aufteilen (pagesplit.ts: im Worker bzw. im Hauptthread mit Abgabe) und ablegen: erst alle Seiten-Blobs, Kopf und
   * Index, dann in einer DB-Transaktion `paged = 1` (bis dahin gilt der bisherige Stand). Der Hauptthread schreibt nur;
   * Einlesen, Y.Docs bauen, Kodieren und Packen rechnet `splitLive`. `onV1Base` legt bei der Umwandlung eines alten
   * Live-Stands dessen festgeschriebenen Basisstand ab, bevor aufgeteilt wird. Liefert undefined, wenn der Hauptthread
   * selbst rechnen muss (ältere Modellversion mit Geometrie aus dem Volldokument).
   * Die Hülle der Startseite rechnet das Aufteilen gleich mit; sie kommt nach dem Ablegen und wird gemerkt, damit das
   * erste Öffnen die (große) Bibliotheksseite nicht im Hauptthread laden muss.
   */
  private async storeSplit(fileId: string, task: SplitTask, baseVersion: number, changed: boolean, onV1Base?: (m: Extract<SplitMessage, { t: "v1base" }>) => Promise<void>): Promise<PagedLive | undefined> {
    const it = runSplit({ ...task, legacyGeometry: task.source.kind !== "paged" && !!this.d.fullDocument }, { worker: !!this.d.splitWorker, memoryMb: this.d.splitMemoryMb, log: this.d.log });
    let head: Extract<SplitMessage, { t: "head" }> | undefined;
    try {
      for (;;) {
        const r = await it.next();
        if (r.done) throw new Error("Aufteilen in Seiten ohne Ergebnis");
        const m = r.value;
        if (m.t === "legacy") { await it.return(undefined); return undefined; }
        if (m.t === "v1base") await onV1Base?.(m);
        else if (m.t === "page") await this.blobs.put(docBlobKey(fileId, pageDocId(m.pageId)), m.gz, "application/gzip");
        else if (m.t === "head") { head = m; await this.blobs.put(docBlobKey(fileId, HEAD_DOC), m.gz, "application/gzip"); }
        else if (m.t === "index") { await this.blobs.put(indexBlobKey(fileId), m.gz, "application/gzip"); break; }
      }
      if (!head) throw new Error("Aufteilen in Seiten ohne Kopf");
      await this.markPaged(fileId, baseVersion, changed);
    } catch (e) {
      await it.return(undefined);
      throw e;
    }
    const live = this.pagedShell(fileId, baseVersion, changed);
    const yd = new Y.Doc();
    Y.applyUpdate(yd, head.state, "load");
    live.head = this.newEntry(live, HEAD_DOC, yd, head.state.length, 0);
    // Nutzungsindex liegt abgelegt vor; `ensureIndex` liest ihn erst, wenn er gebraucht wird
    if (head.closurePage) this.awaitClosure(fileId, live, head.closurePage, it);
    else void it.return(undefined);
    return live;
  }

  /** In einer DB-Transaktion auf den seitenweisen Stand umschalten (Updates des bisherigen Stands entfallen) */
  private async markPaged(fileId: string, baseVersion: number, changed: boolean) {
    await this.d.sql.tx(async (tx) => {
      await tx.query("delete from live_updates where file_id = $1", [fileId]);
      await tx.query(
        `insert into live_docs (file_id, base_version, changed, updated_at, paged) values ($1, $2, $3, now(), 1)
         on conflict (file_id) do update set base_version = $2, changed = $3, updated_at = now(), paged = 1,
           changed_since = case when $3 then live_docs.changed_since else null end`, [fileId, baseVersion, changed]);
    });
  }

  /** Hülle der Startseite aus dem Aufteilen übernehmen, solange sich am Live-Stand nichts geändert hat */
  private awaitClosure(fileId: string, live: PagedLive, pageId: NodeId, it: AsyncGenerator<SplitMessage>) {
    const rev = live.rev;
    const done: Promise<void> = (async () => {
      for await (const m of it) {
        if (m.t !== "closure" || m.pageId !== pageId || live.rev !== rev) continue;
        const pkg = JSON.parse(Buffer.from(m.json.buffer, m.json.byteOffset, m.json.byteLength).toString("utf8")) as { nodes: Node[]; paths: Record<string, string> };
        this.rememberClosure(fileId, pageId, live, rev, pkg);
      }
    })().catch((e) => this.d.log?.(`Hülle der Startseite beim Aufteilen nicht berechnet (${fileId})`, e)).finally(() => {
      if (this.pendingClosures.get(fileId)?.done === done) this.pendingClosures.delete(fileId);
    });
    this.pendingClosures.set(fileId, { pageId, done });
  }

  private rememberClosure(fileId: string, pageId: NodeId, live: PagedLive, rev: number, pkg: { nodes: Node[]; paths: Record<string, string> }) {
    const key = `${fileId}\u0001${pageId}`;
    this.closures.delete(key);
    if (this.closures.size > 64) this.closures.delete(this.closures.keys().next().value!);
    this.closures.set(key, { live: new WeakRef(live), rev, pkg });
  }

  private pagedShell(fileId: string, baseVersion: number, changed: boolean): PagedLive {
    return {
      kind: "paged", fileId, baseVersion, changed, lastUse: Date.now(), rev: 0,
      head: undefined as unknown as DocEntry, pages: new Map(), subs: new Map(), ops: new Map(), deleted: new Set(),
      // frisch aufgeteilt ohne Änderungen: alle Seiten gleichen dem gespeicherten Stand
      dirtyPages: changed ? undefined : new Set(),
    };
  }

  /**
   * Rückfall im Hauptthread (Dokumente vor Modellversion 5 mit Geometrie aus dem Volldokument, siehe `storeSplit`):
   * Seite für Seite aufteilen und ablegen, zwischen den Seiten an die Ereignisschleife abgeben; erst alle Blobs, dann
   * in einer DB-Transaktion `paged = 1` (bis dahin gilt der bisherige Stand).
   */
  private async splitAndStore(fileId: string, doc: MoqliDocument, seed: string, baseVersion: number, changed: boolean): Promise<PagedLive> {
    const plan = planPageSplit(doc, { seed });
    const index = new ComponentUsageIndex();
    for (const pid of plan.pageIds) {
      await new Promise((r) => setImmediate(r));
      const pd = plan.page(pid);
      await this.writeDocBase(fileId, pageDocId(pid), pd);
      index.setPage(pid, pd);
      pd.destroy();
    }
    const head = plan.head();
    const encoded = await this.writeDocBase(fileId, HEAD_DOC, head);
    await this.markPaged(fileId, baseVersion, changed);
    const live = this.pagedShell(fileId, baseVersion, changed);
    live.head = this.newEntry(live, HEAD_DOC, head, encoded, 0);
    live.index = index;
    await this.saveIndex(live);
    return live;
  }

  /**
   * Neue Version (oder erstes Öffnen): Seiten-Docs direkt aus dem gespeicherten Dokument, ohne Datei-Y.Doc – aus der
   * Ablage v2 Seite für Seite (sonst aus dem Browser-Dokument), gerechnet außerhalb des Hauptthreads (`storeSplit`).
   */
  private async newPaged(fileId: string, version: number): Promise<PagedLive> {
    const m = await this.d.files.readManifest(fileId);
    let source: SplitSource;
    if (m) {
      const pages: Record<string, Uint8Array> = {};
      for (const p of m.pages) pages[p.sha] ??= await this.d.files.readV2PageGz(fileId, p.sha);
      source = { kind: "v2", manifest: m, pages };
    } else {
      const gz = await this.d.files.readClientDocument(fileId);
      if (!gz) throw httpError(500, "Dokument fehlt im Speicher");
      source = { kind: "client", gz };
    }
    // Stand einer früheren Version (alte Seiten-Blobs) verwerfen; bis zum Umschalten gilt live_docs
    await this.blobs.removePrefix(liveDir(fileId));
    this.before.forget(fileId);
    return (await this.storeSplit(fileId, { source, seed: `${fileId}@${version}`, compact: this.compactFor(fileId) }, version, false)) ?? this.newPagedInline(fileId, version);
  }

  /** Rückfall im Hauptthread: Dokument vor Modellversion 5, Geometrie aus dem Volldokument */
  private async newPagedInline(fileId: string, version: number): Promise<PagedLive> {
    const gz = await this.d.files.readClientDocument(fileId);
    if (!gz) throw httpError(500, "Dokument fehlt im Speicher");
    const stored = JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument;
    const doc = migrateDocument(stored);
    // Stand einer früheren Version (alte Seiten-Blobs) verwerfen; bis zum Umschalten gilt live_docs
    await this.blobs.removePrefix(liveDir(fileId));
    this.before.forget(fileId);
    if ((stored.modelVersion ?? 0) < 5 && this.d.fullDocument) {
      try {
        const patch = geometryFromFull(await this.d.fullDocument(fileId), doc);
        if (patch) {
          for (const [k, v] of Object.entries(patch.paths)) if (doc.paths[k] === undefined) doc.paths[k] = v;
          for (const [id, dv] of Object.entries(patch.derived)) if (doc.nodes[id]) doc.nodes[id] = { ...doc.nodes[id]!, derived: dv };
        }
      } catch { /* Geometrie ist optional */ }
    }
    return this.splitAndStore(fileId, doc, `${fileId}@${version}`, version, false);
  }

  /**
   * Bestehenden Live-Stand (ein Y.Doc) umwandeln: erst festschreiben (Basisstand mit allen Updates), dann aufteilen.
   * Gleicher Seed wie `migrateLiveToPageDocs` – wiederholt (z. B. nach einem Abbruch) entsteht derselbe Stand. Der
   * bisherige Basisstand bleibt als Rückfall liegen. Laden, Festschreiben und Aufteilen rechnet `storeSplit` außerhalb
   * des Hauptthreads; ohne Basisstand bzw. für Stände vor Modellversion 5 wie bisher im Hauptthread.
   */
  private async v1ToPaged(fileId: string, version: number, row: { base_version: number; changed: boolean }): Promise<PagedLive> {
    const base = await this.blobs.get(this.key(fileId));
    if (base) {
      const ups = await this.d.sql.query<{ data: Uint8Array }>("select data from live_updates where file_id = $1 and doc_id = 'file' order by seq", [fileId]);
      const changed = row.changed || ups.length > 0;
      const live = await this.storeSplit(fileId, { source: { kind: "v1live", doc: { base, updates: ups.map((u) => u.data) } }, seed: `${fileId}@${row.base_version}`, compact: this.compactFor(fileId) }, row.base_version, changed, async (m) => {
        await this.blobs.put(this.key(fileId), m.gz, "application/gzip");
        await this.d.sql.query(
          `insert into live_docs (file_id, base_version, changed, updated_at, paged) values ($1, $2, $3, now(), null)
           on conflict (file_id) do update set base_version = $2, changed = $3, updated_at = now(), paged = null,
             changed_since = case when $3 then live_docs.changed_since else null end`, [fileId, row.base_version, changed]);
        await this.d.sql.query("delete from live_updates where file_id = $1 and doc_id = 'file'", [fileId]);
      });
      if (live) {
        this.d.hub.emit(fileId, "livestate", { reset: true, changed: live.changed, baseVersion: live.baseVersion, paged: true });
        return live;
      }
    }
    return this.v1ToPagedInline(fileId, await this.loadV1(fileId, version, row));
  }

  private async v1ToPagedInline(fileId: string, v1: Live): Promise<PagedLive> {
    await this.writeBase(fileId, v1.ydoc, v1.baseVersion, v1.changed);
    await this.d.sql.query("delete from live_updates where file_id = $1 and doc_id = 'file'", [fileId]);
    const live = await this.splitAndStore(fileId, fromYDoc(v1.ydoc), `${fileId}@${v1.baseVersion}`, v1.baseVersion, v1.changed);
    v1.ydoc.destroy();
    this.d.hub.emit(fileId, "livestate", { reset: true, changed: live.changed, baseVersion: live.baseVersion, paged: true });
    return live;
  }

  /** Rückweg (Schalter aus): Kopf + Seiten zusammensetzen und wieder als ein Y.Doc ablegen */
  private async pagedToV1(live: PagedLive): Promise<Live> {
    const fileId = live.fileId;
    const ydoc = toYDoc(await this.joined(live));
    const encoded = await this.writeBase(fileId, ydoc, live.baseVersion, live.changed);
    await this.d.sql.query("delete from live_updates where file_id = $1 and doc_id <> 'file'", [fileId]);
    await this.blobs.removePrefix(liveDir(fileId));
    this.before.forget(fileId);
    this.dropFull(live);
    this.d.hub.emit(fileId, "livestate", { reset: true, changed: live.changed, baseVersion: live.baseVersion, paged: false });
    return this.watchV1({ kind: "file", ydoc, baseVersion: live.baseVersion, pending: 0, lastUse: Date.now(), changed: live.changed, rev: 0, encoded, moved: new Set(), fullCycleCheck: true });
  }

  /** Seiten im Kopf (Reihenfolge der Wurzelkinder) */
  private headPages(live: PagedLive): NodeId[] {
    const hn = nodesMap(live.head.ydoc);
    const rootId = metaMap(live.head.ydoc).get("rootId");
    const list: { id: NodeId; pos: string }[] = [];
    hn.forEach((m, id) => { if (m.get("parentId") === rootId && m.get("type") === "page") list.push({ id, pos: m.get("position") as string }); });
    return list.sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.id < b.id ? -1 : 1)).map((x) => x.id);
  }

  /** Seiten-Doc (lädt bei Bedarf; neue, noch leere Seiten bekommen ein leeres Doc) */
  private async pageEntry(live: PagedLive, pageId: NodeId): Promise<DocEntry> {
    let e = live.pages.get(pageId);
    if (e) { e.lastUse = Date.now(); return e; }
    const pm = nodesMap(live.head.ydoc).get(pageId);
    if ((!pm || pm.get("type") !== "page") && !live.deleted.has(pageId)) throw httpError(404, "Seite gibt es nicht (mehr)");
    const docId = pageDocId(pageId);
    // ruhende Seite (Strang G): gleich dem Basisstand – gemerkten gepackten Stand nehmen statt ihn erneut zu lesen
    const dormant = live.dormant?.get(pageId);
    const r = await this.readDoc(live.fileId, docId, dormant?.gz);
    if (r) {
      e = this.newEntry(live, docId, r.ydoc, r.encoded, r.pending);
      // war vor dem Ruhen schon geprüft (alle Updates danach liefen über die Einzelprüfung): keine volle Zyklenprüfung
      // der Seite beim ersten Schreiben (Bibliothek 70k: ≈ 80 ms)
      if (dormant?.checked && !dormant.broken && live.dormant?.get(pageId) === dormant) e.fullCycleCheck = false;
    }
    else {
      const yd = newPageDoc(pageId, [], {}, undefined, compactPagesOf(live.head.ydoc));
      e = this.newEntry(live, docId, yd, await this.writeDocBase(live.fileId, docId, yd), 0);
    }
    // nebenläufig geladen? dann das schon vorhandene nehmen
    const again = live.pages.get(pageId);
    if (again) { e.ydoc.destroy(); return again; }
    live.dormant?.delete(pageId);
    live.pages.set(pageId, e);
    live.full?.bridge.addPage(pageId, e.ydoc);
    this.ensureSweep();
    return e;
  }

  /**
   * Seiten-Doc für eine Seite, die gerade erst im selben Vorgang entsteht (Brücke im Modus „server“): synchron anlegen.
   * Der Anfangsstand geht als Update mit (kein Basis-Blob nötig; `readDoc` kommt mit Updates allein aus).
   */
  private createPageSync(live: PagedLive, pageId: NodeId): Y.Doc {
    const docId = pageDocId(pageId);
    const yd = new Y.Doc();
    const e = this.newEntry(live, docId, yd, 0, 0);
    live.dormant?.delete(pageId);
    live.pages.set(pageId, e);
    live.deleted.delete(pageId);
    const init = newPageDoc(pageId, [], {}, undefined, compactPagesOf(live.head.ydoc));
    Y.applyUpdate(yd, Y.encodeStateAsUpdate(init), "server");
    init.destroy();
    return yd;
  }

  /** neue Seiten-Docs (createPageSync) an die Gesamtsicht hängen */
  private attachNewPages(live: PagedLive) {
    const f = live.full;
    if (!f) return;
    const have = new Set(f.bridge.loadedPages);
    for (const [pid, e] of live.pages) if (!have.has(pid) && !live.deleted.has(pid)) f.bridge.addPage(pid, e.ydoc);
  }

  /** Seitendoc für die Brücke im Modus „server“: geladen bzw. neu */
  private bridgePage(live: PagedLive, pageId: NodeId): Y.Doc | undefined {
    const e = live.pages.get(pageId);
    if (e) return e.ydoc;
    if (live.deleted.has(pageId)) return undefined;
    return this.createPageSync(live, pageId);
  }

  private async entryOf(live: PagedLive, docId: DocId): Promise<DocEntry> {
    if (docId === HEAD_DOC) return live.head;
    const pid = pageOfDocId(docId);
    if (!pid) throw httpError(400, "Unbekanntes Dokument");
    return this.pageEntry(live, pid);
  }

  private async loadAll(live: PagedLive): Promise<NodeId[]> {
    const pages = this.headPages(live);
    for (const p of pages) await this.pageEntry(live, p);
    return pages;
  }

  /** Ganzes Dokument aus Kopf und allen Seiten */
  private async joined(live: PagedLive): Promise<MoqliDocument> {
    const pages = await this.loadAll(live);
    const doc = fromYDoc(live.head.ydoc);
    for (const p of pages) {
      const e = live.pages.get(p)!;
      Object.assign(doc.nodes, readPageNodes(e.ydoc));
      pathsMap(e.ydoc).forEach((v, k) => { if (doc.paths[k] === undefined) doc.paths[k] = v; });
    }
    return doc;
  }

  // ---------- Index ----------

  private indexLoads = new WeakMap<PagedLive, Promise<ComponentUsageIndex>>();
  /** Komponenten-Index (einmal je Live-Stand geladen; gleichzeitige Aufrufer warten auf dasselbe Laden) */
  private ensureIndex(live: PagedLive): Promise<ComponentUsageIndex> {
    if (live.index) return Promise.resolve(live.index);
    let p = this.indexLoads.get(live);
    if (!p) {
      p = this.loadIndex(live).finally(() => this.indexLoads.delete(live));
      this.indexLoads.set(live, p);
    }
    return p;
  }

  /** laufende Vorbereitung je Datei (`warmIndex`) */
  private warmIndexes = new Map<string, Promise<void>>();

  /**
   * Vor dem ersten Laden des Index (erste Hülle nach einem Neustart): Abbilder der Seiten, die der abgelegte Index
   * nachholen muss, **außerhalb** der Reihe je Datei vorbereiten (Review-Befund 4). Sonst erzeugt `loadIndex` sie in
   * der Reihe (Bibliotheksseite 100k: einige Sekunden), und so lange warten die Hülle und alle Abgleich- und
   * Schreibanfragen der Datei. Danach findet `loadIndex` sie fertig vor; Fehler hier verhindern nichts.
   */
  private warmIndex(fileId: string): Promise<void> {
    const live = this.loaded.get(fileId);
    if (live?.kind !== "paged" || live.index || this.indexLoads.has(live)) return Promise.resolve();
    let p = this.warmIndexes.get(fileId);
    if (p) return p;
    const current = () => this.loaded.get(fileId) === live && !live.index;
    p = (async () => {
      const blob = await this.blobs.get(indexBlobKey(fileId));
      if (!blob || !current()) return;
      // dieselben Seiten wie in `loadIndex`: Updates nach dem abgelegten Index und vermerkte verdichtete Seiten
      const seq = await indexSeq(blob);
      const rows = await this.d.sql.query<{ doc_id: string }>("select distinct doc_id from live_updates where file_id = $1 and seq > $2 and doc_id like 'page:%'", [fileId, seq]);
      const stale = new Set<NodeId>([...rows.map((r) => pageOfDocId(r.doc_id)!), ...await this.readIndexStale(fileId)]);
      for (const pid of stale) {
        if (!current()) return;
        if (live.pages.has(pid) || live.deleted.has(pid)) continue;
        await this.snaps.get(fileId, pid, { create: true });
      }
    })().catch((e: unknown) => this.d.log?.(`Abbilder für den Index nicht vorbereitet (${fileId})`, e))
      .finally(() => this.warmIndexes.delete(fileId));
    this.warmIndexes.set(fileId, p);
    return p;
  }

  private async loadIndex(live: PagedLive): Promise<ComponentUsageIndex> {
    if (live.index) return live.index;
    const blob = await this.blobs.get(indexBlobKey(live.fileId));
    let ix: ComponentUsageIndex;
    if (blob) {
      // in Abschnitten (liveindex.ts): am Stück blockierte das bei 100k Knoten ≈ 170 ms
      const j = await decodeIndex(blob);
      ix = j.ix;
      const rows = await this.d.sql.query<{ doc_id: string }>("select distinct doc_id from live_updates where file_id = $1 and seq > $2 and doc_id like 'page:%'", [live.fileId, j.seq]);
      const pages = new Set(this.headPages(live));
      // dazu Seiten, deren Updates seit dem Index verdichtet wurden (ruhende Seiten, Strang G); zusammen die Seiten, die
      // der abgelegte Index noch nicht kennt (ab INDEX_SAVE_PAGES wird er neu gespeichert, Strang S)
      const stale = await this.readIndexStale(live.fileId);
      live.indexStale = new Set<NodeId>([...rows.map((r) => pageOfDocId(r.doc_id)!), ...stale]);
      for (const pid of live.indexStale) {
        const loaded = live.pages.get(pid)?.ydoc;
        if (loaded) { ix.setPage(pid, loaded); continue; }
        if (!pages.has(pid)) { ix.removePage(pid); continue; }
        // nicht geladene Seiten: Einträge aus ihrem Abbild in Portionen (Strang T: ohne Y.Doc, ohne lange Blockade) …
        const snap = await this.snapshotOf(live, pid);
        if (snap && !live.pages.has(pid)) {
          const old = ix.pageNodeIds(pid);
          for (let i = 0; i < old.length; i += 5000) { ix.dropNodes(old.slice(i, i + 5000)); if (old.length > 5000) await yieldLoop(); }
          for (let i = 0; i < snap.header.indexLines; i++) { ix.putEntries(snap.indexChunk(i)); if (snap.header.indexLines > 1) await yieldLoop(); }
          continue;
        }
        // … sonst einmal lesen, nicht halten (sonst lädt das erste Schreiben nach einem Neustart jede seit dem Index
        // geänderte Seite als Doc, docs/19 Phase 4 Strang O2)
        const yd = live.pages.get(pid)?.ydoc ?? (await this.readDoc(live.fileId, pageDocId(pid)))?.ydoc;
        if (yd) ix.setPage(pid, yd);
        else ix.removePage(pid);
      }
    } else {
      ix = new ComponentUsageIndex();
      for (const p of this.headPages(live)) ix.setPage(p, (await this.pageEntry(live, p)).ydoc);
    }
    live.index = ix;
    // ohne gespeicherten Index bzw. nach vielen geänderten Seiten: speichern, damit der nächste Neustart sie nicht liest;
    // neu aufgebaut kennt er alle Seiten – ein abgelegter Vermerk früherer Läufe ist dann erledigt (Review-Befund 11)
    if (!blob || (live.indexStale?.size ?? 0) >= INDEX_SAVE_PAGES) await this.saveIndex(live, !blob);
    return ix;
  }

  /** `clearStale`: Vermerk „nachholen“ auch leeren, wenn im Speicher keiner steht (Index ganz neu aufgebaut) */
  private async saveIndex(live: PagedLive, clearStale = false) {
    if (!live.index) return;
    const r = await this.d.sql.one<{ seq: number | null }>("select max(seq) as seq from live_updates where file_id = $1", [live.fileId]);
    const hadStale = !!live.indexStale?.size;
    live.indexStale = undefined;
    await this.blobs.put(indexBlobKey(live.fileId), await encodeIndex(Number(r?.seq ?? 0), live.index), "application/gzip");
    // vermerkte verdichtete Seiten (Strang G) kennt der Index jetzt
    if (hadStale || clearStale) await this.blobs.put(indexStaleBlobKey(live.fileId), Buffer.from("[]"), "application/json");
  }

  /** Abgelegter Vermerk „Index nachholen“ (Seiten, deren Updates seit dem abgelegten Index verdichtet wurden) */
  private async readIndexStale(fileId: string): Promise<NodeId[]> {
    const b = await this.blobs.get(indexStaleBlobKey(fileId));
    if (!b) return [];
    try { const j = JSON.parse(Buffer.from(b).toString("utf8")) as unknown; return Array.isArray(j) ? j.filter((x): x is NodeId => typeof x === "string") : []; }
    catch { return []; }
  }

  /**
   * Vermerk „Index nachholen“ ablegen. Ist der Index noch nicht geladen, kennt `live.indexStale` nur die Seiten dieses
   * Laufs – dann den abgelegten Vermerk früherer Läufe einbeziehen, sonst ginge er verloren und diese Seiten blieben im
   * Index dauerhaft veraltet (Review-Befund 1). Geladen ist `live.indexStale` vollständig (`loadIndex` hat vereinigt).
   */
  private async writeIndexStale(live: PagedLive) {
    const stale = (live.indexStale ??= new Set());
    if (!live.index) for (const pid of await this.readIndexStale(live.fileId)) stale.add(pid);
    await this.blobs.put(indexStaleBlobKey(live.fileId), Buffer.from(JSON.stringify([...stale])), "application/json");
  }

  /** Entprelltes Speichern des Index nach vielen geänderten Seiten (Review-Befund 9) */
  private indexSaveTimers = new Map<string, { live: PagedLive; timer: ReturnType<typeof setTimeout> }>();

  /**
   * Viele Seiten seit dem abgelegten Index geändert: nicht mehr im Antwortpfad speichern, sondern einmal nach
   * `INDEX_SAVE_DELAY_MS` in der Reihe je Datei. Bis dahin decken Updates (seq > Index) bzw. der abgelegte Vermerk
   * „nachholen“ einen Absturz ab – der nächste Start liest dann nur ein paar Seiten mehr nach.
   */
  private saveIndexLater(live: PagedLive) {
    if (this.indexSaveTimers.get(live.fileId)?.live === live) return;
    const timer = setTimeout(() => { void this.flushIndexSave(live.fileId).catch((e) => this.d.log?.(`Index nicht gespeichert (${live.fileId})`, e)); }, INDEX_SAVE_DELAY_MS);
    timer.unref?.();
    this.indexSaveTimers.set(live.fileId, { live, timer });
  }

  /** Ausstehendes Speichern des Index jetzt ausführen (Zeitgeber, Tests) – nur für den noch geladenen Live-Stand */
  async flushIndexSave(fileId: string) {
    const t = this.indexSaveTimers.get(fileId);
    if (!t) return;
    clearTimeout(t.timer);
    this.indexSaveTimers.delete(fileId);
    await this.serial(fileId, async () => {
      const live = t.live;
      if (this.loaded.get(fileId) !== live || !live.index || (live.indexStale?.size ?? 0) < INDEX_SAVE_PAGES) return;
      await this.saveIndex(live);
    });
  }

  // ---------- Sammeln, Speichern, Verteilen ----------

  /** `fn` ausführen und alle Updates der Docs sammeln (für eine DB-Transaktion und das Verteilen) */
  private async collect<T>(live: PagedLive, fn: () => Promise<T> | T): Promise<{ result: T; lists: Map<DocEntry, Uint8Array[]>; touched: Map<DocEntry, Set<NodeId>>; caps: Map<DocEntry, ReturnType<typeof captureChanges>> }> {
    const lists = new Map<DocEntry, Uint8Array[]>(live.stray ?? []);
    live.stray = undefined;
    live.collecting = lists;
    // geänderte Knoten je Doc (Index, Seitenzähler)
    const touched = new Map<DocEntry, Set<NodeId>>();
    // Änderungen mit alten Feldwerten je Doc (Nachziehen über Seiten: Komponente vor der Änderung)
    const caps = new Map<DocEntry, ReturnType<typeof captureChanges>>();
    const offs: (() => void)[] = [];
    const watch = (e: DocEntry) => {
      const nodes = nodesMap(e.ydoc);
      const h = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
        const s = touched.get(e) ?? new Set<NodeId>();
        const cap = caps.get(e) ?? { changes: new Map<NodeId, Set<string> | null>(), old: new Map<NodeId, Map<string, unknown>>() };
        caps.set(e, cap);
        for (const ev of events) {
          if (ev.target === nodes) { for (const k of (ev as Y.YMapEvent<unknown>).keysChanged) { s.add(k); cap.changes.set(k, null); } continue; }
          const id = ev.path[0];
          if (typeof id !== "string") continue;
          s.add(id);
          if (!(ev instanceof Y.YMapEvent)) continue;
          const o = cap.old.get(id) ?? new Map<string, unknown>();
          for (const [k, ch] of ev.changes.keys) if (!o.has(k)) o.set(k, ch.action === "add" ? undefined : ch.oldValue);
          cap.old.set(id, o);
          if (cap.changes.get(id) === null) continue;
          const ks = (cap.changes.get(id) as Set<string> | undefined) ?? new Set<string>();
          for (const k of ev.keysChanged) ks.add(k);
          cap.changes.set(id, ks);
        }
        touched.set(e, s);
      };
      const hm = (ev: { keysChanged: Set<string> }) => { const s = touched.get(e) ?? new Set<NodeId>(); for (const k of ev.keysChanged) s.add(k); touched.set(e, s); };
      nodes.observeDeep(h);
      movedMap(e.ydoc).observe(hm);
      offs.push(() => { nodes.unobserveDeep(h); movedMap(e.ydoc).unobserve(hm); });
    };
    const known = new Set<DocEntry>([live.head, ...live.pages.values()]);
    for (const e of known) watch(e);
    let result: T;
    try { result = await fn(); } finally {
      // während des Vorgangs nachgeladene Seiten nachträglich zählen (ganz neu → alle Knoten)
      for (const e of live.pages.values()) if (!known.has(e) && lists.has(e)) touched.set(e, new Set(nodesMap(e.ydoc).keys()));
      for (const o of offs) o();
      live.collecting = undefined;
    }
    return { result, lists, touched, caps };
  }

  /** Nach einer Server-Änderung (Änderungssatz, Gesamtsicht): Instanzen geänderter Komponenten auf allen Seiten nachziehen */
  private followAfter(live: PagedLive, caps: Map<DocEntry, ReturnType<typeof captureChanges>>, skipSource: boolean) {
    for (const [e, cap] of caps) {
      const pid = pageOfDocId(e.docId);
      if (!pid || live.deleted.has(pid) || !live.pages.has(pid)) continue;
      const comps = this.changedComponents(e.ydoc, pid, cap);
      if (Object.keys(comps).length) this.enqueueFollow(live.fileId, pid, comps, skipSource);
    }
  }

  /** Index und Seitenzähler nach Änderungen nachführen */
  private afterChange(live: PagedLive, touched: Map<DocEntry, Set<NodeId>>) {
    for (const [e, ids] of touched) {
      const pid = pageOfDocId(e.docId);
      // geänderte Knoten für die Zuschauer merken (verteilt mit dem Update in `recordPaged`, Strang AH)
      if (pid) { const v = (live.viewTouched ??= new Map()); const s = v.get(e) ?? new Set<NodeId>(); for (const id of ids) s.add(id); v.set(e, s); }
      if (!pid || live.deleted.has(pid)) continue;
      live.index?.updateNodes(pid, e.ydoc, ids);
      updatePageStats(live.head.ydoc, pid, e.ydoc, "server");
    }
  }

  /**
   * Gesammelte Updates in EINER DB-Transaktion speichern und verteilen: `ydoc` je Doc an dessen Abonnenten (Kopf: alle).
   * `echo`: Doc und Client, dessen Update unverändert gespeichert wurde (der Client bekommt sein Echo nicht).
   */
  private async recordPaged(p: Principal | null, live: PagedLive, lists: Map<DocEntry, Uint8Array[]>, echo?: { entry: DocEntry; clientId?: string | undefined }) {
    const updates = new Map<DocEntry, Uint8Array>();
    for (const [e, us] of lists) if (us.length) updates.set(e, us.length === 1 ? us[0]! : Y.mergeUpdates(us));
    // geänderte Knoten aus `afterChange` (für die Zuschauer, Strang AH) gehören zu genau diesem Verteilen
    const viewTouched = live.viewTouched;
    live.viewTouched = undefined;
    if (!updates.size) return false;
    const fileId = live.fileId;
    const userId = p?.user?.id ?? null;
    await this.d.sql.tx(async (tx) => {
      for (const [e, u] of updates) await tx.query("insert into live_updates (file_id, doc_id, data, user_id, via) values ($1, $2, $3, $4, $5)", [fileId, e.docId, u, userId, p?.via ?? "system"]);
      await tx.query(
        "update live_docs set changed = true, changed_since = coalesce(changed_since, now()), last_change = now(), last_user = coalesce($2, last_user) where file_id = $1",
        [fileId, userId]);
    });
    for (const e of updates.keys()) {
      const pid = pageOfDocId(e.docId);
      if (!pid) continue;
      live.dirtyPages?.add(pid);
      (live.indexStale ??= new Set()).add(pid);
      // erstes Schreiben seit dem Laden: ein Abbild dieser Seite gehört jetzt zu einem überholten Stand (Strang AC)
      // (nur Seiten, die ein Abbild haben können: `abbildConfig.minBytes`)
      if (!e.abbildDropped && e.encoded >= abbildConfig.minBytes) { e.abbildDropped = true; this.dropSnapshot(fileId, pid); }
    }
    for (const [e, u] of updates) {
      e.encoded += u.length;
      e.pending++;
      const pure = echo?.entry === e && lists.get(e)!.length === 1;
      const msg = { docId: e.docId, update: encodeUpdate(u), clientId: pure ? echo?.clientId ?? null : null, by: userId };
      this.d.hub.emitTo(fileId, this.subscribers(live, e.docId), "ydoc", msg);
      // Zuschauer: geänderte Knoten statt des Updates (Strang AH)
      this.emitViewPatch(live, e, viewTouched?.get(e));
    }
    if (!live.changed) {
      live.changed = true;
      // Änderungsstand ab jetzt auch nach einem Neustart bekannt (sonst gälte jede Seite als geändert, Strang S)
      await this.saveDirty(live);
      this.d.hub.emit(fileId, "livestate", { changed: true, baseVersion: live.baseVersion });
    }
    for (const e of updates.keys()) if (e.pending >= COMPACT_AFTER) await this.compactDoc(live, e);
    // viele Seiten seit dem gespeicherten Index geändert: speichern (sonst liest der nächste Neustart sie alle einmal) –
    // entprellt außerhalb des Antwortpfads (100k: ≈ 150 ms je Speichern)
    if (live.index && (live.indexStale?.size ?? 0) >= INDEX_SAVE_PAGES) this.saveIndexLater(live);
    return true;
  }

  /** Basisstand eines Docs neu schreiben (Grabsteine dabei räumen, Entscheidung 3 in docs/19a Abschnitt 11) */
  private async compactDoc(live: PagedLive, e: DocEntry, keep?: (gz: Uint8Array) => void) {
    const pid = pageOfDocId(e.docId);
    if (pid && movedMap(e.ydoc).size) {
      const purge: Uint8Array[] = [];
      const h = (u: Uint8Array) => purge.push(u);
      e.ydoc.on("update", h);
      const was = live.collecting;
      live.collecting = new Map();
      try { purgeMoved(e.ydoc); } finally { live.collecting = was; e.ydoc.off("update", h); }
      if (purge.length) this.d.hub.emitTo(live.fileId, this.subscribers(live, e.docId), "ydoc", { docId: e.docId, update: encodeUpdate(Y.mergeUpdates(purge)), clientId: null, by: null });
    }
    if (pid) {
      await this.ensureIndex(live);
      await this.saveDirty(live);
      // Absturz zwischen Ablegen des Basisstands bzw. Löschen der Updates und `saveIndex`: ohne Vermerk wüsste der
      // nächste Start nicht, dass der abgelegte Index diese Seite nachholen muss (Review-Befund 2)
      (live.indexStale ??= new Set()).add(pid);
      await this.writeIndexStale(live);
    }
    e.encoded = await this.writeDocBase(live.fileId, e.docId, e.ydoc, keep);
    await this.d.sql.query("delete from live_updates where file_id = $1 and doc_id = $2", [live.fileId, e.docId]);
    e.pending = 0;
    if (pid) await this.saveIndex(live);
  }

  // ---------- Gesamtsicht ----------

  /** Arbeits-Y.Doc der ganzen Datei (lädt alle Seiten); Änderungen daran verteilt die Brücke auf Kopf und Seiten */
  private async ensureFull(live: PagedLive): Promise<FullView> {
    if (live.full) { live.full.lastUse = Date.now(); return live.full; }
    await this.loadAll(live);
    const index = live.index;
    const work = new Y.Doc();
    const bridge = new PageDocBridge(work, live.head.ydoc, {
      mode: "server", inOrigin: FULL_IN, closureOrigin: FULL_IN,
      loadPage: (pid) => this.bridgePage(live, pid),
      pageOfNode: (id) => index?.pageOf(id),
    });
    for (const p of this.headPages(live)) bridge.addPage(p, live.pages.get(p)!.ydoc);
    const full: FullView = { work, bridge, genClient: work.clientID, rev: 0, lastUse: Date.now(), encoded: 0, off: () => {} };
    // Größe für die Speicherschätzung aus den Seiten-Docs statt die Gesamtsicht noch einmal zu kodieren – das kostete bei
    // 100k Ebenen 1,9 s am Stück (Lastbefund 29.11.2026); die Summe liegt gemessen 6 % über dem genauen Wert
    full.encoded = live.head.encoded;
    for (const p of this.headPages(live)) full.encoded += live.pages.get(p)?.encoded ?? 0;
    const onAfter = () => { full.full = undefined; full.rev++; };
    // ältere Clients: Änderungen der Gesamtsicht als `yupdate` (seitenweise Clients ignorieren es)
    const onUpdate = (u: Uint8Array) => {
      full.encoded += u.length;
      this.d.hub.emit(live.fileId, "yupdate", { update: encodeUpdate(u), clientId: full.pushClient ?? null, by: null });
    };
    work.on("afterTransaction", onAfter);
    work.on("update", onUpdate);
    full.off = () => { work.off("afterTransaction", onAfter); work.off("update", onUpdate); };
    live.full = full;
    return full;
  }

  /** Zyklen in den Seiten-Docs nach Änderungen über die Brücke reparieren */
  private repairTouched(live: PagedLive, touched: Map<DocEntry, Set<NodeId>>) {
    for (const e of touched.keys()) {
      const pid = pageOfDocId(e.docId);
      if (!pid) { if (findCycles(e.ydoc, e.moved).length) repairCycles(e.ydoc, e.moved); e.moved = new Set(); continue; }
      repairPageCycles(e.ydoc, e.fullCycleCheck ? undefined : e.moved);
      e.fullCycleCheck = false;
      e.moved = new Set();
    }
  }

  // ---------- Abgleich (bisheriger Pfad: ein Y.Doc je Datei) ----------

  /**
   * Was dem Gegenüber fehlt (Zustandsvektor des Clients) plus der eigene Zustandsvektor. `gz`: dasselbe Update
   * gepackt, wenn es aus dem Merkspeicher kommt (voller Stand für einen leeren Client). Seitenweise Dateien liefern die
   * Gesamtsicht (Übergang für ältere Clients, docs/19a Abschnitt 12).
   */
  async sync(p: Principal, fileId: string, stateVector?: Uint8Array): Promise<{ update: Uint8Array; gz?: Uint8Array; stateVector: Uint8Array; baseVersion: number; changed: boolean }> {
    await this.d.access.requireFile(p, fileId, "read");
    return this.serial(fileId, async () => {
      const live = await this.openFile(fileId);
      const meta = { baseVersion: live.baseVersion, changed: live.changed };
      let holder: { full?: { update: Uint8Array; gz: Uint8Array; stateVector: Uint8Array } };
      let ydoc: Y.Doc;
      if (live.kind === "paged") {
        const f = await this.ensureFull(live);
        if (stateVector && Y.decodeStateVector(stateVector).size > 0 && !Y.decodeStateVector(stateVector).has(f.genClient)) {
          throw httpError(409, "Die Datei wird jetzt seitenweise bearbeitet – bitte neu laden");
        }
        holder = f; ydoc = f.work;
      } else { holder = live; ydoc = live.ydoc; }
      if (!stateVector || Y.decodeStateVector(stateVector).size === 0) {
        if (!holder.full) {
          const update = Y.encodeStateAsUpdate(ydoc);
          holder.full = { update, gz: update.length > SYNC_GZIP_MIN ? gzipSync(update) : update, stateVector: Y.encodeStateVector(ydoc) };
        }
        const f = holder.full;
        return { update: f.update, ...(f.update.length > SYNC_GZIP_MIN ? { gz: f.gz } : {}), stateVector: f.stateVector, ...meta };
      }
      return { update: Y.encodeStateAsUpdate(ydoc, stateVector), stateVector: Y.encodeStateVector(ydoc), ...meta };
    });
  }

  /** Update eines Clients anwenden, speichern und an alle anderen verteilen. */
  async push(p: Principal, fileId: string, update: Uint8Array, clientId?: string) {
    await this.d.access.requireFile(p, fileId, "write");
    return this.serial(fileId, async () => {
      const live = await this.openFile(fileId);
      if (live.kind === "paged") return this.pushLegacy(p, live, update, clientId);
      const before = Y.encodeStateVector(live.ydoc);
      try { Y.applyUpdate(live.ydoc, update, "remote"); } catch (e) { throw httpError(400, `Update unlesbar: ${(e as Error).message}`); }
      const applied = Y.encodeStateAsUpdate(live.ydoc, before);
      // Zyklen nach gleichzeitigem Verschieben: dieselbe Reparatur wie in den Clients. Ein neuer Zyklus enthält immer
      // einen Knoten, dessen Eltern sich geändert haben (oder der neu ist) – geprüft wird nur von diesen aus. Nach dem
      // Laden einmal über alle Knoten, falls der gespeicherte Stand noch einen Zyklus enthält.
      const candidates = live.fullCycleCheck ? undefined : live.moved;
      if (findCycles(live.ydoc, candidates).length) repairCycles(live.ydoc, candidates);
      live.fullCycleCheck = false;
      live.moved = new Set();
      const all = Y.encodeStateAsUpdate(live.ydoc, before);
      if (all.length <= 2) return { applied: false }; // nichts Neues (leeres Update hat 2 Byte)
      await this.record(p, fileId, live, all, applied.length === all.length ? update : all, clientId);
      return { applied: true };
    });
  }

  /** älterer Client schreibt in eine seitenweise Datei: über die Gesamtsicht auf Kopf und Seiten verteilen */
  private async pushLegacy(p: Principal, live: PagedLive, update: Uint8Array, clientId?: string) {
    const f = await this.ensureFull(live);
    const r = await this.collect(live, () => {
      f.pushClient = clientId ?? null;
      try { Y.applyUpdate(f.work, update, LEGACY); } catch (e) { throw httpError(400, `Update unlesbar: ${(e as Error).message}`); } finally { f.pushClient = undefined; }
      // Update eines früheren Aufbaus der Gesamtsicht: Abhängigkeiten fehlen, es bliebe wirkungslos
      const store = (f.work as unknown as { store: { pendingStructs: unknown; pendingDs: unknown } }).store;
      if (store.pendingStructs || store.pendingDs) {
        store.pendingStructs = null; store.pendingDs = null;
        throw httpError(409, "Die Datei wird jetzt seitenweise bearbeitet – bitte neu laden");
      }
    });
    this.repairTouched(live, r.touched);
    this.attachNewPages(live);
    this.afterChange(live, r.touched);
    const applied = await this.recordPaged(p, live, r.lists);
    return { applied };
  }

  /** Update speichern, verteilen und den Live-Stand als geändert markieren */
  private async record(p: Principal, fileId: string, live: Live, stored: Uint8Array, sent: Uint8Array, clientId?: string) {
    live.encoded += stored.length;
    await this.d.sql.query("insert into live_updates (file_id, data, user_id, via) values ($1, $2, $3, $4)", [fileId, stored, p.user?.id ?? null, p.via]);
    this.d.hub.emit(fileId, "yupdate", { update: encodeUpdate(sent), clientId: clientId ?? null, by: p.user?.id ?? null });
    // Zeitpunkte für automatische Stände: erste Änderung seit der Version, letzte Änderung, wer zuletzt
    await this.d.sql.query(
      "update live_docs set changed = true, changed_since = coalesce(changed_since, now()), last_change = now(), last_user = coalesce($2, last_user) where file_id = $1",
      [fileId, p.user?.id ?? null]);
    if (!live.changed) {
      live.changed = true;
      this.d.hub.emit(fileId, "livestate", { changed: true, baseVersion: live.baseVersion });
    }
    if (++live.pending >= COMPACT_AFTER) await this.compact(fileId, live);
  }

  /**
   * Änderung auf dem Server (z. B. angenommener Änderungssatz): `fn` ändert das Y.Doc, solange nichts anderes
   * an der Datei läuft; das Ergebnis wird wie ein Client-Update gespeichert und an alle verteilt. Bei seitenweisen
   * Dateien ist das Y.Doc die Gesamtsicht (die Brücke verteilt die Änderungen auf Kopf und Seiten).
   * Rechte prüft der Aufrufer.
   */
  async change<T>(p: Principal, fileId: string, fn: (ydoc: Y.Doc) => T | Promise<T>): Promise<T> {
    return this.serial(fileId, async () => {
      const live = await this.openFile(fileId);
      if (live.kind === "paged") {
        const f = await this.ensureFull(live);
        const r = await this.collect(live, () => fn(f.work));
        this.repairTouched(live, r.touched);
        this.attachNewPages(live);
        this.afterChange(live, r.touched);
        await this.recordPaged(p, live, r.lists);
        this.followAfter(live, r.caps, false);
        return r.result;
      }
      const before = Y.encodeStateVector(live.ydoc);
      const out = await fn(live.ydoc);
      const all = Y.encodeStateAsUpdate(live.ydoc, before);
      if (all.length > 2) await this.record(p, fileId, live, all, all);
      return out;
    });
  }

  /**
   * Änderung mit vorher bekannten Knoten (MCP `propose_changes`, docs/19a 3.6): `plan` rechnet gegen das ganze Dokument
   * und nennt die Knoten, die `write` anfasst (bestehende bzw. Eltern neuer Knoten). Bei seitenweisen Dateien schreibt
   * `write` in ein Arbeits-Doc nur aus Kopf und den Seiten dieser Knoten – ohne Gesamtsicht. `all: true` → Gesamtsicht.
   * `follow: false`: `write` zieht die Instanzen geänderter Komponenten selbst nach (deren Seiten stehen in `nodes`),
   * das Nachziehen über Seiten im Hintergrund entfällt (Bibliotheksübernahme, Strang O1).
   * `read: "head"`: `plan` braucht nur Kopf und Tabellen (Variablen, Sprachen, Datenquellen …) – seitenweise bekommt es
   * dann nur den Kopf statt des ganzen Dokuments (Knoten anderer Seiten fehlen darin).
   * `read: { pagesOf, nodes, pages }`: `plan` braucht nur diese Seiten bzw. Teilbäume samt Hülle (Seitenpaket,
   * `livePackage`, Strang S) – Knoten anderer Seiten fehlen darin; ohne bekannten Änderungsstand das ganze Dokument.
   */
  async changeScoped<S, T>(p: Principal, fileId: string, plan: (doc: MoqliDocument) => { state: S; nodes: Iterable<NodeId>; all?: boolean; follow?: boolean }, write: (ydoc: Y.Doc, doc: MoqliDocument, state: S) => T, opts: { read?: "all" | "head" | LivePackageRequest } = {}): Promise<T> {
    return this.serial(fileId, async () => {
      const live = await this.openFile(fileId);
      if (live.kind !== "paged") {
        const before = Y.encodeStateVector(live.ydoc);
        const doc = fromYDoc(live.ydoc);
        const s = plan(doc);
        const out = write(live.ydoc, doc, s.state);
        const all = Y.encodeStateAsUpdate(live.ydoc, before);
        if (all.length > 2) await this.record(p, fileId, live, all, all);
        return out;
      }
      const read = opts.read;
      const doc = read === "head" ? fromYDoc(live.head.ydoc)
        : read && read !== "all" && !this.viaFull?.has(fileId) ? (await livePackage(this.access(live), await this.ensureIndex(live), read)) ?? await this.documentPaged(live, true)
        : await this.documentPaged(live, true);
      const s = plan(doc);
      if (s.all || this.viaFull?.has(fileId)) {
        const f = await this.ensureFull(live);
        const r = await this.collect(live, () => write(f.work, doc, s.state));
        this.repairTouched(live, r.touched);
        this.attachNewPages(live);
        this.afterChange(live, r.touched);
        await this.recordPaged(p, live, r.lists);
        if (s.follow !== false) this.followAfter(live, r.caps, false);
        return r.result;
      }
      const index = await this.ensureIndex(live);
      const pageOf = (id: NodeId): NodeId | undefined => {
        for (let cur: NodeId | null | undefined = id, i = 0; cur && i < 10_000; i++) {
          const n: Node | undefined = doc.nodes[cur];
          if (!n) return index.pageOf(cur);
          // auch die Seite selbst (neue Ebene direkt auf der Seite: `nodes` nennt die Seite als Elternknoten). Ohne
          // geladenes Seiten-Doc legte die Brücke sonst ein leeres an und die übrigen Ebenen der Seite gingen verloren.
          if (n.type === "page") return cur;
          cur = n.parentId;
        }
        return undefined;
      };
      // genannte Seitenknoten selbst (z. B. Eltern neuer oberster Rahmen) brauchen ihr Seiten-Doc: neue Kinder landen dort
      const pages = new Set<NodeId>();
      // eine Seite selbst unter den Knoten (Eltern neuer Ebenen direkt auf der Seite) wird geladen – sonst legte die
      // Brücke für sie ein neues, leeres Seiten-Doc an und ihr Inhalt fehlte (Stränge O1/O2/Q)
      const known = new Set(this.headPages(live));
      for (const id of s.nodes) { const pg = known.has(id) && !live.deleted.has(id) ? id : pageOf(id); if (pg) pages.add(pg); }
      for (const pg of pages) await this.pageEntry(live, pg);
      const work = new Y.Doc();
      // vorhandene, aber nicht geladene Seiten nie als neue (leere) Seite anlegen: `nodes` hat einen Knoten vergessen
      const existing = new Set(this.headPages(live));
      const missed = new Set<NodeId>();
      const loadPage = (pid: NodeId) => {
        if (existing.has(pid) && !live.pages.has(pid) && !live.deleted.has(pid)) { missed.add(pid); return undefined; }
        return this.bridgePage(live, pid);
      };
      const bridge = new PageDocBridge(work, live.head.ydoc, { mode: "server", inOrigin: FULL_IN, closureOrigin: FULL_IN, loadPage, pageOfNode: (id) => pageOf(id) });
      for (const pg of pages) bridge.addPage(pg, live.pages.get(pg)!.ydoc);
      try {
        const r = await this.collect(live, () => write(work, doc, s.state));
        this.repairTouched(live, r.touched);
        this.attachNewPages(live);
        this.afterChange(live, r.touched);
        await this.recordPaged(p, live, r.lists);
        if (s.follow !== false) this.followAfter(live, r.caps, false);
        if (missed.size) throw httpError(500, `Interner Fehler: Änderung an nicht geladener Seite verworfen (${[...missed].join(", ")})`);
        return r.result;
      } finally { bridge.destroy(); work.destroy(); }
    });
  }

  /**
   * Seitenweise Datei: `write` schreibt direkt in Kopf und die von `plan` genannten Seiten-Docs – ohne Arbeits-Doc und
   * Brücke (Bibliotheksübernahme, `pagedimport.ts`). Nur für Schreibvorgänge, die keine Knoten über Seiten verschieben
   * und keine Seiten anlegen. Liefert `undefined`, wenn die Datei nicht seitenweise ist oder `plan` undefined liefert
   * (dann schreibt der Aufrufer wie bisher, z. B. über `changeScoped`).
   */
  async changePages<S, T>(p: Principal, fileId: string, plan: (doc: MoqliDocument) => { state: S; pages: Iterable<NodeId> } | undefined, write: (t: { head: Y.Doc; page(pageId: NodeId): Y.Doc | undefined }, doc: MoqliDocument, state: S) => T): Promise<{ result: T } | undefined> {
    return this.serial(fileId, async () => {
      const live = await this.openFile(fileId);
      if (live.kind !== "paged") return undefined;
      const doc = await this.documentPaged(live);
      const s = plan(doc);
      if (!s) return undefined;
      for (const pg of s.pages) await this.pageEntry(live, pg);
      const r = await this.collect(live, () => write({ head: live.head.ydoc, page: (pid) => live.pages.get(pid)?.ydoc }, doc, s.state));
      this.repairTouched(live, r.touched);
      this.afterChange(live, r.touched);
      await this.recordPaged(p, live, r.lists);
      return { result: r.result };
    });
  }

  /**
   * Seitenweise Datei: Felder bestehender Knoten direkt in ihren Seiten-Docs schreiben (Strang U, „Felder setzen“ aus der
   * Hülle des Browsers, `livefields.ts`) – ohne Arbeits-Doc, Brücke und ganzes Dokument. Die Seiten kommen aus dem Index;
   * `docOf` liefert das Seiten-Doc eines Knotens (undefined: unbekannt bzw. Seite gelöscht). Instanzen geänderter
   * Komponenten ziehen danach auf allen Seiten nach (auch auf der Seite der Komponente – kein Client hat sie geändert).
   * Liefert `undefined`, wenn die Datei nicht seitenweise ist.
   */
  async changeNodes<T>(p: Principal, fileId: string, ids: Iterable<NodeId>, write: (docOf: (id: NodeId) => Y.Doc | undefined) => T): Promise<{ result: T; pages: NodeId[] } | undefined> {
    return this.serial(fileId, async () => {
      const live = await this.openFile(fileId);
      if (live.kind !== "paged") return undefined;
      const index = await this.ensureIndex(live);
      const pageOf = new Map<NodeId, NodeId>();
      for (const id of ids) { const pg = index.pageOf(id); if (pg && !live.deleted.has(pg)) pageOf.set(id, pg); }
      const pages = [...new Set(pageOf.values())];
      for (const pg of pages) await this.pageEntry(live, pg);
      const r = await this.collect(live, () => write((id) => { const pg = pageOf.get(id); return pg ? live.pages.get(pg)?.ydoc : undefined; }));
      this.repairTouched(live, r.touched);
      this.afterChange(live, r.touched);
      await this.recordPaged(p, live, r.lists);
      this.followAfter(live, r.caps, false);
      // Hüllen von Seiten, die einen geänderten Knoten direkt benutzen (z. B. Musterquelle); Komponenten meldet das Nachziehen
      const users = new Set<NodeId>();
      for (const id of pageOf.keys()) for (const pg of index.usersOf(id).keys()) users.add(pg);
      for (const pg of users) {
        const to = this.closureSubscribers(live, pg);
        if (to.length) this.d.hub.emitTo(fileId, to, "yclosure", { pageId: pg, reload: true });
      }
      return { result: r.result, pages };
    });
  }

  /** Nur Tests: diese Dateien schreiben `changeScoped` über die Gesamtsicht (Vergleich seitenweise == Gesamtsicht) */
  viaFull?: Set<string>;

  private async compact(fileId: string, live: Live) {
    live.encoded = await this.writeBase(fileId, live.ydoc, live.baseVersion, live.changed);
    await this.d.sql.query("delete from live_updates where file_id = $1", [fileId]);
    live.pending = 0;
  }

  /**
   * Live-Stand als neue Version festhalten. `save` legt die Version an und liefert ihre Nummer; solange
   * läuft nichts anderes für die Datei. Danach ist der Live-Stand die Basis der neuen Version. Seitenweise: Kopf und
   * alle Seiten werden zusammengesetzt (Ablageformat v2 schreibt dabei nur geänderte Seiten-Blobs), Grabsteine
   * geräumt und nur Docs mit Updates neu als Basis geschrieben.
   */
  async commit<T extends { version: number }>(p: Principal, fileId: string, save: (doc: MoqliDocument | LiveParts) => Promise<T>, checked = false): Promise<T> {
    // `checked`: Aufrufer hat die Berechtigung geprüft (Zusammenführen bei geschütztem Hauptstand)
    return (await this.enqueueCommit(p, fileId, save, checked, false))!;
  }

  /**
   * Wie `commit`, aber nur, wenn der Live-Stand gegenüber seiner Version tatsächlich geändert ist (automatischer Stand,
   * Release, „Version speichern“ vor Freigaben): sonst keine identische Version, sondern undefined – eine veraltete
   * Markierung „geändert“ in der Datenbank wird dabei bereinigt (Review-Korrekturen Server-Speichern, Befund 2).
   */
  async commitIfChanged<T extends { version: number }>(p: Principal, fileId: string, save: (doc: MoqliDocument | LiveParts) => Promise<T>): Promise<T | undefined> {
    return this.enqueueCommit(p, fileId, save, false, true);
  }

  private async enqueueCommit<T extends { version: number }>(p: Principal, fileId: string, save: (doc: MoqliDocument | LiveParts) => Promise<T>, checked: boolean, ifChanged: boolean): Promise<T | undefined> {
    if (!checked) await this.d.access.requireFile(p, fileId, "write");
    // Festhalten je Datei nacheinander; seitenweise hält nur Zusammensetzen und Abschließen die Warteschlange der Datei.
    // Solange ein Eintrag in `commits` steht, ist die Datei festgehalten (`held`): kein Verdrängen, Ruhen, Entladen.
    const prev = this.commits.get(fileId) ?? Promise.resolve();
    const run = prev.then(() => this.commitNow(fileId, save, ifChanged), () => this.commitNow(fileId, save, ifChanged));
    const tail = run.then(() => {}, () => {});
    this.commits.set(fileId, tail);
    void tail.then(() => {
      if (this.commits.get(fileId) !== tail) return;
      this.commits.delete(fileId);
      // während des Speicherns aufgeschobenes Verdrängen nachholen
      this.evict();
    });
    return run;
  }

  /** Festhalten nacheinander je Datei (`commit`), unabhängig von der Warteschlange der Datei */
  private commits = new Map<string, Promise<void>>();

  /** Pause vor dem nächsten seitenweisen Speichern je Datei (Verwaltung/E2E: `pauseNextSave`) */
  private savePauses = new Map<string, number>();
  /**
   * Verwaltung/Tests: Das nächste seitenweise „Version speichern“ dieser Datei hält nach dem Zusammensetzen `ms` an
   * (höchstens 30 s, einmalig) – so lassen sich Änderungen anderer während des Speicherns nachstellen (E2E T403).
   */
  pauseNextSave(fileId: string, ms: number) {
    if (ms > 0) this.savePauses.set(fileId, Math.min(30_000, ms)); else this.savePauses.delete(fileId);
  }

  /**
   * `fn` in der Warteschlange der Datei, aber erst, wenn kein „Version speichern“ mehr läuft (Entladen, Formatwechsel):
   * ersetzte das den Live-Stand während des Speicherns, fehlten dem Abschluss die neuen Basisstände (Befund 2).
   * Nie aus der Warteschlange der Datei heraus aufrufen (der Abschluss des Speicherns braucht sie).
   */
  private async afterCommits<T>(fileId: string, fn: () => Promise<T>): Promise<T> {
    for (;;) {
      const c = this.commits.get(fileId);
      if (c) { await c; continue; }
      const r = await this.serial(fileId, async () => (this.commits.has(fileId) ? undefined : { v: await fn() }));
      if (r) return r.v;
    }
  }

  private async commitNow<T extends { version: number }>(fileId: string, save: (doc: MoqliDocument | LiveParts) => Promise<T>, ifChanged = false): Promise<T | undefined> {
    const prep = await this.serial(fileId, async () => {
      const live = await this.openFile(fileId);
      if (ifChanged && !live.changed) { await this.markUnchanged(fileId, live.baseVersion); return "unchanged" as const; }
      return live.kind === "paged" ? { live, base: live.baseVersion, ...(await this.commitPagedPrepare(live)) } : undefined;
    });
    if (prep === "unchanged") return undefined;
    if (prep) {
      // Basis des Live-Stands folgt der neuen Version in derselben Transaktion wie die Version selbst (Befund 3)
      markLiveCommit(prep.doc, prep.base);
      const pause = this.savePauses.get(fileId);
      if (pause) { this.savePauses.delete(fileId); await new Promise((r) => setTimeout(r, pause)); }
      // Speichern (Diff, Ablage, Vorschau; 100k ≈ 10 s) ohne die Warteschlange: Bearbeiten läuft weiter (Strang AE)
      let out: T;
      try {
        out = await save(prep.doc);
      } catch (e) {
        await this.serial(fileId, () => this.commitPagedFailed(prep.live, prep.base))
          .catch((err: unknown) => this.d.log?.(`Live-Stand nach abgebrochenem Speichern nicht nachgeführt (${fileId})`, err));
        throw e;
      }
      return this.serial(fileId, () => this.commitPagedFinish(prep.live, prep.rev, prep.base, out));
    }
    return this.serial(fileId, async () => {
      const live = await this.openFile(fileId);
      if (live.kind === "paged") throw httpError(409, "Die Datei wurde während des Speicherns auf seitenweises Bearbeiten umgestellt. Bitte die Version noch einmal speichern.");
      if (ifChanged && !live.changed) { await this.markUnchanged(fileId, live.baseVersion); return undefined; }
      const out = await save(fromYDoc(live.ydoc));
      live.baseVersion = out.version;
      live.changed = false;
      await this.compact(fileId, live);
      this.d.hub.emit(fileId, "livestate", { changed: false, baseVersion: live.baseVersion });
      return out;
    });
  }

  /** Live-Stand gleicht seiner Version: veraltete Markierung „geändert“ in der Datenbank bereinigen */
  private async markUnchanged(fileId: string, baseVersion: number) {
    await this.d.sql.query("update live_docs set changed = false, changed_since = null where file_id = $1 and base_version = $2 and changed", [fileId, baseVersion]);
  }

  /** Teile statt zusammengesetztem Dokument an „Version speichern“ (Strang AF) */
  private get saveParts() { return this.d.saveParts ?? !/^(0|false|no|nein|off|aus)$/i.test((process.env["MOQLI_SAVE_WORKER"] ?? "").trim()); }

  /**
   * Festhalten, Teil 1 (in der Warteschlange): Dokument zusammensetzen und Stand merken. Seitenweise mit Ablage v2:
   * nur die Teile (`liveParts`) – zusammengesetzt wird im Speicher-Worker, der Hauptthread liest geladene Seiten in
   * Portionen (Strang AF).
   */
  private async commitPagedPrepare(live: PagedLive): Promise<{ doc: MoqliDocument | LiveParts; rev: number }> {
    // Seiten mit Änderungen (neue Basis, Grabsteine räumen) laden; unveränderte liest assembleLean aus der Ablage
    const stored = await storedPages(this.access(live));
    let doc: MoqliDocument | LiveParts;
    if (stored) {
      for (const p of this.headPages(live)) if (live.dirtyPages!.has(p) || !stored.byId.has(p)) await this.pageEntry(live, p);
      doc = this.saveParts ? await liveParts(this.access(live), stored) : await assembleLean(this.access(live), stored);
    } else doc = await this.joined(live);
    return { doc, rev: live.rev };
  }

  /**
   * Speichern gescheitert (`save` warf): Wurde die Version dennoch angelegt (Fehler danach, z. B. beim Melden), steht
   * die Basis in der Datenbank schon auf der neuen Version (`addVersion`, Befund 3) – der Live-Stand im Speicher folgt
   * ihr dann, bleibt geändert und behält Updates und die Liste geänderter Seiten (Obermenge).
   */
  private async commitPagedFailed(live: PagedLive, base: number) {
    if (this.loaded.get(live.fileId) !== live || live.baseVersion !== base) return;
    const row = await this.d.sql.one<{ base_version: number }>("select base_version from live_docs where file_id = $1", [live.fileId]);
    if (!row || row.base_version === base) return;
    live.baseVersion = row.base_version;
    live.changed = true;
    await this.saveDirty(live);
    this.d.hub.emit(live.fileId, "livestate", { changed: true, baseVersion: live.baseVersion });
  }

  /**
   * Festhalten, Teil 2 (in der Warteschlange, nach dem Speichern): Basis auf die neue Version setzen. Kamen während
   * des Speicherns Änderungen dazu, bleibt der Live-Stand gegenüber der neuen Version geändert: Updates und die Liste
   * geänderter Seiten bleiben (Obermenge, unveränderte Seiten gleichen der neuen Version), Grabsteine und neue Basisstände
   * folgen beim nächsten Festhalten. `base`: Version, auf der der gespeicherte Stand beruhte.
   */
  private async commitPagedFinish<T extends { version: number }>(live: PagedLive, rev: number, base: number, out: T): Promise<T> {
    const fileId = live.fileId;
    if (this.loaded.get(fileId) !== live) {
      // inzwischen ersetzt (durch das Festhalten eigentlich ausgeschlossen) bzw. zurückgesetzt: Abgelegtes beruht auf
      // `base` und enthält alles Gespeicherte – Basis nachführen und geändert lassen (sonst verwürfe das nächste Laden
      // die Updates als Stand einer früheren Version). Zurückgesetzt (neue Version hochgeladen): keine Zeile mehr.
      await this.d.sql.query("update live_docs set base_version = $2, changed = true, changed_since = coalesce(changed_since, now()), updated_at = now() where file_id = $1 and base_version = $3", [fileId, out.version, base]);
      const cur = this.loaded.get(fileId);
      if (cur && cur.baseVersion === base) {
        cur.baseVersion = out.version;
        cur.changed = true;
        if (cur.kind === "paged") await this.saveDirty(cur);
        this.d.hub.emit(fileId, "livestate", { changed: true, baseVersion: cur.baseVersion });
      }
      return out;
    }
    if (live.rev !== rev) {
      live.baseVersion = out.version;
      live.changed = true;
      await this.d.sql.query("update live_docs set base_version = $2, changed = true, updated_at = now(), paged = 1 where file_id = $1", [fileId, live.baseVersion]);
      await this.saveDirty(live);
      this.d.hub.emit(fileId, "livestate", { changed: true, baseVersion: live.baseVersion });
      return out;
    }
    live.baseVersion = out.version;
    live.changed = false;
    // Grabsteine räumen (spätestens hier, docs/19a 4.1) – als Update an die Abonnenten, dann neue Basisstände
    const r = await this.collect(live, () => { for (const e of live.pages.values()) if (movedMap(e.ydoc).size) purgeMoved(e.ydoc); });
    for (const [e, us] of r.lists) this.d.hub.emitTo(fileId, this.subscribers(live, e.docId), "ydoc", { docId: e.docId, update: encodeUpdate(Y.mergeUpdates(us)), clientId: null, by: null });
    // nur Updates der Docs löschen, deren Basisstand hier neu geschrieben wird (und gelöschter Seiten): ein Doc, das nicht
    // geladen ist, behält Basisstand + Updates (Befund 1: früher gingen dessen Updates mit denen der ganzen Datei)
    const rebased: DocId[] = [];
    for (const e of [live.head, ...live.pages.values()]) if (e.pending > 0 || r.lists.has(e)) {
      e.encoded = (await this.rebaseOffMain(live, e, r.lists.get(e) ?? [])) ?? await this.writeDocBase(fileId, e.docId, e.ydoc);
      e.pending = 0;
      rebased.push(e.docId);
    }
    // gelöschte Seiten endgültig entfernen
    for (const pid of live.deleted) { const e = live.pages.get(pid); e?.ydoc.destroy(); live.pages.delete(pid); live.index?.removePage(pid); rebased.push(pageDocId(pid)); }
    live.deleted.clear();
    for (const k of [...live.ops.keys()]) if (live.ops.get(k)!.inverse.kind === "restore-page") live.ops.delete(k);
    await forgetRestoreOps(this.blobs, fileId).catch((e: unknown) => this.d.log?.(`Abgelegte Umkehrungen „Seite löschen“ nicht verworfen (${fileId})`, e));
    await this.d.sql.tx(async (tx) => {
      if (rebased.length) await tx.query("delete from live_updates where file_id = $1 and doc_id = any($2::text[])", [fileId, rebased]);
      await tx.query("update live_docs set base_version = $2, changed = false, changed_since = null, updated_at = now(), paged = 1 where file_id = $1", [fileId, live.baseVersion]);
    });
    live.dirtyPages = new Set();
    await this.saveDirty(live);
    // alle Seiten gleichen jetzt dem gespeicherten Stand: Abbilder werden nicht mehr gebraucht (Strang AC)
    this.dropSnapshot(fileId, undefined);
    await this.ensureIndex(live);
    await this.saveIndex(live);
    this.d.hub.emit(fileId, "livestate", { changed: false, baseVersion: live.baseVersion });
    return out;
  }

  /** Aktueller Live-Stand als Y.Doc (für „Version speichern“, Export, Agenten); seitenweise: die Gesamtsicht. */
  async snapshot(fileId: string): Promise<{ ydoc: Y.Doc; baseVersion: number; rev: number }> {
    return this.serial(fileId, async () => {
      const l = await this.openFile(fileId);
      if (l.kind === "paged") { const f = await this.ensureFull(l); return { ydoc: f.work, baseVersion: l.baseVersion, rev: f.rev }; }
      return { ydoc: l.ydoc, baseVersion: l.baseVersion, rev: l.rev };
    });
  }

  private docMemo = new WeakMap<object, { rev: number; doc: MoqliDocument }>();
  /** seitenweise: nur schwach gemerkt – das zusammengesetzte Dokument bleibt nicht dauerhaft im Speicher */
  private pagedMemo = new WeakMap<object, { rev: number; ref: WeakRef<MoqliDocument> }>();

  /** `shareSaved`: gespeicherten Stand bei Bedarf laden und dessen Knoten teilen (sonst nur, wenn schon geladen) */
  private async documentPaged(live: PagedLive, shareSaved = false): Promise<MoqliDocument> {
    const hit = this.pagedMemo.get(live);
    const kept = hit?.rev === live.rev ? hit.ref.deref() : undefined;
    if (kept) return kept;
    const a = this.access(live);
    const doc = await assembleLean(a, await storedPages(a, { load: shareSaved }));
    this.pagedMemo.set(live, { rev: live.rev, ref: new WeakRef(doc) });
    return doc;
  }

  /**
   * Aktueller Live-Stand als Dokument (nur lesen; gemerkt bis zur nächsten Änderung). Seitenweise ohne Gesamtsicht und
   * ohne dafür Seiten-Docs zu laden: Kopf plus Seiten (unveränderte aus der Ablage, livepages.ts), nur schwach gemerkt
   * (`transient`). `key` ist für Merkspeicher je Stand (gleiches Objekt = gleiche Datei-Instanz). Abfragen, die nur
   * wenige Knoten brauchen, nehmen besser `filteredDocument` bzw. `mapPages`. `shareSaved`: unveränderte Seiten aus dem
   * gespeicherten Stand des DocumentService nehmen und ihn dafür bei Bedarf laden (Agenten-Lesen, Planen); ohne nur,
   * wenn er schon geladen ist (Massenabfragen über viele Dateien sollen ihn nicht in den Merkspeicher holen).
   */
  async document(fileId: string, opts: { shareSaved?: boolean } = {}): Promise<{ doc: MoqliDocument; rev: number; key: object; transient?: boolean }> {
    return this.serial(fileId, async () => {
      const l = await this.openFile(fileId);
      if (l.kind === "paged") return { doc: await this.documentPaged(l, !!opts.shareSaved), rev: l.rev, key: l, transient: true };
      const hit = this.docMemo.get(l.ydoc);
      if (hit?.rev === l.rev) return { doc: hit.doc, rev: l.rev, key: l.ydoc };
      const doc = fromYDoc(l.ydoc);
      this.docMemo.set(l.ydoc, { rev: l.rev, doc });
      return { doc, rev: l.rev, key: l.ydoc };
    });
  }

  /**
   * Seiten, die unverändert dem gespeicherten Stand (Ablage v2) gleichen, samt dessen Manifest und Standmarke wie in
   * `document()` – zum seitenweisen Kopieren (Branch bzw. Ableitung anlegen, Strang X). undefined: nicht seitenweise
   * bzw. Änderungsstand unbekannt.
   */
  async storedState(fileId: string): Promise<{ rev: number; key: object; m: import("./storagev2.ts").ManifestV2; clean: Set<NodeId> } | undefined> {
    return this.serial(fileId, async () => {
      const l = await this.openFile(fileId);
      if (l.kind !== "paged") return undefined;
      const stored = await storedPages(this.access(l));
      if (!stored) return undefined;
      return { rev: l.rev, key: l, m: stored.m, clean: new Set(this.headPages(l).filter((p) => isStoredClean(l, stored, p))) };
    });
  }

  /** Standmarke wie in `document()` (`key`, `rev`), ohne das Dokument zusammenzusetzen (get_dump, Strang O1) */
  async revision(fileId: string): Promise<{ rev: number; key: object }> {
    return this.serial(fileId, async () => { const l = await this.openFile(fileId); return { rev: l.rev, key: l.kind === "paged" ? l : l.ydoc }; });
  }

  /**
   * Kopf plus nur die Knoten, für die `keep` gilt (Schriften, Code-Links, Tokens): seitenweise Seite für Seite gelesen,
   * ohne Seiten-Docs zu laden; sonst aus `document()`. Ergebnis wie `document()` mit gefilterten Knoten (Kopfknoten
   * – Wurzel, Seiten, Knoten außerhalb von Seiten – bleiben immer). `key` benennt den Filter: Ergebnisse unveränderter
   * Seiten werden dann je Version gemerkt (nur für Filter mit wenigen Treffern).
   */
  async filteredDocument(fileId: string, keep: (n: Node) => boolean, key?: string): Promise<MoqliDocument> {
    const paged = await this.serial(fileId, async () => (await this.openFile(fileId)).kind === "paged");
    if (!paged) {
      const { doc } = await this.document(fileId);
      const head = headNodeIds(doc);
      return { ...doc, nodes: Object.fromEntries(Object.entries(doc.nodes).filter(([id, n]) => head.has(id) || keep(n))) };
    }
    return this.serial(fileId, async () => filteredLean(this.access(await this.openPaged(fileId)), keep, key));
  }

  /**
   * Seitenpaket des Live-Stands (Seiten bzw. Teilbäume samt Hülle, livepages.ts `livePackage`), ohne das ganze Dokument
   * zusammenzusetzen. undefined: Datei nicht seitenweise bzw. Änderungsstand unbekannt – dann `document()` nehmen.
   */
  async packageDocument(fileId: string, req: LivePackageRequest): Promise<{ doc: PartialDocument; rev: number; key: object } | undefined> {
    return this.serial(fileId, async () => {
      const l = await this.openFile(fileId);
      if (l.kind !== "paged") return undefined;
      const doc = await livePackage(this.access(l), await this.ensureIndex(l), req);
      return doc && { doc, rev: l.rev, key: l };
    });
  }

  /**
   * Nur der Kopf des Live-Stands (Wurzel, Seitenknoten, Knoten außerhalb von Seiten, alle Tabellen wie Variablen,
   * Stile, Sprachen) – für Abfragen, die keine Seite brauchen (get_variables, Strang AC). undefined: Datei nicht
   * seitenweise (dann `document()` nehmen).
   */
  async headDocument(fileId: string): Promise<MoqliDocument | undefined> {
    return this.serial(fileId, async () => { const l = await this.openFile(fileId); return l.kind === "paged" ? fromYDoc(l.head.ydoc) : undefined; });
  }

  /**
   * Kopf und Knotenzahl je Seite seitenweiser Live-Stände ohne Paket (livepages.ts `livePageCounts`, Strang AJ:
   * `get_dump` der ganzen Datei). undefined: nicht seitenweise, über das ganze Dokument geschaltet oder Stand unbekannt.
   */
  async pageCounts(fileId: string): Promise<{ head: MoqliDocument; counts: Map<NodeId, number> } | undefined> {
    if (this.viaFull?.has(fileId) || !(await this.readyPaged(fileId))) return undefined;
    return this.serial(fileId, async () => {
      const l = await this.openFile(fileId);
      return l.kind === "paged" ? livePageCounts(this.access(l)) : undefined;
    });
  }

  /**
   * Lässt sich der Live-Stand für einen Lesepfad billig öffnen? Geladen oder ein aktueller seitenweiser Stand liegt in der
   * Ablage. Sonst würde reines Lesen den Live-Stand anlegen bzw. die Datei aufteilen (≈ 9 s bei 100k, Review 28.11.2026,
   * wie beim Schriftenbericht in Strang AE) – dann nimmt der Aufrufer den gespeicherten Stand.
   */
  private async readyPaged(fileId: string): Promise<boolean> {
    const l = this.loaded.get(fileId);
    if (l) return l.kind === "paged";
    const meta = await this.d.files.get(fileId);
    if (!meta) return false;
    const row = await this.d.sql.one<{ base_version: number; paged: number | null }>("select base_version, paged from live_docs where file_id = $1", [fileId]);
    return !!row?.paged && row.base_version === meta.version && (await this.wantPaged(fileId, meta));
  }

  /**
   * Einzelne Knoten seitenweiser Live-Stände ohne Paket (livepages.ts `liveNodes`, Strang AC: Namen von Zielen auf
   * anderen Seiten). undefined: nicht seitenweise, über das ganze Dokument geschaltet oder Stand unbekannt.
   */
  async nodesById(fileId: string, ids: NodeId[]): Promise<Map<NodeId, Node> | undefined> {
    if (this.viaFull?.has(fileId) || !(await this.readyPaged(fileId))) return undefined;
    return this.serial(fileId, async () => {
      const l = await this.openFile(fileId);
      return l.kind === "paged" ? liveNodes(this.access(l), await this.ensureIndex(l), ids) : undefined;
    });
  }

  /**
   * `fn` je Seite (Kopf-Reihenfolge) über ihren Inhalt, ohne Seiten-Docs zu laden; die Seite wird danach nicht gehalten.
   * Dazu der Kopf (Wurzel, Seiten, Knoten außerhalb von Seiten, Tabellen). Nur seitenweise Dateien – sonst undefined (dann `document()` nehmen). Mit `key` werden Ergebnisse unveränderter
   * Seiten je Version gemerkt (nur kleine Ergebnisse). Jede Seite ist in sich stimmig; zwischen den Seiten können
   * Änderungen anderer eintreffen.
   */
  async mapPages<T>(fileId: string, key: string | undefined, fn: (page: PageContent) => T, only?: (page: Node) => boolean): Promise<{ head: MoqliDocument; pages: T[] } | undefined> {
    const start = await this.serial(fileId, async () => { const l = await this.openFile(fileId); return l.kind === "paged" ? { pages: this.headPages(l), head: fromYDoc(l.head.ydoc) } : undefined; });
    if (!start) return undefined;
    const { head } = start;
    // `only`: nur diese Seiten lesen (z. B. ohne interne Bibliotheksseiten)
    const pages = only ? start.pages.filter((pid) => { const n = head.nodes[pid]; return !n || only(n); }) : start.pages;
    const out: T[] = [];
    for (const pid of pages) {
      const r = await this.serial(fileId, async () => {
        const live = await this.openPaged(fileId);
        if (!nodesMap(live.head.ydoc).has(pid)) return undefined;
        // unveränderte Seiten erst nach der Warteschlange lesen (livepages.ts `mapPageDeferred`)
        return { run: await mapPageDeferred(this.access(live), await storedPages(this.access(live)), pid, key, fn) };
      });
      if (r) out.push(await r.run());
    }
    return { head, pages: out };
  }

  /** Nach dem Hochladen einer neuen Version oder dem Löschen: Live-Stand verwerfen. */
  async reset(fileId: string) {
    await this.serial(fileId, async () => {
      const l = this.loaded.get(fileId);
      if (l?.kind === "paged") this.dropFull(l);
      this.docs.delete(fileId);
      this.loaded.delete(fileId);
      await this.d.sql.query("delete from live_updates where file_id = $1", [fileId]);
      await this.d.sql.query("delete from live_docs where file_id = $1", [fileId]);
      await this.blobs.removePrefix(liveDir(fileId));
      this.before.forget(fileId);
      this.d.hub.emit(fileId, "livestate", { reset: true, changed: false });
    });
    this.prepareLater(fileId);
  }

  /**
   * Dateien, deren Live-Stand automatisch als Version gespeichert werden soll: Änderungen seit `idleMs` ruhend
   * oder seit `maxMs` ungespeichert (bei Dauerbetrieb). Liefert die zuletzt bearbeitende Person mit.
   */
  async dueForAutosave(idleMs: number, maxMs: number): Promise<{ fileId: string; userId: string }[]> {
    const rows = await this.d.sql.query<{ file_id: string; last_user: string }>(
      `select file_id, last_user from live_docs where changed and last_user is not null
         and (last_change <= now() - make_interval(secs => $1) or changed_since <= now() - make_interval(secs => $2))`,
      [idleMs / 1000, maxMs / 1000]);
    return rows.map((r) => ({ fileId: r.file_id, userId: r.last_user }));
  }

  /** Automatischen Stand bis zur nächsten Änderung aussetzen */
  async skipAutosave(fileId: string) {
    await this.d.sql.query("update live_docs set last_user = null where file_id = $1", [fileId]);
  }

  /** Gibt es Änderungen seit der Version? */
  async dirty(fileId: string) {
    const r = await this.d.sql.one<{ changed: boolean }>("select changed from live_docs where file_id = $1", [fileId]);
    return r?.changed ?? false;
  }

  // ---------- seitenweise: Abgleich je Doc ----------

  /** Format und Seitenliste (öffnet den Live-Stand; wandelt bei Bedarf um) */
  async info(p: Principal, fileId: string): Promise<LiveInfo> {
    await this.d.access.requireFile(p, fileId, "read");
    return this.serial(fileId, async () => {
      const live = await this.openFile(fileId);
      if (live.kind !== "paged") return { paged: 0, baseVersion: live.baseVersion, changed: live.changed, pages: [] };
      const hn = nodesMap(live.head.ydoc), stats = pageStatsMap(live.head.ydoc);
      return {
        paged: 1, ...(compactPagesOf(live.head.ydoc) ? { compactPages: 1 as const } : {}), viewPatches: 1, baseVersion: live.baseVersion, changed: live.changed,
        pages: this.headPages(live).map((id) => { const m = hn.get(id)!; return { id, name: (m.get("name") as string) ?? "", internal: !!m.get("internal"), nodes: stats.get(id)?.nodes ?? 0 }; }),
      };
    });
  }

  /** Schalter je Datei (null = automatisch): wandelt den Live-Stand sofort um; verbundene Clients laden neu */
  async setFormat(p: Principal, fileId: string, pageDocs: boolean | null): Promise<LiveInfo> {
    await this.d.access.requireFile(p, fileId, "write");
    await this.d.sql.query("update files set page_docs = $2 where id = $1", [fileId, pageDocs]);
    await this.afterCommits(fileId, async () => {
      const l = this.loaded.get(fileId);
      if (l?.kind === "paged") this.dropFull(l);
      this.docs.delete(fileId);
      this.loaded.delete(fileId);
      await this.openFile(fileId);
    });
    return this.info(p, fileId);
  }

  /** fehlende Updates eines Docs */
  async syncDoc(p: Principal, fileId: string, docId: DocId, stateVector?: Uint8Array, formats?: ClientFormats): Promise<{ update: Uint8Array; gz?: Uint8Array; size?: number; stateVector: Uint8Array; baseVersion: number; changed: boolean }> {
    await this.d.access.requireFile(p, fileId, "read");
    return this.serial(fileId, async () => {
      const live = await this.openPaged(fileId);
      const meta = { baseVersion: live.baseVersion, changed: live.changed };
      // nicht geladene Seite: aus der ruhenden Form antworten, ohne das Y.Doc aufzubauen (Strang G)
      const pid = pageOfDocId(docId);
      let d = pid && !live.pages.has(pid) ? await this.dormantOf(live, pid) : undefined;
      if (d?.merging) await d.merging;
      if (d?.broken) d = undefined;
      if (d) {
        if (formats && !formats.compact && d.compact) throw formatChanged();
        if (formats && stateVector && await this.before.staleStateVector(fileId, docId, d.sv, stateVector)) throw formatChanged();
        // Object.assign statt Spread: `update` ist ein Getter, der erst bei Bedarf entpackt
        const out = Object.assign(await dormantSync(d, stateVector, () => this.dormantBase(live, pid!, d), this.workers, SYNC_GZIP_MIN), meta);
        // Browser hängt eine große Seite zum Bearbeiten an (voller Stand): Seiten-Doc und Index gleich danach laden
        if (formats?.compact && (!stateVector || Y.decodeStateVector(stateVector).size === 0) && d.size >= attachPreload.minBytes) this.preloadForEdit(fileId, pid!);
        return out;
      }
      const e = await this.entryOf(live, docId);
      requireFormat(e.ydoc, formats);
      // Stand eines Tabs von vor einem Formatwechsel: nicht mischen, sondern neu laden lassen (Strang Z)
      if (formats && stateVector && await this.before.staleStateVector(fileId, docId, Y.encodeStateVector(e.ydoc), stateVector)) throw formatChanged();
      if (!stateVector || Y.decodeStateVector(stateVector).size === 0) {
        // große Seite: voller Stand = Basisstand + Updates (im Worker verschmolzen) statt Kodieren und Packen im
        // Hauptthread (Bibliothek 100k: 1,7 s Blockade); nur wenn alle Änderungen gespeichert sind
        if (!e.full && pid && e.encoded >= (this.d.offload?.minRaw ?? OFFLOAD_MIN_RAW) && !live.stray?.has(e)) {
          const f = await this.storedFull(live, e).catch((err: unknown) => { this.d.log?.(`Voller Stand nicht aus der Ablage (${fileId} ${docId})`, err); return undefined; });
          if (f) return Object.assign(f, meta);
        }
        if (!e.full) {
          const update = Y.encodeStateAsUpdate(e.ydoc);
          e.full = { update, gz: update.length > SYNC_GZIP_MIN ? gzipSync(update) : update, stateVector: Y.encodeStateVector(e.ydoc) };
        }
        const f = e.full;
        return { update: f.update, ...(f.update.length > SYNC_GZIP_MIN ? { gz: f.gz } : {}), stateVector: f.stateVector, ...meta };
      }
      return { update: Y.encodeStateAsUpdate(e.ydoc, stateVector), stateVector: Y.encodeStateVector(e.ydoc), ...meta };
    });
  }

  /** Warteschlange der Vorbereitung (`livePrepare`) über alle Dateien */
  private prepareChain: Promise<void> = Promise.resolve();
  private preparing = new Set<string>();
  private closed = false;
  /** Beim Beenden: keine Vorbereitung mehr anstoßen */
  close() { this.closed = true; }

  /** Große Datei im Hintergrund vorbereiten (siehe `livePrepare`); still, wenn nichts zu tun ist */
  prepareLater(fileId: string) {
    if (!livePrepare.on || this.closed || this.preparing.has(fileId)) return;
    this.preparing.add(fileId);
    this.prepareChain = this.prepareChain.then(async () => {
      await new Promise((r) => setTimeout(r, livePrepare.delayMs).unref?.());
      try {
        if (this.closed || this.loaded.has(fileId)) return;
        const meta = await this.d.files.get(fileId);
        if (!meta || meta.deletedAt || !(await this.wantPaged(fileId, meta))) return;
        const row = await this.d.sql.one<{ base_version: number; paged: number | null }>("select base_version, paged from live_docs where file_id = $1", [fileId]);
        // schon aufgeteilt: nur noch das Format prüfen (Kopf lesen); passt es nicht, stellt das Öffnen um (Strang AF)
        const stale = !!row?.paged && row.base_version === meta.version;
        if (stale && !(await this.needsResplit(fileId))) return;
        await this.serial(fileId, async () => { await this.openFile(fileId); });
        livePrepare.done++;
        if (stale) livePrepare.converted++;
        if (!this.closed && this.d.hub.connections(fileId) === 0 && !this.held(fileId)) await this.unload(fileId);
      } catch (e) {
        if (!this.closed) this.d.log?.(`Datei nicht vorbereitet (${fileId})`, e);
      } finally { this.preparing.delete(fileId); }
    });
  }

  /** Vorbereitungen abwarten (Tests, Messungen) */
  async prepared() { await this.prepareChain; }

  /**
   * Muss der abgelegte seitenweise Stand beim Öffnen neu aufgeteilt werden (älteres Knotenformat bzw. Modellversion,
   * wie `loadPaged`)? Liest nur den Kopf (klein; groß im Worker), nicht die Seiten.
   */
  private async needsResplit(fileId: string): Promise<boolean> {
    const h = await this.readDoc(fileId, HEAD_DOC);
    if (!h) return false;
    try {
      const oldModel = ((metaMap(h.ydoc).get("modelVersion") as number | undefined) ?? 0) < MODEL_VERSION;
      return oldModel || compactPagesOf(h.ydoc) !== this.compactFor(fileId);
    } finally { h.ydoc.destroy(); }
  }

  /** Nach dem Serverstart (Hintergrund, `livePrepare`): Stände im falschen Format nacheinander umstellen */
  prepareAfterStart() {
    if (!livePrepare.on || this.closed) return;
    setTimeout(() => { void this.sweepFormats().catch((e: unknown) => this.d.log?.("Formatprüfung der Live-Stände fehlgeschlagen", e)); }, livePrepare.startDelayMs).unref?.();
  }

  /**
   * Alle seitenweisen Live-Stände der aktuellen Version prüfen (nur der Kopf) und, was im falschen Format liegt, über
   * `prepareLater` umstellen – gedrosselt: Pause je Prüfung, nach jeder Umstellung erst weiter, wenn sie fertig ist.
   * Geladene Dateien stellt ohnehin ihr Öffnen um. Liefert die Zahl der angestoßenen Umstellungen.
   */
  async sweepFormats(): Promise<number> {
    if (!livePrepare.on) return 0;
    const rows = await this.d.sql.query<{ file_id: string }>(
      `select d.file_id from live_docs d join files f on f.id = d.file_id
        where d.paged is not null and d.base_version = f.version and f.deleted_at is null order by d.updated_at desc`, []);
    let n = 0;
    for (const { file_id: id } of rows) {
      if (this.closed) break;
      if (livePrepare.checkPauseMs) await new Promise((r) => setTimeout(r, livePrepare.checkPauseMs).unref?.());
      if (this.loaded.has(id) || this.preparing.has(id)) continue;
      if (!(await this.needsResplit(id).catch(() => false))) continue;
      this.prepareLater(id);
      n++;
      await this.prepareChain;
    }
    return n;
  }

  /**
   * Vorladen nach dem Anhängen einer großen Seite (Strang AC): Der Browser lädt ein Seiten-Doc erst, wenn Bearbeiten
   * wahrscheinlich ist (Auswahl, Werkzeug). Ruht die Seite auf dem Server, baute bisher erst die erste Änderung ihr
   * Y.Doc auf (Bibliotheksseite 70k: 0,5–1,5 s, unter Last mehr) und lud den Index – so lange wartete die Antwort. Jetzt
   * geschieht das (samt voller Zyklenprüfung) in der Reihe je Datei direkt nach der Antwort auf das Anhängen; die Seite ruht nach
   * `MOQLI_PAGE_IDLE_S` ohne Zugriff wieder. Aus mit `MOQLI_ATTACH_PRELOAD=0`.
   */
  private preloadForEdit(fileId: string, pageId: NodeId) {
    if (!attachPreload.on) return;
    void this.serial(fileId, async () => {
      const live = this.loaded.get(fileId);
      if (live?.kind !== "paged" || live.pages.has(pageId) || live.deleted.has(pageId)) return;
      await this.ensureIndex(live);
      if (this.loaded.get(fileId) !== live || live.pages.has(pageId) || live.deleted.has(pageId)) return;
      const e = await this.pageEntry(live, pageId);
      // volle Zyklenprüfung der Seite gleich hier statt beim ersten Schreiben (70k: ≈ 80 ms, unter Last mehr); nur
      // lesend – findet sie einen Zyklus, repariert ihn wie bisher das erste Schreiben. Spätere Änderungen prüft die
      // Einzelprüfung über `moved`.
      if (e.fullCycleCheck && !findCycles(e.ydoc).length) e.fullCycleCheck = false;
      attachPreload.loaded++;
    }).catch((e: unknown) => this.d.log?.(`Seite nicht vorgeladen (${fileId} ${pageId})`, e));
  }

  /** Index vor dem Schreiben eines Seiten-Docs laden (Strang AC); Tests schalten es ab, um Schreiben ohne Index zu prüfen */
  indexBeforeWrite = true;

  /**
   * Client-Update eines Docs: anwenden, späte Änderungen an verschobenen Knoten weiterleiten, Zyklen der Seite
   * reparieren, Index und Seitenzähler nachführen, in einer DB-Transaktion speichern, an die Abonnenten verteilen.
   * Ändert sich eine Hauptkomponente, ziehen ihre Instanzen auf anderen Seiten im Hintergrund nach (3.3).
   */
  async pushDoc(p: Principal, fileId: string, docId: DocId, update: Uint8Array, clientId?: string, formats?: ClientFormats) {
    await this.d.access.requireFile(p, fileId, "write");
    // Index noch nicht geladen: nötige Abbilder außerhalb der Reihe vorbereiten (wie `closure`)
    if (pageOfDocId(docId) && this.indexBeforeWrite) await this.warmIndex(fileId);
    return this.serial(fileId, async () => {
      const live = await this.openPaged(fileId);
      // Index VOR dem Schreiben laden (Strang AC): danach führt `afterChange` nur die geänderten Knoten nach. Sonst lud
      // das erste Nachziehen den Index mit der gerade geänderten Seite als „veraltet“ und las sie dafür ganz
      // (Bibliotheksseite 70k: ≈ 1 s Blockade, die nächste Anfrage wartete)
      if (pageOfDocId(docId) && this.indexBeforeWrite) await this.ensureIndex(live);
      const entry = await this.entryOf(live, docId);
      // Update eines Tabs mit dem Stand von vor einem Formatwechsel: über den Vorstand übersetzen (Strang Z, liveformat.ts)
      let translate: ((target: Y.Doc, origin: unknown) => boolean) | undefined;
      if (await this.before.info(fileId)) {
        let stale = false;
        try { stale = isStaleUpdate(entry.ydoc, update); } catch (e) { throw httpError(400, `Update unlesbar: ${(e as Error).message}`); }
        if (stale) translate = await this.before.prepare(fileId, docId, update);
      }
      if (!translate) requireFormat(entry.ydoc, formats);
      const pageId = pageOfDocId(docId);
      let comps: Record<NodeId, Node> = {};
      const r = await this.collect(live, async () => {
        let cap: ReturnType<typeof captureChanges>;
        try {
          cap = captureChanges(entry.ydoc, () => {
            if (!translate) Y.applyUpdate(entry.ydoc, update, "remote");
            else if (!translate(entry.ydoc, "remote")) throw formatChanged();
          });
        } catch (e) {
          if ((e as { code?: string }).code === FORMAT_CHANGED_CODE) throw e;
          throw httpError(400, `Update unlesbar: ${(e as Error).message}`);
        }
        if (translate) this.d.log?.(`Veraltetes Update übersetzt (${fileId} ${docId}, Stand von vor dem Formatwechsel)`);
        if (!pageId) { if (findCycles(entry.ydoc, entry.moved).length) repairCycles(entry.ydoc, entry.moved); entry.moved = new Set(); return; }
        // Ziele verschobener Knoten laden, dann späte Änderungen weiterleiten (docs/19a 4.1)
        const moved = movedMap(entry.ydoc), nodes = nodesMap(entry.ydoc);
        const targets = new Set<NodeId>();
        for (const id of cap.changes.keys()) {
          const mk = moved.get(id);
          if (mk) targets.add(mk.to);
          const par = nodes.get(id)?.get("parentId") as NodeId | undefined;
          const pm = par ? moved.get(par) : undefined;
          if (pm) targets.add(pm.to);
        }
        for (const t of targets) { try { await this.pageEntry(live, t); } catch { /* Ziel gelöscht */ } }
        if (moved.size) forwardMovedChanges(entry.ydoc, cap.changes, (pid) => live.pages.get(pid)?.ydoc);
        comps = this.changedComponents(entry.ydoc, pageId, cap);
      });
      this.repairTouched(live, r.touched);
      this.afterChange(live, r.touched);
      const applied = await this.recordPaged(p, live, r.lists, { entry, clientId });
      if (pageId && Object.keys(comps).length) this.enqueueFollow(fileId, pageId, comps);
      return { applied };
    });
  }

  /**
   * Hauptkomponenten, die die Änderung betrifft (inklusive), mit ihrem Wurzelknoten VOR der Änderung. `seen`: die
   * Komponenten, an denen sich etwas geändert hat, das Instanzen zeigen – nur sie brauchen das Nachziehen der Instanzen
   * (Strang AC; Name, Sperre, Doku, Veraltet, Plugin-Daten, Prototyp zeigen Instanzen nicht, wie `onlyUnseenChange` im
   * Browser). Die Hüllen der Seiten mit Instanzen werden für alle neu geladen (sie enthalten z. B. den Namen).
   */
  private changedComponents(page: Y.Doc, pageId: NodeId, cap: ReturnType<typeof captureChanges>): Record<NodeId, Node> & { [SEEN]?: Set<NodeId> } {
    const out: Record<NodeId, Node> & { [SEEN]?: Set<NodeId> } = {};
    const seen = new Set<NodeId>();
    Object.defineProperty(out, SEEN, { value: seen, enumerable: false });
    const nodes = nodesMap(page), moved = movedMap(page);
    for (const [id, keys] of cap.changes) {
      let shown = keys === null || [...keys].some((k) => !UNSEEN_IN_INSTANCES.has(k) && !REF_FIELDS.has(k));
      if (!shown && keys) {
        // nur Verweisfelder geändert: sichtbar nur, wenn sich mehr als die Verweise geändert hat
        const ym = nodes.get(id);
        const now = ym ? (readYNode(ym) as unknown as Record<string, unknown>) : undefined;
        const compactDoc = isCompactDoc(page);
        const old = new Map([...(cap.old.get(id) ?? new Map<string, unknown>())].map(([k, raw]) => [k, compactDoc ? decodeCompactField(k, raw) : raw] as const));
        shown = !now || [...keys].some((k) => REF_FIELDS.has(k) && k !== "bindings" && k !== "variableModes" && withoutRefs(old.get(k)) !== withoutRefs(now[k]));
        // ein geänderter Mode je Ebene ändert aufgelöste Werte
        if (keys.has("variableModes") && !sameModes(old.get("variableModes"), now?.["variableModes"])) shown = true;
      }
      let comp: NodeId | undefined;
      for (let cur: NodeId | undefined = id, i = 0; cur && i < 10_000; i++) {
        const m = nodes.get(cur);
        if (!m || moved.has(cur)) break;
        const t = m.get("type");
        if (t === "component" || t === "component-set") { comp = cur; break; }
        const par = m.get("parentId") as NodeId | undefined;
        if (!par || par === pageId) break;
        cur = par;
      }
      if (comp && shown) seen.add(comp);
      if (!comp || out[comp] || cap.changes.get(comp) === null) continue;
      const before = { ...readYNode(nodes.get(comp)!) } as unknown as Record<string, unknown>;
      // alte Werte wie gespeichert – im kompakten Format (Schalter MOQLI_COMPACT_PAGES) erst lesbar machen
      const compact = isCompactDoc(page);
      for (const [k, raw] of cap.old.get(comp) ?? []) { const v = compact ? decodeCompactField(k, raw) : raw; if (v === undefined) delete before[k]; else before[k] = v; }
      out[comp] = before as unknown as Node;
    }
    return out;
  }

  private enqueueFollow(fileId: string, pageId: NodeId, changed: Record<NodeId, Node>, skipSource = true) {
    const prev = this.follows.get(fileId) ?? Promise.resolve();
    const next = prev.then(() => this.serial(fileId, () => this.runFollow(fileId, pageId, changed, skipSource))).catch((e) => this.d.log?.(`Nachziehen über Seiten fehlgeschlagen (${fileId})`, e));
    this.follows.set(fileId, next);
    void next.finally(() => { if (this.follows.get(fileId) === next) this.follows.delete(fileId); });
  }

  /** Warten, bis das Nachziehen im Hintergrund durch ist (Tests, Messung) */
  async settle(fileId: string) {
    for (let i = 0; i < 20; i++) {
      const f = this.follows.get(fileId);
      if (!f) break;
      await f;
    }
    await (this.chains.get(fileId) ?? Promise.resolve());
  }

  /** Seiten laden, auf die die Seiten transitiv verweisen (Hülle) – für die synchronen Modellfunktionen */
  private async loadReferenced(live: PagedLive, index: ComponentUsageIndex, start: Iterable<NodeId>) {
    const seen = new Set<NodeId>();
    const queue = [...start];
    while (queue.length) {
      const pg = queue.pop()!;
      if (seen.has(pg)) continue;
      seen.add(pg);
      let e: DocEntry;
      try { e = await this.pageEntry(live, pg); } catch { continue; }
      const refs = new Set<NodeId>();
      for (const n of Object.values(readPageNodes(e.ydoc))) for (const r of nodeRefs(n)) refs.add(r);
      for (const r of refs) { const rp = index.pageOf(r); if (rp && !seen.has(rp)) queue.push(rp); }
    }
  }

  /** `skipSource`: die Quellseite hat der Client schon selbst nachgezogen (Editor), sonst auch sie */
  private async runFollow(fileId: string, sourcePage: NodeId, all: Record<NodeId, Node> & { [SEEN]?: Set<NodeId> }, skipSource = true) {
    const live = await this.openFile(fileId);
    if (live.kind !== "paged") return;
    const index = await this.ensureIndex(live);
    const affected = index.affectedBy(Object.keys(all));
    // Hüllen der betroffenen Seiten haben sich geändert: Abonnenten laden sie neu (Entscheidung 4: vollständig)
    for (const pg of affected.pages.keys()) {
      if (skipSource && pg === sourcePage) continue;
      const to = this.closureSubscribers(live, pg);
      if (to.length) this.d.hub.emitTo(fileId, to, "yclosure", { pageId: pg, reload: true });
    }
    // Instanzen nachziehen nur für Komponenten mit sichtbaren Änderungen (Umbenennen lädt sonst alle Seiten mit Instanzen)
    const seen = all[SEEN];
    const changed = seen ? Object.fromEntries(Object.entries(all).filter(([id]) => seen.has(id))) : all;
    if (!Object.keys(changed).length) { followStats.skipped++; return; }
    const pages = seen ? [...index.affectedBy(Object.keys(changed)).pages.keys()].filter((x) => !skipSource || x !== sourcePage) : [...affected.pages.keys()].filter((x) => !skipSource || x !== sourcePage);
    if (!pages.length) return;
    followStats.runs++;
    await this.loadReferenced(live, index, [...pages, sourcePage]);
    const r = followComponentsAcrossPages({ head: live.head.ydoc, index, load: (pid) => live.pages.get(pid)?.ydoc, changed, ...(skipSource ? { skip: [sourcePage] } : {}) });
    if (!r.patches.size) return;
    const c = await this.collect(live, () => { for (const [pg, patches] of r.patches) { const e = live.pages.get(pg); if (e) applyNodePatches(e.ydoc, patches, "follow"); } });
    this.afterChange(live, c.touched);
    await this.recordPaged({ user: undefined, via: "system" }, live, c.lists);
  }

  /**
   * Abhängigkeitshülle einer Seite (Knoten anderer Seiten, die sie zum Darstellen braucht). `extraRoots`: zusätzliche
   * Teilbäume anderer Seiten samt Abhängigkeiten (Browser, Strang F: Komponente der Bibliotheksseite zum Einfügen,
   * ohne deren Seite als Y.Doc zu laden).
   */
  async closure(p: Principal, fileId: string, pageId: NodeId, extraRoots: NodeId[] = []): Promise<{ nodes: Node[]; paths: Record<string, string>; rev: number }> {
    await this.d.access.requireFile(p, fileId, "read");
    // Startseite direkt nach dem Aufteilen: Hülle kommt gleich aus dem Aufteilen (außerhalb der Reihe je Datei warten)
    const pending = this.pendingClosures.get(fileId);
    if (pending?.pageId === pageId) await pending.done;
    // Index noch nicht geladen (nach einem Neustart): nötige Abbilder vorher außerhalb der Reihe erzeugen
    await this.warmIndex(fileId);
    const extra = [...new Set(extraRoots)].sort();
    return this.serial(fileId, async () => {
      const live = await this.openPaged(fileId);
      const key = `${fileId}\u0001${pageId}${extra.length ? `\u0001${extra.join(",")}` : ""}`;
      const hit = this.closures.get(key);
      if (hit && hit.live.deref() === live && hit.rev === live.rev) return { ...hit.pkg, rev: live.rev };
      const index = await this.ensureIndex(live);
      const pm = nodesMap(live.head.ydoc).get(pageId);
      if ((!pm || pm.get("type") !== "page") && !live.deleted.has(pageId)) throw httpError(404, "Seite gibt es nicht (mehr)");
      // ohne die eigene Seite zu laden (Strang T: ihre Verweise stehen im Index); Seiten der Hülle nur mit den nötigen
      // Teilen – unveränderte aus der Ablage, geladene aus ihrem Doc, geänderte aus ihrem Abbild
      let pkg = await leanClosure(this.access(live), index, pageId, extra);
      if (!pkg) {
        await this.pageEntry(live, pageId);
        await this.loadReferenced(live, index, [pageId, ...extra.map((id) => index.pageOf(id)).filter((x): x is NodeId => !!x)]);
        pkg = pageClosure({ head: live.head.ydoc, index, load: (pid) => live.pages.get(pid)?.ydoc, pageId, ...(extra.length ? { extraRoots: extra } : {}) });
      }
      this.rememberClosure(fileId, extra.length ? `${pageId}\u0001${extra.join(",")}` : pageId, live, live.rev, pkg);
      return { ...pkg, rev: live.rev };
    });
  }

  /**
   * Ansicht einer Seite im Live-Stand als einfache Objekte (Browser, Strang W: angesehene Seiten ohne Seiten-Y.Doc):
   * Knoten der Seite (ohne den Seitenknoten, der liegt im Kopf) und ihre Pfade, gepackt als JSON im Dokumentformat
   * (Lade-Worker). Die Hülle kommt wie bisher über `closure`.
   */
  async pageView(p: Principal, fileId: string, pageId: NodeId): Promise<Buffer> {
    await this.d.access.requireFile(p, fileId, "read");
    const view = await this.serial(fileId, async () => {
      const live = await this.openPaged(fileId);
      const pm = nodesMap(live.head.ydoc).get(pageId);
      if ((!pm || pm.get("type") !== "page") && !live.deleted.has(pageId)) throw httpError(404, "Seite gibt es nicht (mehr)");
      // ohne die Seite als Y.Doc zu laden (Review-Befund 7): geladenes Doc, sonst Ablage v2 (unverändert), Abbild
      // (geändert) bzw. einmal gelesen und wieder freigegeben – wie die übrigen Lesepfade (livepages.ts)
      const a = this.access(live);
      const c = await readPage(a, live.pages.has(pageId) ? undefined : await storedPages(a), pageId);
      const nodes = { ...c.nodes };
      delete nodes[pageId];
      const rootId = metaMap(live.head.ydoc).get("rootId") as string;
      // `seq`: Nummer des letzten Knoten-Updates dieser Seite, das in der Ansicht enthalten ist (Strang AH)
      return { modelVersion: MODEL_VERSION, name: "", rootId, pageId, rev: live.rev, seq: live.viewSeq?.get(pageId) ?? 0, nodes, paths: c.paths };
    });
    return gzipAsync(JSON.stringify(view));
  }

  /** Welche Docs ein Client geladen hat (gezieltes Verteilen; Kopf bekommen alle Abonnenten) */
  async subscribe(p: Principal, fileId: string, clientId: string, docs: DocId[]) {
    await this.d.access.requireFile(p, fileId, "read");
    return this.serial(fileId, async () => {
      const live = await this.openPaged(fileId);
      live.subs.set(clientId, new Set(docs));
      this.subscribers(live, HEAD_DOC);
      // je abonnierter Ansicht die Nummer des letzten Knoten-Updates; hält der Client zugleich das Seiten-Doc (Übergang
      // Seiten-Doc → Ansicht), dazu dessen Zustandsvektor: Deckt sein Doc ihn ab, enthält es alle Updates bis `seq`
      // (Review 28.11.: sonst ginge ein verspätetes `ydoc` verloren)
      const views: Record<NodeId, { seq: number; sv?: string }> = {};
      for (const d of docs) {
        if (!d.startsWith("view:")) continue;
        const pid = d.slice(5) as NodeId;
        const v: { seq: number; sv?: string } = { seq: live.viewSeq?.get(pid) ?? 0 };
        if (docs.includes(pageDocId(pid))) {
          const e = live.pages.get(pid);
          const sv = e ? Y.encodeStateVector(e.ydoc) : live.dormant?.get(pid)?.sv;
          if (sv) v.sv = encodeUpdate(sv);
        }
        views[pid] = v;
      }
      return { ok: true, views };
    });
  }

  /** Seitenübergreifende Operation atomar (alle beteiligten Docs in einer DB-Transaktion), mit Umkehrung für Rückgängig */
  async crossPage(p: Principal, fileId: string, req: CrossPageRequest): Promise<CrossPageResult> {
    await this.d.access.requireFile(p, fileId, "write");
    return this.serial(fileId, () => this.crossPageIn(p, fileId, req));
  }

  private async crossPageIn(p: Principal, fileId: string, req: CrossPageRequest): Promise<CrossPageResult> {
    let claim: ClaimedOp<StoredCrossOp> | undefined;
    try {
      const live = await this.openPaged(fileId);
      await this.ensureIndex(live);
      const pageName = (id: NodeId) => (nodesMap(live.head.ydoc).get(id)?.get("name") as string | undefined) ?? "Seite";
      const fresh: DocEntry[] = [];
      let inverse: CrossPageOp;
      let label: string;
      let pages: NodeId[] = [];
      let movedIds: NodeId[] | undefined;
      let newPage: NodeId | undefined;
      let comps: NodeId[] = [];
      const adopt = async (pid: NodeId, doc: Y.Doc) => {
        const docId = pageDocId(pid);
        const e = this.newEntry(live, docId, doc, await this.writeDocBase(fileId, docId, doc), 0);
        live.dormant?.delete(pid);
        live.pages.set(pid, e);
        live.deleted.delete(pid);
        live.full?.bridge.addPage(pid, doc);
        live.index?.setPage(pid, doc);
        updatePageStats(live.head.ydoc, pid, doc, CROSS);
        fresh.push(e);
      };
      const fail = (e: unknown): never => { throw httpError(409, (e as Error).message); };
      if (req.op === "move" || req.op === "move-component") {
        const src = await this.pageEntry(live, req.from), dst = await this.pageEntry(live, req.to);
        const r = await this.collect(live, () => {
          try {
            if (req.op === "move") return moveNodesToPage(src.ydoc, dst.ydoc, req.items.map((x) => ({ id: x.id, ...(x.parentId ? { parentId: x.parentId } : {}), ...(x.position ? { position: x.position } : {}) })), { origin: CROSS });
            const m = moveComponentToPage(src.ydoc, dst.ydoc, req.componentId, { ...(req.parentId ? { parentId: req.parentId } : {}), ...(req.position ? { position: req.position } : {}), origin: CROSS });
            comps = m.components;
            return m;
          } catch (e) { return fail(e); }
        });
        this.afterChange(live, r.touched);
        inverse = r.result.inverse; movedIds = r.result.moved; pages = [req.from, req.to];
        label = `Verschieben auf Seite „${pageName(req.to)}“`;
        await this.recordPaged(p, live, r.lists);
      } else if (req.op === "duplicate-page") {
        const src = await this.pageEntry(live, req.pageId);
        const tag = randomUUID().slice(0, 8);
        let k = 0;
        const newPageId = `p${tag}:0`;
        let made: { page: Y.Doc } | undefined;
        const r = await this.collect(live, () => {
          try { made = duplicatePage(live.head.ydoc, src.ydoc, { newPageId, newId: () => `d${tag}:${++k}`, ...(req.name ? { name: req.name } : {}), origin: CROSS }); }
          catch (e) { fail(e); }
          return made!;
        });
        await adopt(newPageId, r.result.page);
        inverse = { kind: "delete-page", pageId: newPageId }; pages = [req.pageId, newPageId]; newPage = newPageId;
        label = `Seite „${pageName(req.pageId)}“ duplizieren`;
        // Seitenzähler im Kopf: gehört zur selben Speicherung
        const extra = live.stray; live.stray = undefined;
        for (const [e, us] of extra ?? []) r.lists.set(e, [...(r.lists.get(e) ?? []), ...us]);
        await this.recordPaged(p, live, r.lists);
      } else if (req.op === "delete-page") {
        const pg = await this.pageEntry(live, req.pageId);
        const r = await this.collect(live, () => { try { return deletePage(live.head.ydoc, pg.ydoc, CROSS); } catch (e) { return fail(e); } });
        live.deleted.add(req.pageId);
        live.index?.removePage(req.pageId);
        live.full?.bridge.removePage(req.pageId);
        inverse = r.result.inverse; pages = [req.pageId];
        label = `Seite „${pageName(req.pageId)}“ löschen`;
        await this.recordPaged(p, live, r.lists);
      } else {
        // im Speicher (gilt nur für diesen Live-Stand) bzw. nach einem Neustart/Entladen aus der Ablage (Strang AC) –
        // dort nur abgelegte: Verwirft der Live-Stand `live/` (neue Version, Zurücksetzen, Neu-Aufteilen), sind sie weg
        const mem = live.ops.get(req.opId);
        claim = await claimCrossOp(this.blobs, fileId, req.opId, !mem);
        const stored = mem ?? claim?.op;
        if (!stored) throw httpError(409, "Dieser Schritt lässt sich nicht mehr rückgängig machen: Die Datei wurde inzwischen als Version gespeichert oder der gemeinsame Bearbeitungsstand zurückgesetzt.");
        const op = stored.inverse;
        const gone = (e: unknown): never => { claim?.release(); claim = undefined; throw (e as { statusCode?: number }).statusCode === 404 ? httpError(409, "Dieser Schritt lässt sich nicht mehr rückgängig machen (die Seite gibt es nicht mehr).") : e; };
        if (op.kind === "move") { await this.pageEntry(live, op.from).catch(gone); await this.pageEntry(live, op.to).catch(gone); }
        if (op.kind === "delete-page") await this.pageEntry(live, op.pageId).catch(gone);
        const adopted: [NodeId, Y.Doc][] = [];
        const r = await this.collect(live, () => {
          try {
            return applyCrossPageOp(op, {
              head: live.head.ydoc, docOf: (pid) => live.pages.get(pid)?.ydoc, origin: CROSS,
              adopt: (pid, doc) => { adopted.push([pid, doc]); },
              drop: (pid) => { live.deleted.add(pid); live.index?.removePage(pid); live.full?.bridge.removePage(pid); },
            });
          } catch (e) { return fail(e); }
        });
        this.afterChange(live, r.touched);
        for (const [pid, doc] of adopted) { await adopt(pid, doc); newPage = pid; }
        const extra = live.stray; live.stray = undefined;
        for (const [e, us] of extra ?? []) r.lists.set(e, [...(r.lists.get(e) ?? []), ...us]);
        inverse = r.result;
        pages = op.kind === "move" ? [op.from, op.to] : op.kind === "delete-page" ? [op.pageId] : [op.pageNode.id];
        label = stored.label;
        live.ops.delete(req.opId);
        await this.recordPaged(p, live, r.lists);
        await claim?.done();
        claim = undefined;
      }
      // neue Seiten-Docs: Abonnenten gibt es noch nicht; Hüllen der Seiten, die verschobene Komponenten benutzen, neu laden
      if (comps.length && live.index) {
        for (const pg of live.index.affectedBy(comps).pages.keys()) {
          const to = this.closureSubscribers(live, pg);
          if (to.length) this.d.hub.emitTo(fileId, to, "yclosure", { pageId: pg, reload: true });
        }
      }
      void fresh;
      const opId = randomUUID();
      const entry = { inverse, label, by: p.user?.id ?? null };
      live.ops.set(opId, entry);
      while (live.ops.size > MAX_OPS) live.ops.delete(live.ops.keys().next().value!);
      // Umkehrung ablegen, damit Rückgängig einen Neustart übersteht (Strang AC); scheitert das, bleibt sie im Speicher
      await rememberCrossOp(this.blobs, fileId, opId, entry);
      return { opId, label, pages, ...(newPage ? { pageId: newPage } : {}), ...(movedIds ? { moved: movedIds } : {}) };
    } finally {
      // Rückgängig gescheitert: abgelegter Vorgang bleibt für den nächsten Versuch
      claim?.release();
    }
  }

  // ---------- ruhende Seiten-Docs (Strang G, livedormant.ts) ----------

  private get pageIdleMs(): number { return this.d.pageIdleMs ?? PAGE_IDLE_MS_ENV; }
  private sweepTimer: ReturnType<typeof setInterval> | undefined;

  /** Zeitgeber für `sleepIdle` starten, sobald Seiten-Docs geladen sind (hält den Prozess nicht am Leben) */
  private ensureSweep() {
    const idle = this.pageIdleMs;
    if (idle <= 0 || this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      void this.sleepIdle().catch((e) => this.d.log?.("Seiten-Docs zur Ruhe legen fehlgeschlagen", e));
    }, Math.max(1000, Math.min(15_000, Math.round(idle / 2))));
    this.sweepTimer.unref?.();
  }

  /** Darf das Seiten-Doc ruhen? Nicht gelöscht (bleibt für „Wiederherstellen“), keine ungespeicherten Updates */
  private canSleep(live: PagedLive, e: DocEntry): boolean {
    const pid = pageOfDocId(e.docId);
    return !!pid && live.pages.get(pid) === e && !live.deleted.has(pid) && !live.stray?.has(e) && !live.collecting && !live.full && !this.commits.has(live.fileId);
  }

  /** Seiten-Doc zur Ruhe legen: Y.Doc freigeben, nur Zustandsvektor, Löschmenge (und ggf. Vollstand) merken */
  private putToSleep(live: PagedLive, e: DocEntry): DormantDoc {
    const pid = pageOfDocId(e.docId)!;
    const d = freezeEntry(e);
    live.pages.delete(pid);
    (live.dormant ??= new Map()).set(pid, d);
    e.ydoc.destroy();
    return d;
  }

  /**
   * Ruhende Seite mit ausstehenden Updates: Basisstand + diese Updates im Worker zum neuen Basisstand verschmelzen
   * (statt `encodeStateAsUpdate` im Hauptthread), danach in der Reihe je Datei ablegen und die Updates löschen – nur,
   * wenn die Seite noch genau so ruht (sonst ist sie aufgewacht und lädt aus Basisstand + Updates, nichts geht verloren).
   */
  private mergeDormant(live: PagedLive, pageId: NodeId, d: DormantDoc, rows: { data: Uint8Array; seq: number | string }[]): Promise<void> {
    const fileId = live.fileId, docId = pageDocId(pageId);
    const upTo = Math.max(...rows.map((r) => Number(r.seq)));
    let merged: { gz: Uint8Array; size: number; tail: Uint8Array } | undefined;
    // bis zum Ablegen ist `gz` die einzige Kopie des verdichteten Stands (Speicherdruck darf sie nicht freigeben)
    d.unsaved = true;
    d.merging = (async () => {
      const base = await this.blobs.get(docBlobKey(fileId, docId));
      merged = await this.workers.run({ op: "merge", gz: base, updates: rows.map((r) => r.data) });
      d.gz = merged.gz;
      d.size = merged.size;
      d.tail = merged.tail;
    })().catch((err) => {
      // ohne verdichteten Stand ist die ruhende Form unvollständig: verwerfen (nächster Zugriff lädt Basis + Updates)
      d.broken = true;
      if (live.dormant?.get(pageId) === d) live.dormant.delete(pageId);
      this.d.log?.(`Ruhende Seite nicht verdichtet (${fileId} ${docId})`, err);
    }).finally(() => { d.merging = undefined; });
    return d.merging.then(() => this.serial(fileId, async () => {
      if (!merged || this.loaded.get(fileId) !== live || live.dormant?.get(pageId) !== d) return;
      // Liste geänderter Seiten sichern wie compactDoc; den Komponenten-Index aber nicht ablegen (100k: ≈ 150 ms im
      // Hauptthread), sondern die Seite als „nachholen“ vermerken – der Index liest sie beim Laden wie eine mit Updates
      await this.saveDirty(live);
      (live.indexStale ??= new Set()).add(pageId);
      await this.writeIndexStale(live);
      await this.blobs.put(docBlobKey(fileId, docId), merged.gz, "application/gzip");
      await this.d.sql.query("delete from live_updates where file_id = $1 and doc_id = $2 and seq <= $3", [fileId, docId, upTo]);
      d.unsaved = false;
    })).catch((e) => this.d.log?.(`Ruhende Seite nicht abgelegt (${fileId} ${docId})`, e));
  }

  /**
   * Voller Stand einer geladenen Seite aus der Ablage: Basisstand, mit ausstehenden Updates im Worker verschmolzen.
   * Gleich dem Y.Doc, solange alle Änderungen gespeichert sind (Aufrufer prüft `stray`). undefined → aus dem Y.Doc.
   */
  private async storedFull(live: PagedLive, e: DocEntry) {
    // gemerkt bis zur nächsten Änderung (sonst verschmölze der Worker für jeden neuen Client erneut, Review-Befund 5)
    if (e.stored) return fullSync(e.stored.gz, e.stored.size, e.stored.sv, SYNC_GZIP_MIN);
    const rev = live.rev;
    const base = await this.blobs.get(docBlobKey(live.fileId, e.docId));
    const rows = await this.d.sql.query<{ data: Uint8Array }>("select data from live_updates where file_id = $1 and doc_id = $2 order by seq", [live.fileId, e.docId]);
    if (rows.length !== e.pending || (!base && !rows.length)) return undefined;
    const r = rows.length
      ? await this.workers.run({ op: "merge", gz: base, updates: rows.map((x) => x.data) })
      : { gz: base!, size: e.encoded, sv: Y.encodeStateVector(e.ydoc) };
    // nur merken, wenn sich unterdessen nichts geändert hat (`afterTransaction` setzt `stored` zurück)
    if (live.rev === rev && live.pages.get(pageOfDocId(e.docId)!) === e) e.stored = { gz: r.gz, size: r.size, sv: r.sv };
    return fullSync(r.gz, r.size, r.sv, SYNC_GZIP_MIN);
  }

  /**
   * Seiten-Docs ohne Zugriff seit `idleMs` zur Ruhe legen (Zeitgeber, Tests, Messung): ausstehende Updates erst in den
   * Basisstand verdichten, dann das Y.Doc freigeben. Abonnenten merken davon nichts – ihre Abgleich-Anfragen beantwortet
   * der Server aus der ruhenden Form, ihr nächstes Update baut das Y.Doc wieder auf. Nicht bei bestehender Gesamtsicht
   * (die Brücke hält die Seiten-Docs). Liefert die Zahl der zur Ruhe gelegten Seiten.
   */
  async sleepIdle(idleMs = this.pageIdleMs, fileId?: string): Promise<number> {
    let n = 0;
    let any = false;
    const merges: Promise<void>[] = [];
    for (const [id, l] of [...this.loaded]) {
      if (l.kind !== "paged" || (fileId && id !== fileId)) continue;
      if (l.pages.size) any = true;
      const due = (now: number) => [...l.pages.values()].filter((e) => now - e.lastUse >= idleMs && this.canSleep(l, e));
      if (l.full || !due(Date.now()).length) continue;
      n += await this.serial(id, async () => {
        if (this.loaded.get(id) !== l) return 0;
        let k = 0;
        for (const e of due(Date.now())) {
          if (!this.canSleep(l, e)) continue;
          const pid = pageOfDocId(e.docId)!;
          // ausstehende Updates: Zeilen jetzt lesen (Stand dieses Augenblicks), verschmelzen im Worker danach
          const rows = e.pending > 0 ? await this.d.sql.query<{ data: Uint8Array; seq: number | string }>("select data, seq from live_updates where file_id = $1 and doc_id = $2 order by seq", [id, e.docId]) : [];
          if (!this.canSleep(l, e)) continue;
          const d = this.putToSleep(l, e);
          // Abbild für die Lesepfade (Strang T) aus dem verdichteten Stand
          if (rows.length) merges.push(this.mergeDormant(l, pid, d, rows).then(() => this.snapshotLater(l, pid, e.encoded)));
          else this.snapshotLater(l, pid, e.encoded);
          k++;
        }
        return k;
      });
    }
    // Verschmelzen und Ablegen abwarten (läuft außerhalb der Reihe je Datei; Hauptthread blockiert dabei nicht)
    await Promise.all(merges);
    if (!any && !fileId && this.sweepTimer) { clearInterval(this.sweepTimer); this.sweepTimer = undefined; }
    return n;
  }

  /**
   * Ruhende Form einer nicht geladenen Seite: gemerkt, sonst aus dem Basisstand (nur wenn es keine ausstehenden Updates
   * gibt – dann ist der Basisstand der ganze Stand). undefined → wie bisher das Seiten-Doc laden.
   */
  private async dormantOf(live: PagedLive, pageId: NodeId): Promise<DormantDoc | undefined> {
    const hit = live.dormant?.get(pageId);
    if (hit) return hit;
    if (this.pageIdleMs <= 0 || live.deleted.has(pageId)) return undefined;
    const pm = nodesMap(live.head.ydoc).get(pageId);
    if (!pm || pm.get("type") !== "page") return undefined;
    const docId = pageDocId(pageId);
    const ups = await this.d.sql.one<{ n: number }>("select count(*)::int as n from live_updates where file_id = $1 and doc_id = $2", [live.fileId, docId]);
    if ((ups?.n ?? 0) > 0) return undefined;
    const gz = await this.blobs.get(docBlobKey(live.fileId, docId));
    if (!gz || live.pages.has(pageId)) return undefined;
    // Zustandsvektor aus dem Basisstand (Entpacken + Lesen im Worker)
    const r = await this.workers.run({ op: "inspect", gz });
    if (live.pages.has(pageId)) return undefined;
    const d = live.dormant?.get(pageId) ?? { sv: r.sv, gz, size: r.size, compact: compactPagesOf(live.head.ydoc), lastUse: Date.now() };
    (live.dormant ??= new Map()).set(pageId, d);
    this.ensureSweep();
    return d;
  }

  /** Gepackter Basisstand einer ruhenden Seite (gemerkt bis zum Speicherdruck) */
  private async dormantBase(live: PagedLive, pageId: NodeId, d: DormantDoc): Promise<Uint8Array> {
    if (d.gz) return d.gz;
    const gz = await this.blobs.get(docBlobKey(live.fileId, pageDocId(pageId)));
    if (!gz) throw httpError(500, "Basisstand der Seite fehlt");
    d.gz = gz;
    return gz;
  }

  /**
   * Live-Stand aus dem Speicher verwerfen (wie nach einem Neustart; Verwaltung, Tests): Gespeichertes bleibt, der
   * nächste Zugriff lädt aus Basisständen und Updates neu. Gemerkte Rückgängig-Vorgänge verfallen.
   */
  /**
   * Verwaltung/Tests (Strang Z): Live-Stand einer Datei jetzt in das angegebene Knotenformat umstellen (wie beim Laden
   * nach einem Wechsel des Schalters, samt Vorstand). Gilt bis zum nächsten Laden – danach wieder der Schalter.
   */
  async convertFormat(fileId: string, compact: boolean): Promise<{ paged: boolean; compactPages: boolean }> {
    return this.afterCommits(fileId, async () => {
      const l = this.loaded.get(fileId);
      if (l?.kind === "paged") this.dropFull(l);
      this.docs.delete(fileId);
      this.loaded.delete(fileId);
      this.formatOnce.set(fileId, compact);
      try {
        const live = await this.openFile(fileId);
        return { paged: live.kind === "paged", compactPages: live.kind === "paged" && compactPagesOf(live.head.ydoc) };
      } finally { this.formatOnce.delete(fileId); }
    });
  }

  async unload(fileId: string) {
    await this.afterCommits(fileId, async () => {
      const l = this.loaded.get(fileId);
      if (l?.kind === "paged") { this.dropFull(l); this.snapshotPages(l); }
      this.docs.delete(fileId);
      this.loaded.delete(fileId);
    });
  }

  /** Live-Stand verlässt den Speicher: Abbilder der geladenen, geänderten Seiten vorbereiten (Strang T) */
  private snapshotPages(l: PagedLive) {
    for (const [pid, e] of l.pages) this.snapshotLater(l, pid, e.encoded);
  }

  /** Seiten-Docs aktiv? (für Routen und Abfragen, ohne Laden) */
  /** Wird die Datei seitenweise gehalten? (öffnet den Live-Stand bei Bedarf) */
  async isPagedFile(fileId: string): Promise<boolean> {
    return this.serial(fileId, async () => (await this.openFile(fileId)).kind === "paged");
  }

  isPaged(fileId: string): boolean | undefined {
    const l = this.loaded.get(fileId);
    return l ? l.kind === "paged" : undefined;
  }
}

export { decodeUpdate };
