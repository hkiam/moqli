/**
 * Bruchindex für die Reihenfolge von Geschwistern: Zeichenketten, die per Codeeinheiten-Vergleich
 * sortiert werden (wie Figmas `position`). `between(a, b)` liefert einen Schlüssel echt zwischen a und b.
 * Neue Zeichen stammen bevorzugt aus dem druckbaren ASCII-Bereich; importierte Schlüssel dürfen beliebig sein.
 */
const MIN = 0x21, MAX = 0x7e;

/** Schlüssel zwischen a und b (a < b); null steht für „ganz vorne“ bzw. „ganz hinten“. */
export function between(a: string | null, b: string | null): string {
  const lo = a ?? "";
  if (b !== null && !(lo < b)) throw new Error(`Bruchindex: „${lo}“ liegt nicht vor „${b}“`);
  let prefix = "";
  for (let i = 0; ; i++) {
    const ca = i < lo.length ? lo.charCodeAt(i) : -1;
    const cb = b === null ? 0x10000 : b.charCodeAt(i);
    if (ca === cb) { prefix += String.fromCharCode(ca); continue; }
    const low = ca + 1, high = cb - 1;
    if (low <= high) {
      const l = Math.max(low, MIN), h = Math.min(high, MAX);
      // in der Mitte des freien druckbaren Bereichs; sonst so nah wie möglich daran
      const c = l <= h ? Math.floor((l + h) / 2) : h < l && high < MIN ? high : low;
      return prefix + String.fromCharCode(c);
    }
    // direkt benachbart: Zeichen von a übernehmen und dahinter Platz suchen
    if (ca < 0) throw new Error("Bruchindex: kein Platz vor einem Schlüssel aus Nullzeichen");
    return prefix + String.fromCharCode(ca) + between(lo.slice(i + 1) || null, null);
  }
}

/** n Schlüssel in Folge zwischen a und b */
export function betweenN(a: string | null, b: string | null, n: number): string[] {
  const out: string[] = [];
  let prev = a;
  for (let i = 0; i < n; i++) { prev = between(prev, b); out.push(prev); }
  return out;
}
