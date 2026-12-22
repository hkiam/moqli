/**
 * Zwischenspeicher der Bibliotheksanalyse (Welle 17.2): Nutzungswerte je Bibliothek und nutzender Datei
 * (`libraryDocStats`) in `library_file_stats`, gültig solange die Änderungsmarke passt. Die Marke setzt sich aus
 * dem Datei-Stand (Version, Live-Änderung, Zurücksetzen) und der Bibliotheksversion zusammen – Speichern oder
 * Bearbeiten der Datei und eine neue Veröffentlichung der Bibliothek machen den Eintrag damit ungültig.
 *
 * Eine Analyse rechnet veraltete Einträge innerhalb eines Zeitbudgets sofort neu; der Rest wird im Hintergrund
 * nacheinander berechnet. Bis dahin gilt der alte Wert (falls vorhanden) und die Antwort meldet `pending`.
 */
import { libraryDocStats, libraryStatsOfYDoc, libraryUsage, type LibraryDocStats } from "@moqli/model";
import type { Sql } from "./db.ts";
import { readFileState } from "./filestate.ts";
import type { LiveDocs } from "./livedoc.ts";
import type { FileStore } from "./storage.ts";
import type { FileStats } from "./libanalytics.ts";

/** Änderungsmarke einer Datei (SQL über files f und live_docs ld): ändert sich mit jeder Live-Änderung, Version und jedem Zurücksetzen */
export const USAGE_MARKER = "concat_ws('|', f.updated_at, ld.base_version, ld.last_change, ld.updated_at)";

export interface CacheEntry { marker: string; version: number | null; stats: LibraryDocStats; computedAt: Date }
export interface StatsFile { fileId: string; name: string }
export interface CollectResult {
  files: FileStats[];
  /** Dateien, deren Werte noch im Hintergrund berechnet werden (veraltet oder noch nie berechnet) */
  pending: number;
  /** ältester Berechnungszeitpunkt der verwendeten Werte (null: nichts berechnet) */
  computedAt: Date | null;
  /** aus dem Zwischenspeicher übernommen bzw. jetzt neu berechnet */
  cached: number;
  computed: number;
}

/**
 * Entscheidung je Datei (reine Logik): gültiger Eintrag → übernehmen; sonst neu rechnen, solange das Budget reicht;
 * danach den veralteten Wert zeigen (falls vorhanden) und im Hintergrund nachrechnen.
 */
export function planEntry(entry: CacheEntry | undefined, marker: string, budgetLeft: boolean): "cached" | "compute" | "stale" | "missing" {
  if (entry && entry.marker === marker) return "cached";
  if (budgetLeft) return "compute";
  return entry ? "stale" : "missing";
}

export class LibraryStatsCache {
  private queue = new Map<string, { libraryId: string; fileId: string }>();
  private running: Promise<void> | undefined;
  /** Hintergrund anhalten (Tests: Verhalten mit wartenden Einträgen prüfen) */
  paused = false;

  constructor(private readonly d: { sql: Sql; live: LiveDocs; files: Pick<FileStore, "readClientDocument"> }) {}

  /**
   * Nutzungswerte einer Datei: gespeicherter Stand ohne Live-Änderungen bzw. direkt aus dem Live-Dokument (schmales
   * Gerüst, Knoten einzeln) – ohne Vollumwandlung und ohne das Dokument über die Berechnung hinaus zu halten (docs/19)
   */
  private stateOf(libraryId: string, fileId: string): Promise<{ version: number | null; stats: LibraryDocStats }> {
    return readFileState(this.d, fileId, {
      doc: (doc) => ({ version: libraryUsage(doc).get(libraryId)?.version ?? null, stats: libraryDocStats(doc, libraryId) }),
      ydoc: (yd) => libraryStatsOfYDoc(yd, libraryId),
    });
  }

  /** Marken und Einträge für die Dateien einer Bibliothek in einer Abfrage */
  private async markers(libraryId: string, fileIds: string[]) {
    const rows = await this.d.sql.query<{ id: string; marker: string; c_marker: string | null; c_version: number | null; c_stats: LibraryDocStats | null; c_at: Date | null }>(
      `select f.id, concat_ws('#', ${USAGE_MARKER}, (select l.version from libraries l where l.file_id = $1)) as marker,
              c.marker as c_marker, c.version as c_version, c.stats as c_stats, c.computed_at as c_at
       from files f left join live_docs ld on ld.file_id = f.id
       left join library_file_stats c on c.library_id = $1 and c.file_id = f.id
       where f.id = any($2::uuid[])`, [libraryId, fileIds]);
    return new Map(rows.map((r) => [r.id, {
      marker: r.marker,
      entry: r.c_marker !== null && r.c_stats ? { marker: r.c_marker, version: r.c_version, stats: r.c_stats, computedAt: new Date(r.c_at!) } as CacheEntry : undefined,
    }]));
  }

  /** Werte einer Datei aus dem aktuellen Stand berechnen und ablegen */
  private async compute(libraryId: string, fileId: string, marker: string): Promise<CacheEntry> {
    const e: CacheEntry = { marker, ...(await this.stateOf(libraryId, fileId)), computedAt: new Date() };
    await this.d.sql.query(
      `insert into library_file_stats (library_id, file_id, marker, version, stats, computed_at) values ($1, $2, $3, $4, $5, $6)
       on conflict (library_id, file_id) do update set marker = excluded.marker, version = excluded.version, stats = excluded.stats, computed_at = excluded.computed_at`,
      [libraryId, fileId, marker, e.version, JSON.stringify(e.stats), e.computedAt]);
    return e;
  }

  /**
   * Nutzungswerte der Dateien (Reihenfolge bleibt). `deadline` (Date.now()-Zeit in ms) begrenzt das
   * sofortige Nachrechnen; ohne Deadline wird alles sofort gerechnet. `noCache` rechnet ohne Zwischenspeicher
   * (wie vor Welle 17.2 – nur für Messungen).
   */
  async collect(libraryId: string, list: StatsFile[], opts: { deadline?: number; noCache?: boolean } = {}): Promise<CollectResult> {
    const out: FileStats[] = [];
    if (opts.noCache) {
      for (const f of list) out.push({ ...f, ...(await this.stateOf(libraryId, f.fileId)) });
      return { files: out, pending: 0, computedAt: new Date(), cached: 0, computed: list.length };
    }
    const marks = list.length ? await this.markers(libraryId, list.map((f) => f.fileId)) : new Map();
    let pending = 0, cached = 0, computed = 0;
    let oldest: Date | null = null;
    for (const f of list) {
      const m = marks.get(f.fileId);
      if (!m) continue;
      const plan = planEntry(m.entry, m.marker, opts.deadline === undefined || Date.now() < opts.deadline);
      let e: CacheEntry | undefined;
      if (plan === "cached") { e = m.entry; cached++; }
      else if (plan === "compute") { e = await this.compute(libraryId, f.fileId, m.marker); computed++; }
      else { e = m.entry; pending++; this.enqueue(libraryId, f.fileId); }
      if (!e) continue;
      if (!oldest || e.computedAt < oldest) oldest = e.computedAt;
      out.push({ ...f, version: e.version, stats: e.stats });
    }
    return { files: out, pending, computedAt: oldest, cached, computed };
  }

  /** Einträge einer Bibliothek bzw. Organisation verwerfen („Neu berechnen“) */
  async invalidate(libraryIds: string[]) {
    if (libraryIds.length) await this.d.sql.query("update library_file_stats set marker = '' where library_id = any($1::uuid[])", [libraryIds]);
  }

  /** Datei zum Nachrechnen vormerken; läuft nacheinander im Hintergrund */
  enqueue(libraryId: string, fileId: string) {
    this.queue.set(`${libraryId}|${fileId}`, { libraryId, fileId });
    if (!this.paused) this.kick();
  }

  /** Alle nutzenden Dateien einer Bibliothek vormerken (nach einer Veröffentlichung: im Voraus aufwärmen) */
  async warm(libraryId: string) {
    const rows = await this.d.sql.query<{ file_id: string }>("select file_id from library_file_stats where library_id = $1", [libraryId]);
    for (const r of rows) this.enqueue(libraryId, r.file_id);
  }

  /** Wie viele Einträge noch warten */
  get waiting() { return this.queue.size; }

  /** Wartet, bis der Hintergrund leer ist (Tests, Herunterfahren) */
  async idle() {
    this.paused = false;
    this.kick();
    while (this.running) await this.running;
  }

  /** Hintergrund anhalten und laufende Berechnung abwarten (Herunterfahren) */
  async stop() {
    this.paused = true;
    this.queue.clear();
    while (this.running) await this.running;
  }

  private kick() {
    if (this.running || !this.queue.size) return;
    this.running = (async () => {
      try {
        while (this.queue.size && !this.paused) {
          const [k, job] = this.queue.entries().next().value!;
          this.queue.delete(k);
          try {
            const m = (await this.markers(job.libraryId, [job.fileId])).get(job.fileId);
            if (m && m.entry?.marker !== m.marker) await this.compute(job.libraryId, job.fileId, m.marker);
          } catch { /* gelöschte Datei o. Ä.: beim nächsten Aufruf erneut */ }
          // dem Server zwischen zwei Dateien Luft lassen
          await new Promise<void>((r) => setImmediate(r));
        }
      } finally { this.running = undefined; }
      if (this.queue.size && !this.paused) this.kick();
    })();
  }
}
