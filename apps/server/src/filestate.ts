/**
 * Stand einer Datei für Massenabfragen über viele Dateien (Bibliotheks-Wirkungsanalyse, Nutzungsanalyse,
 * Bibliotheksgraph; docs/19, Phase 4). Ein geöffnetes Live-Dokument (Y.Doc) einer Datei mit 100.000 Knoten belegt rund
 * 1 GB und bleibt im Zwischenspeicher von LiveDocs – je abgefragter Datei. Deshalb:
 *
 * - Ohne Änderungen seit der gespeicherten Version ist der Live-Stand gleich dem gespeicherten Browser-Dokument. Das
 *   wird gelesen, ausgewertet und sofort wieder freigegeben (Bruchteil eines Y.Doc, nie mehrere zugleich).
 * - Mit Live-Änderungen zählt der Live-Stand: über LiveDocs (das Y.Doc direkt, ohne Vollumwandlung auszuwerten).
 */
import { gunzipSync } from "node:zlib";
import type * as Y from "yjs";
import { migrateDocument, type MoqliDocument } from "@moqli/model";
import type { LiveDocs } from "./livedoc.ts";
import type { FileStore } from "./storage.ts";

export interface FileStateReader<T> {
  /** gespeicherter Stand (gilt nur für diesen Aufruf, danach freigegeben) */
  doc(doc: MoqliDocument): T;
  /** Live-Stand mit Änderungen seit der Version */
  ydoc(yd: Y.Doc): T;
}

export async function readFileState<T>(d: { live: Pick<LiveDocs, "snapshot" | "dirty" | "document" | "isPagedFile">; files: Pick<FileStore, "readClientDocument"> }, fileId: string, read: FileStateReader<T>): Promise<T> {
  if (!(await d.live.dirty(fileId))) {
    const gz = await d.files.readClientDocument(fileId);
    if (gz) return read.doc(migrateDocument(JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument));
  }
  // seitenweise: zusammengesetzt ohne Gesamtsicht und ohne alle Seiten-Docs (nur schwach gemerkt, docs/19 Phase 4)
  if (await d.live.isPagedFile(fileId)) return read.doc((await d.live.document(fileId)).doc);
  return read.ydoc((await d.live.snapshot(fileId)).ydoc);
}
