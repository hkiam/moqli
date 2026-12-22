/**
 * Alte Live-Stände nach großen Änderungen freigeben (Strang U, docs/19).
 *
 * Der Viewer ist eine große Komponente; V8 legt alle Closures eines Render-Durchlaufs in einen gemeinsamen Kontext.
 * Jede gemerkte Closure eines früheren Durchlaufs (useCallback/useMemo, Effekt-Aufräumer, Props älterer Fibers) hält
 * deshalb dessen ganzen Kontext fest – samt `live` (Dokumentstand und Kindindex) und Szene. Nach dem Freigeben einer
 * großen Seite blieben so alle ihre Knoten im Speicher (100k: ≈ 114 MB statt ≈ 30 MB), bis zufällig alle diese
 * Closures neu entstehen. Statt hunderte Rückrufe einzeln über Refs zu entkoppeln, werden die schweren Daten der alten
 * Stände geleert:
 * - Dokumentstände: `DocMirror.forgetHistory` – alte Stände lesen danach den neuesten Stand.
 * - Kindindex: Wird er nach einer großen Änderung neu aufgebaut, wird die abgelöste Kette geleert.
 *
 * Erst nach dem Commit des neuen Stands und erst, wenn kein vorher/nachher-Vergleich mehr aussteht (`pending`).
 */
import { VersionedMap, type Node, type NodeId } from "@moqli/model";

/** Ab so vielen geänderten Knoten gilt eine Änderung als groß (Seite geladen oder freigegeben) */
export const LARGE_CHANGE = 2000;

export class HistoryForgetter {
  private chains: VersionedMap<NodeId, Node[]>[] = [];
  private due = false;

  /**
   * Nach jeder Änderung des Spiegels: `before`/`after` Kindindex vor und nach der Änderung. Ein neu aufgebauter Index
   * (neue Kette) löst die alte Kette ab; große Änderungen machen das Vergessen alter Dokumentstände fällig.
   */
  note(before: Map<NodeId, Node[]>, after: Map<NodeId, Node[]>, changed: number): void {
    if (before !== after && before instanceof VersionedMap && before.canAdvance) this.chains.push(before);
    if (!changed || changed > LARGE_CHANGE) this.due = true;
  }

  /**
   * Nach dem Commit: fällige Freigaben ausführen, wenn kein Vergleich mit einem alten Stand mehr aussteht. Ketten, zu
   * denen ein noch gebrauchter Index gehört (`keep`, z. B. der Index des geladenen Stands), bleiben unberührt.
   */
  run(mirror: { forgetHistory(): void } | undefined, pending: boolean, keep: readonly unknown[] = []): boolean {
    if (!this.due || pending || !mirror) return false;
    this.due = false;
    for (const c of this.chains.splice(0)) if (!keep.some((k) => c.sameChain(k))) c.releaseChain();
    mirror.forgetHistory();
    return true;
  }
}
