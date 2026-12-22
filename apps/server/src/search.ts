/**
 * Suche im Dateibrowser (Welle 11.1): Treffer für Dateien, Projekte und Personen bewerten.
 * Groß-/Kleinschreibung und Akzente zählen nicht („Ubersicht“ findet „Übersicht“); jedes Suchwort muss vorkommen.
 * Reihenfolge: genau gleich, Anfang des Namens, Anfang eines Wortes, irgendwo im Namen.
 */

/** Klein, ohne Akzente und Umlaut-Punkte (ä → a), Leerraum zusammengefasst */
export function normalizeSearch(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Bewertung eines Textes (kleiner ist besser); `undefined`, wenn nicht jedes Suchwort vorkommt */
export function matchScore(text: string, query: string): number | undefined {
  const t = normalizeSearch(text), q = normalizeSearch(query);
  if (!q) return undefined;
  const words = q.split(" ");
  if (!words.every((w) => t.includes(w))) return undefined;
  if (t === q) return 0;
  if (t.startsWith(q)) return 1;
  if (words.every((w) => t.startsWith(w) || t.includes(` ${w}`) || new RegExp(`[^\\p{L}\\p{N}]${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(t))) return 2;
  return 3;
}

/**
 * Treffer bewerten und sortieren: Bewertung, dann `tie` (z. B. zuletzt geändert zuerst), dann Name.
 * `texts` liefert einen oder mehrere durchsuchbare Texte (z. B. Name und E-Mail); der beste zählt.
 */
export function rankMatches<T>(items: T[], query: string, texts: (t: T) => string[], limit: number, tie?: (a: T, b: T) => number): T[] {
  const scored: { item: T; score: number; name: string }[] = [];
  for (const item of items) {
    const all = texts(item);
    let best: number | undefined;
    for (const x of all) {
      const s = matchScore(x, query);
      if (s !== undefined && (best === undefined || s < best)) best = s;
    }
    if (best !== undefined) scored.push({ item, score: best, name: all[0] ?? "" });
  }
  scored.sort((a, b) => a.score - b.score || (tie ? tie(a.item, b.item) : 0) || a.name.localeCompare(b.name, "de"));
  return scored.slice(0, limit).map((x) => x.item);
}
