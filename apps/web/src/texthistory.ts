/**
 * Rückgängig innerhalb einer Textbearbeitung (wie Figma): ⌘Z nimmt einen Tippschritt zurück, nicht einen Buchstaben.
 * Die Textarea ist ein gesteuertes Feld – ihr eigenes Rückgängig zerfällt in einzelne Zeichen. Ein neuer Schritt
 * beginnt nach einer Pause, beim Wechsel zwischen Schreiben und Löschen und wenn der Cursor springt oder eine
 * Markierung ersetzt wird. Nach dem Beenden der Bearbeitung ist sie weiter genau ein Schritt (`textundo.ts`).
 */
export interface TextSnap { value: string; sel: [number, number] }

export class TextHistory {
  private past: TextSnap[] = [];
  private future: TextSnap[] = [];
  private last = -Infinity;
  private kind: "insert" | "delete" | undefined;
  private caret: number | undefined;
  constructor(private readonly pauseMs = 1000) {}

  /** vor dem Übernehmen einer Eingabe: `before` ist der Stand davor, `after` der neue Text */
  change(before: TextSnap, after: string, now = Date.now()): void {
    // eine ersetzte Markierung zählt nicht als Löschen (Tippen über markiertem Text)
    const kind = after.length > before.value.length - (before.sel[1] - before.sel[0]) ? "insert" : "delete";
    const jump = before.sel[0] !== before.sel[1] || this.caret !== before.sel[0];
    if (!this.past.length || now - this.last > this.pauseMs || kind !== this.kind || jump) this.past.push(before);
    this.kind = kind;
    this.last = now;
    this.future = [];
  }

  /** Cursor nach der Eingabe: tippt man dort weiter, gehört es zum selben Schritt */
  settle(caret: number): void { this.caret = caret; }

  undo(current: TextSnap): TextSnap | undefined {
    const s = this.past.pop();
    if (!s) return undefined;
    this.future.push(current);
    this.reset();
    return s;
  }

  redo(current: TextSnap): TextSnap | undefined {
    const s = this.future.pop();
    if (!s) return undefined;
    this.past.push(current);
    this.reset();
    return s;
  }

  private reset() { this.kind = undefined; this.caret = undefined; this.last = -Infinity; }
}
