/**
 * Abgelegte Umkehrungen kreuzseitiger Live-Vorgänge (docs/19 Phase 6, Strang AC): Verschieben zwischen Seiten, Seite
 * duplizieren bzw. löschen (`LiveDocs.crossPage`, `POST /api/files/:id/live/ops`). Bis Strang AC lebten sie nur im
 * Speicher des Live-Stands – nach einem Neustart oder Entladen meldete Rückgängig 409. Jetzt liegen sie zusätzlich wie
 * „Felder setzen“ und „Ersetzen“ (serverops.ts) unter `files/<id>/live/ops/`:
 *
 *   crosspage-<opId>.json.gz           Verschieben (Elternteil und Position je Knoten) bzw. „Seite löschen“ (nur die ID)
 *   crosspage-restore-<opId>.json.gz   „Seite wiederherstellen“ (Umkehrung von „Seite löschen“): Seitenknoten und
 *                                      Y-Stand der gelöschten Seite – im kompakten Knotenformat (Standard) etwa so groß wie
 *                                      ihr gepackter Basisstand; gepackt im Thread-Pool. Über `RESTORE_MAX_BYTES` nur im
 *                                      Speicher (wie bisher).
 *
 * Gültigkeit wie bisher: Der Live-Stand prüft beim Anwenden, ob die Knoten bzw. Seiten noch passen (sonst 409). Verwirft
 * der Live-Stand `live/` (neue Version, Zurücksetzen, Formatwechsel bzw. Neu-Aufteilen), sind die abgelegten Vorgänge
 * weg; nur im Speicher gemerkte gelten nach dem Entladen nicht mehr (`storedOnly`). Beim Festschreiben verfallen die
 * Umkehrungen „Seite löschen“ (gelöschte Seiten werden dabei endgültig entfernt – wie im Speicher).
 */
import type { CrossPageOp } from "@moqli/model";
import type { BlobStore } from "./blobs.ts";
import { ServerOps, type ClaimedOp } from "./serverops.ts";

/** Gemerkter Vorgang: Umkehrung, Beschriftung des Rückgängig-Eintrags, auslösende Person */
export interface StoredCrossOp { inverse: CrossPageOp; label: string; by: string | null }

/** wie `MAX_OPS` in livedoc.ts */
const MAX = 100;
/** Y-Stand einer gelöschten Seite höchstens so groß ablegen (darüber nur im Speicher) */
export const RESTORE_MAX_BYTES = 64 * 1024 * 1024;

export const crossOps = new ServerOps<StoredCrossOp>("crosspage", MAX);
export const restoreOps = new ServerOps<StoredCrossOp>("crosspage-restore", MAX);

const storeOf = (op: StoredCrossOp) => (op.inverse.kind === "restore-page" ? restoreOps : crossOps);

/** Umkehrung ablegen (unter der Nummer, die der Live-Stand im Speicher benutzt); Fehler protokolliert ServerOps */
export async function rememberCrossOp(blobs: BlobStore, fileId: string, opId: string, op: StoredCrossOp): Promise<void> {
  const big = op.inverse.kind === "restore-page" && op.inverse.state.length > RESTORE_MAX_BYTES;
  // im Speicher hält ihn der Live-Stand selbst (`live.ops`, verfällt mit ihm) – hier nur ablegen
  if (!big) await storeOf(op).remember(blobs, fileId, op, { opId, memory: false });
}

/** Abgelegte Umkehrung zum Anwenden entnehmen (`done` nach Erfolg, `release` sonst); undefined = unbekannt */
export async function claimCrossOp(blobs: BlobStore, fileId: string, opId: string, storedOnly: boolean): Promise<ClaimedOp<StoredCrossOp> | undefined> {
  return (await restoreOps.claim(blobs, fileId, opId, { storedOnly })) ?? crossOps.claim(blobs, fileId, opId, { storedOnly });
}

/** Festschreiben: Umkehrungen „Seite löschen“ verfallen */
export async function forgetRestoreOps(blobs: BlobStore, fileId: string): Promise<void> {
  await restoreOps.clear(blobs, fileId);
}
