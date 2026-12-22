/**
 * Zeitverlauf der Bibliotheksanalyse (Welle 9.4): Wochenreihe für die Anzeige, mit ehrlichen Lücken für Wochen
 * ohne Erfassung. Reine Logik ohne React.
 */
import type { AnalysisFreshness, LibraryHistory, LibraryTotals } from "./api.ts";

export interface WeekBar { week: string; value: number | null; publications: number }

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** Montag der Woche (UTC) */
export function mondayOf(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
}

/**
 * Die letzten `weeks` Wochen bis `now`: Wert der Kennzahl je Woche (null = nicht erfasst) und Veröffentlichungen.
 * Reicht der Verlauf weiter zurück als die erste Erfassung, bleiben die frühen Wochen leer statt geschätzt.
 */
export function weekSeries(h: LibraryHistory, metric: keyof LibraryTotals, now = new Date(), weeks = 12): WeekBar[] {
  const end = mondayOf(now);
  const byWeek = new Map(h.history.map((p) => [p.week, p[metric]]));
  const pubs = new Map(h.publications.map((p) => [p.week, p.count]));
  const out: WeekBar[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const week = addDays(end, -7 * i);
    out.push({ week, value: byWeek.get(week) ?? null, publications: pubs.get(week) ?? 0 });
  }
  return out;
}

/** Veränderung der Kennzahl seit der ersten erfassten Woche (für „+12 seit …“), sonst undefined */
export function trend(h: LibraryHistory, metric: keyof LibraryTotals): { since: string; delta: number } | undefined {
  if (h.history.length < 2) return undefined;
  const first = h.history[0]!, last = h.history[h.history.length - 1]!;
  return { since: first.week, delta: last[metric] - first[metric] };
}

/** Datum kurz („17.11.“) */
export const shortDate = (iso: string) => { const [, m, d] = iso.split("-"); return `${Number(d)}.${Number(m)}.`; };

/** Zeitspanne seit `iso` als „gerade eben“, „vor 5 Min.“, „vor 2 Std.“, „vor 3 Tagen“ */
export function ago(iso: string, now = Date.now()): string {
  const d = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (d < 60) return "gerade eben";
  if (d < 3600) return `vor ${Math.floor(d / 60)} Min.`;
  if (d < 86400) return `vor ${Math.floor(d / 3600)} Std.`;
  const days = Math.floor(d / 86400);
  return `vor ${days} ${days === 1 ? "Tag" : "Tagen"}`;
}

/**
 * Stand der Analyse (Welle 17.2): „Stand: vor 5 Min.“ (ältester Wert, den die Anzeige verwendet) und – solange der
 * Hintergrund rechnet – wie viele Dateien noch fehlen bzw. ältere Werte zeigen.
 */
export function freshnessText(f: AnalysisFreshness, now = Date.now()): { stand: string; pending: string | null } {
  const stand = f.computedAt ? `Stand: ${ago(f.computedAt, now)}` : "Stand: noch nicht berechnet";
  const pending = f.pending > 0 ? `${f.pending} ${f.pending === 1 ? "Datei wird" : "Dateien werden"} im Hintergrund neu berechnet …` : null;
  return { stand, pending };
}

/** Wartezeit bis zum nächsten Nachladen, solange der Hintergrund rechnet (sonst null) */
export function pollDelay(f: AnalysisFreshness, attempt: number): number | null {
  if (f.pending <= 0) return null;
  return Math.min(10_000, 1500 * 2 ** Math.min(attempt, 3));
}
