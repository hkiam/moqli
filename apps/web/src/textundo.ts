/**
 * Eine Textbearbeitung auf der Zeichenfläche ist genau ein Rückgängig-Schritt – auch wenn beim Tippen Pausen liegen
 * (sonst teilt der UndoManager nach `captureTimeout` in viele kleine Schritte). Abbrechen nimmt die ganze Bearbeitung
 * zurück, ohne frühere Schritte anzufassen.
 */
import type { UndoLike } from "./pagedundo.ts";

export interface EditStep {
  /** Bearbeitung beenden; `discard` nimmt alle Änderungen seit dem Beginn zurück */
  end(discard?: boolean): void;
}

/**
 * `hold`: auch `stopCapturing()` von Aufrufern dazwischen (z. B. Inspektor bei Mehrfachauswahl, „je Ebene setzen“)
 * schneidet den Schritt nicht – für das Ziehen am Feldnamen, das viele Änderungen hintereinander schickt.
 */
export function beginEditStep(undo: UndoLike, opts: { hold?: boolean } = {}): EditStep {
  undo.stopCapturing();
  const before = undo.undoStack.length;
  const timeout = undo.captureTimeout;
  undo.captureTimeout = Number.MAX_SAFE_INTEGER;
  const own = Object.prototype.hasOwnProperty.call(undo, "stopCapturing");
  const stop = undo.stopCapturing;
  if (opts.hold) undo.stopCapturing = () => {};
  let open = true;
  return {
    end(discard = false) {
      if (!open) return;
      open = false;
      if (opts.hold) { if (own) undo.stopCapturing = stop; else delete (undo as { stopCapturing?: unknown }).stopCapturing; }
      undo.captureTimeout = timeout;
      // nur zurücknehmen, wenn diese Bearbeitung einen Schritt angelegt hat (sonst träfe es den vorigen)
      if (discard && undo.undoStack.length > before) undo.undo();
      undo.stopCapturing();
    },
  };
}
