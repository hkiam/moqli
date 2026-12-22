/**
 * Bibliotheksanalyse (Welle 9.4): Nutzung je Komponente, Stil und Variable über alle nutzenden Dateien,
 * Abkopplungen (abgelöste Instanzen) und Zeitverlauf je Woche. Reine Rechnung ohne Datenbank – `Libraries`
 * sammelt die Werte je Datei (`libraryDocStats`) und speichert den Wochenstand in `library_stats`.
 */
import type { LibraryDocStats } from "@moqli/model";

export interface FileStats { fileId: string; name: string; version: number | null; stats: LibraryDocStats }

export interface UseEntry { key: string; name: string; uses: number; files: number; fileIds: string[] }
export interface DetachedEntry { fileId: string; file: string; nodeId: string; name: string; component: string; key: string; at: string }
export interface Totals { files: number; instances: number; styleUses: number; variableUses: number; detached: number }
export interface WeekPoint extends Totals { week: string }

export interface LibraryAnalytics {
  components: UseEntry[];
  styles: UseEntry[];
  variables: UseEntry[];
  detached: DetachedEntry[];
  totals: Totals;
}

/** Summen über alle Dateien; je Eintrag Verwendungen, Zahl der Dateien und (bis zu 20) Datei-IDs */
export function aggregateLibraryStats(files: FileStats[]): LibraryAnalytics {
  const sum = (pick: (s: LibraryDocStats) => { key: string; name: string; uses: number }[]) => {
    const m = new Map<string, UseEntry>();
    for (const f of files) {
      for (const e of pick(f.stats)) {
        const x = m.get(e.key) ?? { key: e.key, name: e.name, uses: 0, files: 0, fileIds: [] };
        x.uses += e.uses;
        if (e.uses) { x.files++; if (x.fileIds.length < 20) x.fileIds.push(f.fileId); }
        m.set(e.key, x);
      }
    }
    return [...m.values()].sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
  };
  const components = sum((s) => s.components), styles = sum((s) => s.styles), variables = sum((s) => s.variables);
  const detached = files.flatMap((f) => f.stats.detached.map((d) => ({ fileId: f.fileId, file: f.name, nodeId: d.nodeId, name: d.name, component: d.component, key: d.key, at: d.at })))
    .sort((a, b) => b.at.localeCompare(a.at));
  const total = (l: UseEntry[]) => l.reduce((n, e) => n + e.uses, 0);
  return {
    components, styles, variables, detached,
    totals: { files: files.length, instances: total(components), styleUses: total(styles), variableUses: total(variables), detached: detached.length },
  };
}

/** Montag der Woche (UTC) als „JJJJ-MM-TT“ */
export function weekOf(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
}

/** Veröffentlichungen je Woche (aus dem Versionsverlauf – der reicht zurück bis zur ersten Version mit Verlauf) */
export function publicationsByWeek(dates: Date[]): { week: string; count: number }[] {
  const m = new Map<string, number>();
  for (const d of dates) { const w = weekOf(d); m.set(w, (m.get(w) ?? 0) + 1); }
  return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([week, count]) => ({ week, count }));
}
