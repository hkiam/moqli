/**
 * Listen im Inspektor (Füllungen, Konturfarben, Effekte) umsortieren. Gezählt wird in der angezeigten Reihenfolge:
 * Ein „Einfügeplatz“ (slot) 0 … n liegt vor der Zeile mit diesem Index, n hinter der letzten Zeile.
 * Füllungen und Konturfarben zeigt der Inspektor wie Figma umgekehrt an (oberste Zeile = letzte Farbe im Modell).
 */

/** Element `from` an den Einfügeplatz `slot` verschieben; ohne Wirkung kommt dieselbe Liste zurück */
export function moveItem<T>(list: readonly T[], from: number, slot: number): readonly T[] {
  if (from < 0 || from >= list.length) return list;
  const to = Math.min(list.length, Math.max(0, slot));
  if (to === from || to === from + 1) return list;
  const out = list.filter((_, k) => k !== from);
  out.splice(to > from ? to - 1 : to, 0, list[from]!);
  return out;
}

/** Wie `moveItem`, aber für eine umgekehrt angezeigte Liste (Indizes und Plätze in Anzeige-Reihenfolge) */
export function moveItemReversed<T>(list: readonly T[], from: number, slot: number): readonly T[] {
  const shown = [...list].reverse();
  const moved = moveItem(shown, from, slot);
  return moved === shown ? list : [...moved].reverse();
}

/** Ein Schritt nach oben (−1) oder unten (+1) in der Anzeige, wie ⌥↑/⌥↓ */
export function stepSlot(from: number, dir: -1 | 1): number {
  return dir < 0 ? from - 1 : from + 2;
}

/** Neue Anzeige-Position eines Elements nach dem Verschieben an `slot` */
export function landedAt(from: number, slot: number, length: number): number {
  const to = Math.min(length, Math.max(0, slot));
  if (to === from || to === from + 1) return from;
  return to > from ? to - 1 : to;
}

/** Einfügeplatz für einen Zeiger auf Höhe y: vor der ersten Zeile, deren Mitte unterhalb liegt */
export function slotAt(y: number, rows: readonly { top: number; bottom: number }[]): number {
  const k = rows.findIndex((r) => y < (r.top + r.bottom) / 2);
  return k < 0 ? rows.length : k;
}
