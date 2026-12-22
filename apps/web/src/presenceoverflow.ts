/** Avatar-Überlauf im Kopf (Welle 13.4): höchstens `max` Plätze, sonst `max − 1` Avatare und „+n“. */

/**
 * Teilt die Anwesenden auf: sichtbar und Überlauf. Bevorzugt sichtbar bleiben die Person, der ich folge, und wer
 * Spotlight präsentiert (`pinned`), danach die Reihenfolge der Liste.
 */
export function splitPresence<T extends { clientId: string }>(list: T[], max: number, pinned: (string | undefined)[] = []): { shown: T[]; rest: T[] } {
  if (list.length <= max) return { shown: list, rest: [] };
  const slots = Math.max(0, max - 1);
  const want = new Set(pinned.filter((x): x is string => !!x));
  const first = list.filter((p) => want.has(p.clientId)).slice(0, slots);
  const chosen = new Set(first.map((p) => p.clientId));
  for (const p of list) { if (chosen.size >= slots) break; chosen.add(p.clientId); }
  return { shown: list.filter((p) => chosen.has(p.clientId)), rest: list.filter((p) => !chosen.has(p.clientId)) };
}

/** Beschriftung am Überlaufknopf, z. B. „+3“ */
export const overflowLabel = (n: number) => (n > 99 ? "+99" : `+${n}`);
