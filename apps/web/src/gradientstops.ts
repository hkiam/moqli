/**
 * Farbstopps eines Verlaufs bearbeiten (Verlaufsleiste im Inspektor): Stopp mit der an der Stelle interpolierten
 * Farbe einsetzen, verschieben (geklemmt auf 0–100 %), entfernen (mindestens zwei bleiben). Alle Funktionen liefern
 * die Stopps nach Position sortiert und den Index des betroffenen Stopps in dieser Reihenfolge, damit die Auswahl
 * beim Überholen eines anderen Stopps mitwandert.
 */
import type { Color, ColorStop } from "@moqli/model";

/** Farbstopp (eine gebundene Farbvariable wandert beim Verschieben mit) */
export type Stop = ColorStop;
/** Stopps plus Index des bearbeiteten (gewählten) Stopps */
export interface StopEdit { stops: Stop[]; index: number }

/** Mindestanzahl der Stopps eines Verlaufs */
export const MIN_STOPS = 2;
/** Ab diesem Abstand (px) unterhalb der Leiste entfernt das Ziehen den Stopp */
export const REMOVE_DISTANCE = 32;

const clamp01 = (t: number) => (Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0);
/** Position auf 0,1 % runden (genug für das Positionsfeld, keine Fließkommareste im Dokument) */
const round = (t: number) => Math.round(t * 1000) / 1000;

/** Stabil nach Position sortiert (gleiche Positionen behalten ihre Reihenfolge) */
export function sortStops(stops: readonly Stop[]): Stop[] {
  return stops.map((s, i) => ({ s, i })).sort((a, b) => a.s.position - b.s.position || a.i - b.i).map(({ s }) => s);
}

/** Farbe des Verlaufs an Stelle t (0–1), linear zwischen den Nachbarstopps; außerhalb gilt der Randstopp */
export function colorAt(stops: readonly Stop[], t: number): Color {
  const s = sortStops(stops);
  if (!s.length) return { r: 0, g: 0, b: 0, a: 1 };
  const x = clamp01(t);
  if (x <= s[0]!.position) return { ...s[0]!.color };
  const last = s[s.length - 1]!;
  if (x >= last.position) return { ...last.color };
  const k = s.findIndex((q) => q.position > x);
  const a = s[k - 1]!, b = s[k]!;
  const f = b.position === a.position ? 0 : (x - a.position) / (b.position - a.position);
  const mix = (u: number, v: number) => u + (v - u) * f;
  return { r: mix(a.color.r, b.color.r), g: mix(a.color.g, b.color.g), b: mix(a.color.b, b.color.b), a: mix(a.color.a, b.color.a) };
}

/** Neuer Stopp an Stelle t mit der dort interpolierten Farbe */
export function insertStop(stops: readonly Stop[], t: number): StopEdit {
  const position = round(clamp01(t));
  const added: Stop = { position, color: colorAt(stops, position) };
  const sorted = sortStops([...stops, added]);
  return { stops: sorted, index: sorted.indexOf(added) };
}

/** Neuer Stopp in der Mitte der größten Lücke (Schaltfläche „Farbstopp“) */
export function insertStopInGap(stops: readonly Stop[]): StopEdit {
  const s = sortStops(stops);
  if (s.length < 2) return insertStop(s, s[0] && s[0].position < 0.5 ? 1 : 0);
  let best = 0;
  for (let k = 1; k < s.length - 1; k++) if (s[k + 1]!.position - s[k]!.position > s[best + 1]!.position - s[best]!.position) best = k;
  return insertStop(s, (s[best]!.position + s[best + 1]!.position) / 2);
}

/** Stopp `index` (in sortierter Reihenfolge) an Stelle t setzen, geklemmt auf 0–1 */
export function moveStop(stops: readonly Stop[], index: number, t: number): StopEdit {
  const s = sortStops(stops);
  const cur = s[index];
  if (!cur) return { stops: s, index };
  const moved: Stop = { ...cur, position: round(clamp01(t)) };
  const sorted = sortStops(s.map((q, k) => (k === index ? moved : q)));
  return { stops: sorted, index: sorted.indexOf(moved) };
}

/** Stopp um `deltaPercent` Prozentpunkte verschieben (Pfeiltasten: 1, mit ⇧ 10) */
export function nudgeStop(stops: readonly Stop[], index: number, deltaPercent: number): StopEdit {
  const cur = sortStops(stops)[index];
  if (!cur) return { stops: sortStops(stops), index };
  return moveStop(stops, index, Math.round(cur.position * 100 + deltaPercent) / 100);
}

/** Stopp entfernen; bleiben dann weniger als `MIN_STOPS`, ändert sich nichts (`undefined`) */
export function removeStop(stops: readonly Stop[], index: number): StopEdit | undefined {
  const s = sortStops(stops);
  if (s.length <= MIN_STOPS || index < 0 || index >= s.length) return undefined;
  const rest = s.filter((_, k) => k !== index);
  return { stops: rest, index: Math.min(index, rest.length - 1) };
}

/** Stelle (0–1) eines Zeigers über der Leiste */
export function positionInBar(clientX: number, bar: { left: number; width: number }): number {
  return bar.width > 0 ? clamp01((clientX - bar.left) / bar.width) : 0;
}
