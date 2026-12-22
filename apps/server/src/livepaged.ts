/**
 * Seitenweise Live-Dokumente auf dem Server (ADR 0006, docs/19a, Strang I): Bausteine für `LiveDocs`.
 *
 * Je Datei ein Kopf-Y.Doc (`head`) und je Seite ein Y.Doc (`page:<id>`), jedes mit eigenem Basisstand in der Ablage
 * (`files/<id>/live/head.yjs.gz`, `files/<id>/live/page-<base64url(id)>.yjs.gz`) und eigenen Updates in `live_updates`
 * (`doc_id`). Seiten werden erst bei Bedarf geladen und einzeln verdrängt. Der Nutzungsindex (Komponente → Instanzen,
 * Knoten → Seite) liegt als `files/<id>/live/index.json.gz` mit der höchsten berücksichtigten Update-Nummer daneben.
 */
import type * as Y from "yjs";
import type { ComponentUsageIndex, CrossPageOp, NodeId, PageDocBridge } from "@moqli/model";
import type { DormantDoc } from "./livedormant.ts";

export type DocId = string;
export const HEAD_DOC = "head";
export const FILE_DOC = "file";
export const pageDocId = (pageId: NodeId): DocId => `page:${pageId}`;
export const pageOfDocId = (docId: DocId): NodeId | undefined => (docId.startsWith("page:") ? docId.slice(5) : undefined);
export const isDocId = (s: string) => s === HEAD_DOC || ((s.startsWith("page:") || s.startsWith("view:")) && s.length > 5 && s.length < 300);
/**
 * Abo einer **angesehenen** Seite (Strang AH): Der Client hält kein Seiten-Doc, sondern die Seite als einfache Objekte
 * (`/live/view`) und bekommt statt `ydoc` die geänderten Knoten (`yview`). Hält die Seite im Server nicht geladen.
 */
export const viewSubId = (pageId: NodeId): DocId => `view:${pageId}`;

const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64url");
export const liveDir = (fileId: string) => `files/${fileId}/live/`;
export const docBlobKey = (fileId: string, docId: DocId) => (docId === HEAD_DOC ? `${liveDir(fileId)}head.yjs.gz` : `${liveDir(fileId)}page-${b64url(pageOfDocId(docId)!)}.yjs.gz`);
export const indexBlobKey = (fileId: string) => `${liveDir(fileId)}index.json.gz`;
/** Seiten mit Änderungen seit dem Basisstand (`{ version, pages }`), geschrieben vor dem Verdichten einer Seite */
export const dirtyBlobKey = (fileId: string) => `${liveDir(fileId)}dirty.json`;
/**
 * Seiten, deren Updates verdichtet wurden, ohne den Komponenten-Index abzulegen (ruhende Seiten, Strang G): der Index
 * holt sie beim Laden nach wie Seiten mit Updates nach seinem Stand (`string[]`, leer nach dem nächsten Ablegen).
 */
export const indexStaleBlobKey = (fileId: string) => `${liveDir(fileId)}index-stale.json`;

/** Ab so vielen Ebenen (laut Dateiangaben) werden Live-Stände seitenweise gehalten (wie seitenweises Ansehen, docs/19 2.6) */
export const PAGE_DOCS_MIN_NODES = 20_000;

/** Herkunft der Übernahmen in die Gesamtsicht und der Updates älterer Clients */
export const FULL_IN = "full-in";
export const LEGACY = "legacy";

export interface DocEntry {
  docId: DocId;
  ydoc: Y.Doc;
  /** Updates seit dem letzten Basisstand */
  pending: number;
  /** Länge des kodierten Stands (Basis + Updates) – Speicherschätzung */
  encoded: number;
  /** Heap je Byte kodierten Stands (je Knotenformat gemessen, Strang G); fehlt = Standard des Aufrufers */
  heapPerByte?: number;
  lastUse: number;
  /** gemerkter Vollstand für leere Clients */
  full?: { update: Uint8Array; gz: Uint8Array; stateVector: Uint8Array };
  /**
   * gemerkter Vollstand großer Seiten aus der Ablage (Basisstand + Updates, im Worker verschmolzen, gepackt): gilt bis
   * zur nächsten Änderung des Docs wie `full` (Review-Befund 5)
   */
  stored?: { gz: Uint8Array; size: number; sv: Uint8Array } | undefined;
  /** Knoten mit geänderten Eltern seit der letzten Zyklusprüfung */
  moved: Set<NodeId>;
  fullCycleCheck: boolean;
  /** Abbild der Seite nach dem ersten Schreiben seit dem Laden aufgeräumt (Strang AC, livesnapshot.ts `drop`) */
  abbildDropped?: boolean;
}

/** Gesamtsicht: ein Arbeits-Y.Doc der ganzen Datei über alle Seiten (ältere Clients, `change`, lesende Abfragen) */
export interface FullView {
  work: Y.Doc;
  bridge: PageDocBridge;
  /** Client-ID, mit der die Gesamtsicht aufgebaut wurde (ältere Clients mit einem früheren Aufbau → neu laden) */
  genClient: number;
  rev: number;
  lastUse: number;
  encoded: number;
  full?: { update: Uint8Array; gz: Uint8Array; stateVector: Uint8Array };
  /** Client, dessen Update gerade angewendet wird (Echo unterdrücken) */
  pushClient?: string | null;
  off: () => void;
}

export interface PagedLive {
  kind: "paged";
  fileId: string;
  baseVersion: number;
  changed: boolean;
  lastUse: number;
  /** Zähler aller Änderungen (Merkspeicher lesender Abfragen) */
  rev: number;
  head: DocEntry;
  pages: Map<NodeId, DocEntry>;
  /**
   * Ruhende Seiten (livedormant.ts, Strang G): ohne Y.Doc, gleich dem abgelegten Basisstand; Abgleich-Anfragen werden
   * daraus beantwortet, Schreiben baut das Y.Doc wieder auf. Eine Seite steht nie zugleich in `pages` und hier.
   */
  dormant?: Map<NodeId, DormantDoc>;
  index?: ComponentUsageIndex;
  full?: FullView;
  /** Client → abonnierte Docs (`page:` Seiten-Doc, `view:` angesehene Seite, Strang AH) */
  subs: Map<string, Set<DocId>>;
  /**
   * Strang AH: geänderte Knoten je Seiten-Doc seit dem letzten Verteilen (`afterChange` → `recordPaged`), für die
   * Knoten-Updates an Zuschauer (`yview`); und je Seite die Nummer des zuletzt verteilten Knoten-Updates.
   */
  viewTouched?: Map<DocEntry, Set<NodeId>>;
  viewSeq?: Map<NodeId, number>;
  /** Umkehrungen seitenübergreifender Vorgänge (Rückgängig), höchstens 100 */
  ops: Map<string, { inverse: CrossPageOp; label: string; by: string | null }>;
  /** Sammeln der Updates während eines Vorgangs (für eine DB-Transaktion) */
  collecting?: Map<DocEntry, Uint8Array[]>;
  /** Updates außerhalb eines Vorgangs (z. B. Seitenzähler beim Übernehmen einer Seite) – gehen mit dem nächsten mit */
  stray?: Map<DocEntry, Uint8Array[]> | undefined;
  /** Seiten, die gelöscht wurden (Doc bleibt bis zum nächsten Festschreiben für „Wiederherstellen“) */
  deleted: Set<NodeId>;
  /**
   * Seiten, deren Inhalt seit der gespeicherten Version `baseVersion` geändert sein kann (Strang K). Alle anderen
   * Seiten gleichen dem gespeicherten Stand und dürfen aus der Ablage gelesen werden, ohne ihr Seiten-Doc zu laden
   * (livepages.ts). `undefined` = unbekannt (dann gilt jede Seite als geändert).
   */
  dirtyPages?: Set<NodeId> | undefined;
  /**
   * Seiten, die der abgelegte Index noch nicht kennt: mit Updates seit dem zuletzt gespeicherten Index (Strang S) und
   * seither verdichtete ruhende Seiten (Strang G, dauerhaft unter `indexStaleBlobKey`). Ein Neustart liest sie beim ersten
   * Zugriff auf den Index einmal ganz (`ensureIndex`) – ab `INDEX_SAVE_PAGES` Seiten wird der Index deshalb gleich gespeichert.
   */
  indexStale?: Set<NodeId> | undefined;
}

/** Ab so vielen seit dem gespeicherten Index geänderten Seiten wird er neu gespeichert (Strang S) */
export const INDEX_SAVE_PAGES = 4;

/** Geschätzter Speicher je Byte kodierten Stands (wie livedoc.ts) */
export function docBytes(e: { encoded: number; heapPerByte?: number; full?: { update: Uint8Array; gz: Uint8Array }; stored?: { gz: Uint8Array } | undefined }, perByte: number) {
  const full = e.full ? e.full.update.length + (e.full.gz !== e.full.update ? e.full.gz.length : 0) : 0;
  return e.encoded * (e.heapPerByte ?? perByte) + full + (e.stored?.gz.length ?? 0);
}
