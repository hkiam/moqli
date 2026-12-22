/**
 * Bibliotheksanalyse je Datei (Welle 9.4): wie oft eine Datei Komponenten, Stile und Variablen einer Bibliothek
 * verwendet und welche Instanzen von Bibliothekskomponenten abgelöst wurden. Gezählt wird nur außerhalb der
 * Bibliothekskopien (die gehören zur Bibliothek). Die Server-Analyse summiert das über alle Dateien.
 */
import type * as Y from "yjs";
import type { MoqliDocument, Node, NodeId } from "./index.ts";
import { nodeVariableUses } from "./variableusage.ts";
import { libraryInstanceCounts, libraryPageId, libraryPrefix, libraryUsage } from "./library.ts";
import { eachNodeOfYDoc, skeletonOfYDoc } from "./ydocview.ts";

export interface LibraryUseCount { key: string; name: string; uses: number }
export interface LibraryDetached { nodeId: NodeId; name: string; key: string; component: string; at: string }
export interface LibraryDocStats {
  components: LibraryUseCount[];
  styles: LibraryUseCount[];
  variables: LibraryUseCount[];
  detached: LibraryDetached[];
}

/** Liegt der Knoten in einer Bibliothekskopie bzw. auf einer internen Bibliotheksseite? */
function insideLibraryCopy(doc: MoqliDocument, n: Node): boolean {
  let p: Node | undefined = n;
  for (let i = 0; p && i < 1000; i++) {
    if (p.library || (p.type === "page" && p.internal && p.id.endsWith("~page"))) return true;
    p = p.parentId ? doc.nodes[p.parentId] : undefined;
  }
  return false;
}

/** Nutzung einer Bibliothek in einem Dokument: Instanzen je Komponente, Verweise je Stil und Variable, Abkopplungen */
export function libraryDocStats(doc: MoqliDocument, libraryId: string): LibraryDocStats {
  return docStats(doc, (fn) => { for (const n of Object.values(doc.nodes)) fn(n); }, libraryId);
}

/**
 * Felder, die Nutzung und Instanzzahlen über die Struktur brauchen (Eltern, Bibliothekskopien, Komponentenbezug).
 * Alles Übrige liest libraryStatsOfYDoc je Knoten einzeln.
 */
const SKELETON: readonly (keyof Node)[] = ["type", "parentId", "position", "name", "library", "component", "internal"];

/**
 * Wie libraryDocStats samt verwendeter Version (libraryUsage), aber direkt aus dem Live-Dokument ohne Vollumwandlung:
 * ein schmales Gerüst für Struktur und Instanzen, alle übrigen Felder je Knoten einzeln (docs/19, Phase 4).
 */
export function libraryStatsOfYDoc(yd: Y.Doc, libraryId: string): { version: number | null; stats: LibraryDocStats } {
  const sk = skeletonOfYDoc(yd, SKELETON, ["styles", "variables"]);
  return { version: libraryUsage(sk).get(libraryId)?.version ?? null, stats: docStats(sk, (fn) => eachNodeOfYDoc(yd, fn), libraryId) };
}

/** Wirkungsanalyse je Datei ohne Vollumwandlung: verwendete Version und Instanzen je Komponentenschlüssel */
export function libraryInstancesOfYDoc(yd: Y.Doc, libraryId: string): { version: number | null; counts: Map<string, { name: string; instances: number }> } {
  const sk = skeletonOfYDoc(yd, SKELETON, ["styles", "variables"]);
  return { version: libraryUsage(sk).get(libraryId)?.version ?? null, counts: libraryInstanceCounts(sk, libraryId) };
}

/** `doc` liefert Struktur, Bibliothekskopien und Instanzen (Volldokument oder Gerüst), `each` alle Knoten vollständig */
function docStats(doc: MoqliDocument, each: (fn: (n: Node) => void) => void, libraryId: string): LibraryDocStats {
  const components = [...libraryInstanceCounts(doc, libraryId)].map(([key, c]) => ({ key, name: c.name, uses: c.instances }));
  const pre = libraryPrefix(libraryId);
  const strip = (id: string) => (id.startsWith(pre) ? id.slice(pre.length) : id);
  const styles = new Map<string, LibraryUseCount>();
  const variables = new Map<string, LibraryUseCount>();
  for (const s of Object.values(doc.styles ?? {})) if (s.library?.id === libraryId) styles.set(s.id, { key: strip(s.id), name: s.name, uses: 0 });
  for (const v of Object.values(doc.variables)) if (v.library?.id === libraryId) variables.set(v.id, { key: strip(v.id), name: v.name, uses: 0 });
  const detached: LibraryDetached[] = [];
  const pageId = libraryPageId(libraryId);
  const inside = new Map<NodeId, boolean>();
  const isInside = (n: Node) => { let r = inside.get(n.id); if (r === undefined) inside.set(n.id, (r = n.id === pageId || insideLibraryCopy(doc, n))); return r; };
  each((n) => {
    if (n.type === "page") return;
    const d = n.detachedFrom;
    if (d?.library?.id === libraryId) detached.push({ nodeId: n.id, name: n.name, key: d.library.key, component: d.name, at: d.at });
    if (!styles.size && !variables.size) return;
    let refsStyle = false, refsVar = false;
    for (const id of Object.values(n.styleRefs ?? {})) if (id && styles.has(id)) { refsStyle = true; break; }
    const vars = variables.size ? nodeVariableUses(n).filter((id) => variables.has(id)) : [];
    refsVar = vars.length > 0;
    if ((!refsStyle && !refsVar) || isInside(n)) return;
    for (const id of Object.values(n.styleRefs ?? {})) { const e = id ? styles.get(id) : undefined; if (e) e.uses++; }
    for (const id of new Set(vars)) variables.get(id)!.uses++;
  });
  const sort = (l: LibraryUseCount[]) => l.sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
  return { components: sort(components), styles: sort([...styles.values()]), variables: sort([...variables.values()]), detached: detached.sort((a, b) => b.at.localeCompare(a.at)) };
}
