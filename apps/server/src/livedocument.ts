/** Live-Stand einer Datei (auch ungespeicherte Änderungen aus dem Editor) mit Bildern und Pfaden des gespeicherten Stands */
import type * as Y from "yjs";
import { buildChildIndex, fromYDoc, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import type { DocumentService, LoadedDocument } from "./documents.ts";
import type { LiveDocs } from "./livedoc.ts";

/**
 * Dokument eines Live-Stands, gemerkt je Y.Doc und Änderungszähler: Lesende Anfragen (Bilder, Struktur, Code, Agenten)
 * teilen sich dasselbe Dokument, bis sich der Live-Stand ändert – statt es bei großen Dateien je Anfrage neu aus dem
 * Y.Doc zu lesen. Wie beim Merkspeicher von DocumentService.load gilt das Ergebnis als unveränderlich.
 */
const docs = new WeakMap<Y.Doc, { rev: number; doc: MoqliDocument }>();
export function liveDocumentOf(snap: { ydoc: Y.Doc; rev?: number }): MoqliDocument {
  if (snap.rev === undefined) return fromYDoc(snap.ydoc);
  const hit = docs.get(snap.ydoc);
  if (hit?.rev === snap.rev) return hit.doc;
  const doc = fromYDoc(snap.ydoc);
  docs.set(snap.ydoc, { rev: snap.rev, doc });
  return doc;
}

/**
 * Gemerkter Live-Stand einer Datei (nur lesen – das Dokument teilen sich alle lesenden Anfragen bis zur nächsten
 * Änderung). Seitenweise Live-Stände werden dafür aus Kopf und Seiten zusammengesetzt, ohne Gesamtsicht.
 */
export async function liveDocument(live: Pick<LiveDocs, "document">, id: string): Promise<MoqliDocument> {
  // seitenweise: unveränderte Seiten teilen die Knoten des gespeicherten Stands (einmal geladen) – docs/19 Phase 4
  return (await live.document(id, { shareSaved: true })).doc;
}

/** Kinderindex je (unveränderlichem) Dokument, gemerkt – zu liveDocument/liveDocumentOf */
const childIndexes = new WeakMap<MoqliDocument, Map<NodeId, Node[]>>();
export function childIndexOf(doc: MoqliDocument): Map<NodeId, Node[]> {
  let c = childIndexes.get(doc);
  if (!c) childIndexes.set(doc, (c = buildChildIndex(doc)));
  return c;
}

/**
 * Seitenweise Live-Stände (`transient`) werden nur schwach gemerkt: gleichzeitige Anfragen teilen sich das Ergebnis,
 * danach gibt die Speicherbereinigung es frei (docs/19 Phase 4) – sonst hielte jede große Datei ihr ganzes Dokument
 * samt Kinderindex bis zur nächsten Änderung.
 */
const loaded = new WeakMap<object, { rev: number; saved: LoadedDocument; out?: LoadedDocument; ref?: WeakRef<LoadedDocument> }>();
export async function loadLiveDocument(docs: DocumentService, live: LiveDocs, id: string): Promise<LoadedDocument> {
  const saved = await docs.load(id);
  const snap = await live.document(id);
  const hit = loaded.get(snap.key);
  const kept = hit && hit.rev === snap.rev && hit.saved === saved ? hit.out ?? hit.ref?.deref() : undefined;
  if (kept) return kept;
  const doc = snap.doc;
  const document = { ...doc, paths: { ...saved.document.paths, ...doc.paths } };
  const out = { ...saved, document, children: buildChildIndex(document) };
  loaded.set(snap.key, snap.transient ? { rev: snap.rev, saved, ref: new WeakRef(out) } : { rev: snap.rev, saved, out });
  return out;
}
