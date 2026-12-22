/**
 * Pläne auf dem Seitenpaket statt auf dem ganzen Dokument (docs/19 Phase 4, Strang V).
 *
 * Schreibende Werkzeuge rechnen ihren Plan seit Strang S auf dem Seitenpaket der betroffenen Seite (`changeScoped` mit
 * `read`), wenn vorher feststeht, welche Knoten der Plan sehen muss. Bei `propose_changes` und den Daten-Werkzeugen
 * steht das erst nach dem Planen fest (Komponenten per Name, Tausch-Ziele, gebundene Ebenen auf anderen Seiten). Sie
 * planen deshalb zuerst auf einem Paket, das voraussichtlich genügt, und prüfen danach, ob es wirklich genügt hat.
 * Wenn nicht, wirft der Plan `NeedsWholeDocument`: Es ist noch nichts geschrieben, und der Vorgang läuft wie bisher
 * über das ganze Dokument (`changeScopedOr`). Das Ergebnis ist in beiden Fällen dasselbe (Vergleichstests in
 * `seiten-v.test.ts`).
 */
import { buildChildIndex, dependencyClosure, componentFinder, isPartial, nodeRefs, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import type { Principal } from "./access.ts";
import type { LiveDocs } from "./livedoc.ts";
import type { LivePackageRequest } from "./livepages.ts";

/** Das Seitenpaket genügt dem Plan nicht: noch nichts geschrieben, über das ganze Dokument wiederholen */
export class NeedsWholeDocument extends Error {
  constructor(reason: string) { super(`Seitenpaket genügt nicht: ${reason}`); }
}

/** Zähler für Tests und Messungen: Pläne auf dem Paket bzw. Wiederholungen über das ganze Dokument */
export const scopedPlanStats = { scoped: 0, whole: 0, reasons: [] as string[] };

/**
 * `changeScoped` mit dem Paket `read`; meldet der Plan `NeedsWholeDocument`, noch einmal über das ganze Dokument.
 * Ohne `read` gleich über das ganze Dokument.
 */
export async function changeScopedOr<S, T>(
  live: Pick<LiveDocs, "changeScoped">, p: Principal, fileId: string, read: LivePackageRequest | undefined,
  plan: (doc: MoqliDocument) => { state: S; nodes: Iterable<NodeId>; follow?: boolean },
  write: (ydoc: import("yjs").Doc, doc: MoqliDocument, state: S) => T,
): Promise<T> {
  if (read) {
    try {
      const out = await live.changeScoped(p, fileId, plan, write, { read });
      scopedPlanStats.scoped++;
      return out;
    } catch (e) {
      if (!(e instanceof NeedsWholeDocument)) throw e;
      scopedPlanStats.whole++;
      scopedPlanStats.reasons.push(e.message);
      if (scopedPlanStats.reasons.length > 50) scopedPlanStats.reasons.shift();
    }
  }
  return live.changeScoped(p, fileId, plan, write);
}

/**
 * Komponentenkatalog für Pakete: alle Komponenten und Sets der Datei (auch Bibliothekskopien und ihre Varianten) und
 * alle übrigen Knoten mit Bibliotheksherkunft – nur die Knoten selbst. Damit finden `findComponent`, die
 * Bibliotheksübernahme (`libraryUsage`, vorhandene Kopien) und die Prüfregeln (Komponentennamen) dieselben Kandidaten
 * wie im ganzen Dokument. Treffer unveränderter Seiten werden je Prüfsumme gemerkt (`keep`).
 */
export const CATALOG_KEEP = { key: "catalog", test: (n: Node) => n.type === "component" || n.type === "component-set" || !!n.library };
/** derselbe Filter für `LiveDocs.filteredDocument` (teilt die gemerkten Treffer mit `keep`) */
export const CATALOG_FILTER_KEY = `keep:${CATALOG_KEEP.key}`;

/** Paket um die flachen Katalogknoten ergänzen (vorhandene Knoten des Pakets gehen vor) */
export function withCatalog(doc: MoqliDocument, catalog: MoqliDocument): MoqliDocument {
  const nodes = { ...doc.nodes };
  for (const n of Object.values(catalog.nodes)) nodes[n.id] ??= n;
  return { ...doc, nodes };
}

/** Halter einer Komponente: das Set einer Variante, sonst die Komponente selbst */
export function holderOf(doc: MoqliDocument, c: Node): NodeId {
  const parent = c.parentId ? doc.nodes[c.parentId] : undefined;
  return parent?.type === "component-set" ? parent.id : c.id;
}

/** Alle Zeichenketten in einem Wert (Befehle): Kandidaten für Knoten-IDs und Komponentennamen */
export function stringsIn(value: unknown, out = new Set<string>(), max = 2000): Set<string> {
  const walk = (v: unknown) => {
    if (out.size >= max) return;
    if (typeof v === "string") { if (v && v.length <= 300 && !v.startsWith("$")) out.add(v); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k.length <= 300 && !k.startsWith("$")) out.add(k); walk(x); }
  };
  walk(value);
  return out;
}

/** Komponenten, die die Zeichenketten (per ID oder Name) im Katalog treffen – als Halter (ganze Sets) */
export function componentsNamed(catalog: MoqliDocument, keys: Iterable<string>): NodeId[] {
  const out = new Set<NodeId>();
  // ein Verzeichnis für alle Zeichenketten (bis zu 2000) statt je Zeichenkette über den ganzen Katalog
  const find = componentFinder(catalog);
  for (const k of keys) { const c = find(k); if (c) out.add(holderOf(catalog, c)); }
  return [...out];
}

/**
 * Knoten, die im Paket vollständig vorliegen: die ganzen Seiten des Pakets, die Teilbäume der Wurzeln `roots` und
 * deren Abhängigkeitshülle (wie beim Bau des Pakets). Flach mitgenommene Knoten (Vorfahren, Katalog, `keep`) zählen
 * nicht – ihre Kinder fehlen.
 */
export function completeNodes(doc: MoqliDocument, roots: NodeId[], opts: { fullSets?: boolean } = {}): Set<NodeId> {
  const children = buildChildIndex(doc);
  const all = [...(isPartial(doc) ? doc.partial.pages : []), ...roots].filter((id) => doc.nodes[id]);
  const out = new Set<NodeId>();
  for (const r of all) {
    const stack = [r];
    while (stack.length) {
      const x = stack.pop()!;
      if (out.has(x)) continue;
      out.add(x);
      for (const c of children.get(x) ?? []) stack.push(c.id);
    }
  }
  for (const x of dependencyClosure(doc, children, all, opts)) out.add(x);
  return out;
}

/**
 * Verweise (Komponenten, Tausch-Ziele, Ersatz) der Knoten `nodes`, die im Paket vorkommen, aber nicht vollständig
 * vorliegen. Verweise auf Knoten, die es im Paket nicht gibt, gelten als unbekannt (Textwerte von Eigenschaften,
 * nicht übernommene Bibliothekskomponenten) – Komponenten liegen über den Katalog immer im Paket.
 */
export function incompleteRefs(doc: MoqliDocument, complete: Set<NodeId>, nodes: Iterable<Node>, fresh: Set<NodeId>): NodeId[] {
  const out: NodeId[] = [];
  for (const n of nodes) for (const r of nodeRefs(n)) if (!fresh.has(r) && doc.nodes[r] && !complete.has(r)) out.push(r);
  return out;
}
