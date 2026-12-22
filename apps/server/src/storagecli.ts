/**
 * Kommandozeile: Umstellung auf Ablageformat v2 (docs/19 Phase 2.2, storagev2.ts).
 */
import type { FileStore } from "./storage.ts";

const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

/**
 * `moqli storage-v2`: Dateien auf Ablageformat v2 umstellen (lazy und umkehrbar, v1 bleibt liegen). Mit `--all` alle
 * Dateien (auch im Papierkorb), sonst die genannten. Exit 1, wenn eine Datei scheitert.
 */
export async function storageV2(files: FileStore, ids: string[], flags: Set<string>, log: (m: string) => void = console.log): Promise<number> {
  const dry = flags.has("--dry-run"), gc = flags.has("--gc");
  const list = flags.has("--all") ? await files.allIds() : ids;
  if (!list.length) { log("Welche Dateien? moqli storage-v2 --all | <datei-id> …"); return 1; }
  let failed = 0, converted = 0, bytes = 0;
  for (const id of list) {
    try {
      const r = await files.convertToV2(id, { dryRun: dry });
      const g = gc ? await files.gcV2(id, { dryRun: dry }) : undefined;
      if (r.current || r.versions.length) converted++;
      bytes += r.bytesWritten;
      const what = [r.current ? "aktueller Stand" : "", r.versions.length ? `Versionen ${r.versions.join(", ")}` : ""].filter(Boolean).join(", ") || "schon umgestellt";
      log(`${id}: ${what}; ${r.pagesWritten} Seiten-Blobs (${mb(r.bytesWritten)}${dry ? " unkomprimiert" : ""})${g ? `; ${g.removed.length} unbenutzte Blobs ${dry ? "würden entfernt" : "entfernt"}` : ""}`);
    } catch (e) {
      failed++;
      log(`${id}: Fehler – ${(e as Error).message}`);
    }
  }
  log(`${dry ? "Probelauf: " : ""}${converted} von ${list.length} Dateien ${dry ? "würden umgestellt" : "umgestellt"} (${mb(bytes)})${failed ? `, ${failed} mit Fehler` : ""}.`);
  return failed ? 1 : 0;
}
