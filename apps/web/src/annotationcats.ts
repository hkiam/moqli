/**
 * Kategorien der Annotationen ins Live-Dokument schreiben (Welle 14.1): ein Rückgängig-Schritt je Änderung.
 */
import { categoryEntries, setTableEntries, type AnnotationCategory } from "@moqli/model";
import { LOCAL, type LiveSession } from "./livesync.ts";

export function writeAnnotationCategories(session: LiveSession, list: readonly AnnotationCategory[]) {
  if (!list.length) return;
  session.undo.stopCapturing();
  setTableEntries(session.ydoc, "annotationCategories", categoryEntries(session.mirror.doc, list), LOCAL);
  session.undo.stopCapturing();
}
