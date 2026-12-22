/**
 * Lage von Kommentar-Pins wie in Figma: Ein Kommentar an einer Ebene merkt sich seinen Versatz zur linken oberen
 * Ecke ihres Rahmens (`offsetX`/`offsetY`). Angezeigt wird er immer an der aktuellen Lage der Ebene plus Versatz –
 * verschiebt jemand den Frame, wandert der Pin mit.
 *
 * Altkommentare (ohne Versatz, vor der Verankerung angelegt) bleiben an ihrer gespeicherten Position: Aus ihr lässt
 * sich nicht mehr ablesen, wo die Ebene beim Anlegen lag. Ist die Ebene gelöscht (oder ausgeblendet), fällt der Pin
 * auf die zuletzt bekannte Lage in dieser Sitzung zurück, sonst auf die gespeicherte Position.
 */
import type { Comment } from "./api.ts";

export interface Box { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }

/** Rahmen einer Ebene (Adresse wie in der Szene, auch Instanz-Innenleben „a;b“) in Seitenkoordinaten. */
export type BoundsOf = (address: string) => Box | undefined;

type Anchored = Pick<Comment, "x" | "y" | "nodeAddress"> & { offsetX?: number | null | undefined; offsetY?: number | null | undefined };

/** Versatz eines Punkts zur Ebene, an die ein neuer Kommentar geheftet wird (undefined: Ebene unbekannt). */
export function anchorOffset(x: number, y: number, bounds: Box | undefined): { offsetX: number; offsetY: number } | undefined {
  return bounds ? { offsetX: x - bounds.x, offsetY: y - bounds.y } : undefined;
}

/** Ist der Kommentar an einer Ebene verankert (neues Format mit Versatz)? */
export const isAnchored = (c: Anchored): boolean =>
  !!c.nodeAddress && typeof c.offsetX === "number" && typeof c.offsetY === "number";

/**
 * Aktuelle Lage eines Pins. `lastKnown`: zuletzt berechnete Lage je Kommentar-ID (wird hier fortgeschrieben),
 * damit ein Pin nach dem Löschen seiner Ebene nicht an die alte Anlegeposition zurückspringt.
 */
export function pinPosition(c: Anchored & { id?: string }, boundsOf: BoundsOf, lastKnown?: Map<string, Point>): Point | undefined {
  if (isAnchored(c)) {
    const b = boundsOf(c.nodeAddress!);
    if (b) {
      const p = { x: b.x + c.offsetX!, y: b.y + c.offsetY! };
      if (c.id && lastKnown) lastKnown.set(c.id, p);
      return p;
    }
    const last = c.id ? lastKnown?.get(c.id) : undefined;
    if (last) return last;
  }
  return c.x !== null && c.y !== null ? { x: c.x, y: c.y } : undefined;
}
