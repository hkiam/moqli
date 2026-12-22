/**
 * Verankerung neuer Kommentare an einer Ebene (wie Figma): Gespeichert werden die absolute Position (`x`/`y`, bleibt
 * für ältere Clients und als Rückfall bei gelöschter Ebene) und der Versatz zur linken oberen Ecke des Rahmens der
 * Ebene `nodeAddress` (`offsetX`/`offsetY`). Der Viewer zeigt den Pin an „aktueller Rahmen + Versatz“, er wandert also
 * mit, wenn der Frame verschoben wird.
 *
 * Altkommentare ohne Versatz bleiben absolut – aus ihrer Position lässt sich die damalige Lage der Ebene nicht
 * zurückrechnen. Nennt ein Aufrufer (REST, MCP, Agent) nur die Ebene, ergibt sich die Position aus deren Rahmen.
 */
import { boundsOfAddress, type MoqliDocument } from "@moqli/model";
import { httpError } from "./access.ts";

export interface Placement { pageId: string | undefined; x: number | undefined; y: number | undefined; offsetX: number | null; offsetY: number | null }

interface PlacementInput {
  pageId?: string | undefined; nodeAddress?: string | undefined;
  x?: number | undefined; y?: number | undefined; offsetX?: number | undefined; offsetY?: number | undefined;
}

/** Braucht die Verankerung das Dokument (fehlt Position oder Versatz)? */
export function needsDocument(b: PlacementInput): boolean {
  if (!b.nodeAddress) return false;
  const hasPos = !!b.pageId && b.x !== undefined && b.y !== undefined;
  const hasOff = b.offsetX !== undefined && b.offsetY !== undefined;
  return !(hasPos && hasOff);
}

/**
 * Seite, Position und Versatz eines neuen Kommentars. `doc` nur nötig, wenn `needsDocument` zutrifft.
 * Wirft 404, wenn nur eine unbekannte Ebene genannt ist (ohne Position lässt sich der Kommentar nicht setzen).
 */
export function placeComment(doc: MoqliDocument | undefined, b: PlacementInput): Placement {
  const hasPos = !!b.pageId && b.x !== undefined && b.y !== undefined;
  const hasOff = b.offsetX !== undefined && b.offsetY !== undefined;
  if (!b.nodeAddress) return { pageId: b.pageId, x: b.x, y: b.y, offsetX: null, offsetY: null };
  if (hasPos && hasOff) return { pageId: b.pageId, x: b.x, y: b.y, offsetX: b.offsetX!, offsetY: b.offsetY! };
  const anchor = b.nodeAddress.split(";")[0]!;
  const node = doc?.nodes[anchor];
  if (!doc || !node) {
    // Ebene schon gelöscht: mit Position bleibt der Kommentar absolut, ohne geht es nicht
    if (hasPos) return { pageId: b.pageId, x: b.x, y: b.y, offsetX: null, offsetY: null };
    throw httpError(404, `Knoten ${anchor} nicht gefunden`);
  }
  let pageId = b.pageId;
  if (!pageId) {
    let cur: MoqliDocument["nodes"][string] | undefined = node;
    for (let i = 0; cur && cur.type !== "page" && i < 1000; i++) cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
    pageId = cur?.id;
  }
  const box = boundsOfAddress(doc, b.nodeAddress);
  if (!box) {
    // Adresse im Instanz-Innenleben nicht auflösbar: ohne Versatz an die Instanz selbst
    const base = boundsOfAddress(doc, anchor)!;
    return { pageId, x: b.x ?? base.x, y: b.y ?? base.y, offsetX: null, offsetY: null };
  }
  if (hasPos) return { pageId, x: b.x, y: b.y, offsetX: b.x! - box.x, offsetY: b.y! - box.y };
  const offsetX = b.offsetX ?? 0, offsetY = b.offsetY ?? 0;
  return { pageId, x: box.x + offsetX, y: box.y + offsetY, offsetX, offsetY };
}
