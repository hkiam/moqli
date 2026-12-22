/**
 * Herkunft von Dokumentständen: Der Live-Spiegel (DocMirror) erzeugt je Änderung einen neuen Stand mit neuer
 * Knotentabelle, in dem sich nur wenige Knoten geändert haben. Werte, die eine ganze Datei durchsuchen (verwendete
 * Farb-Modes, veraltete Einträge, Musterquellen …), müssen dann nicht neu berechnet werden, wenn keiner der
 * geänderten Knoten für sie zählt – bei 100 000 Knoten spart das je Änderung und je Person zig Millisekunden.
 *
 * Der Vorgänger wird nur schwach gehalten, sonst blieben alle früheren Stände im Speicher.
 */
import type { MoqliDocument, Node, NodeId } from "./index.ts";

const lineage = new WeakMap<MoqliDocument, { prev: WeakRef<MoqliDocument>; changed: ReadonlySet<NodeId>; cut: number }>();
/** Zähler für `cutLineage`: Herkunft aus einer früheren Zählung gilt nicht mehr */
let cuts = 0;

/** `next` ist aus `prev` entstanden; außer den Knoten in `changed` sind die Knoten dieselben Objekte */
export function recordLineage(next: MoqliDocument, prev: MoqliDocument, changed: ReadonlySet<NodeId>): void {
  if (next === prev) return;
  lineage.set(next, { prev: new WeakRef(prev), changed, cut: cuts });
}

/**
 * Bisherige Herkunft ungültig machen (Strang U): Nach `DocMirror.forgetHistory` lesen alte Stände den neuesten Stand,
 * ein vorher/nachher-Vergleich über sie fände keine Änderung mehr. Abgeleitete Werte rechnen danach einmal neu.
 */
export function cutLineage(): void { cuts++; }

export interface DerivedOptions {
  /** Tabellen des Dokuments, von denen der Wert abhängt (müssen dieselben Objekte sein) */
  tables?: readonly (keyof MoqliDocument)[];
  /** Zählt die Änderung eines Knotens (vorher/nachher, undefined = nicht vorhanden) für den Wert? */
  relevant(before: Node | undefined, after: Node | undefined): boolean;
}

/** Höchstens so viele Stände zurück suchen, bevor neu gerechnet wird */
const MAX_HOPS = 32;

/**
 * Abgeleiteter Wert eines Dokuments, gemerkt in `cache`. Liegt für einen Vorgänger ein Wert vor und ist seither
 * nichts Relevantes geändert, gilt dieser (gleiches Objekt – nicht verändern). Sonst `compute`.
 */
export function derivedValue<T>(cache: WeakMap<MoqliDocument, T>, doc: MoqliDocument, compute: (doc: MoqliDocument) => T, opts: DerivedOptions): T {
  if (cache.has(doc)) return cache.get(doc)!;
  let cur = doc;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const l = lineage.get(cur);
    const prev = l?.prev.deref();
    if (!l || !prev || l.cut !== cuts) break;
    if (opts.tables?.some((t) => prev[t] !== cur[t])) break;
    let same = true;
    for (const id of l.changed) if (opts.relevant(prev.nodes[id], cur.nodes[id])) { same = false; break; }
    if (!same) break;
    if (cache.has(prev)) {
      const v = cache.get(prev)!;
      cache.set(doc, v);
      return v;
    }
    cur = prev;
  }
  const v = compute(doc);
  cache.set(doc, v);
  return v;
}
